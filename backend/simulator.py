import hashlib
import random
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from time import perf_counter_ns

from . import codec, proof
from .models import Event, Metrics, NetworkSimulation, Node, Receipt, Sample, SampleResponse, Settings, Shard, Summary

PREFIX = 'GHOSTCHAIN_KZG_SHARD_{shard_id}:'
NODES = 100
REPLICAS = 2


def commitment(shard_id, shard):
    return hashlib.sha256(PREFIX.format(shard_id=shard_id).encode('ascii') + shard).hexdigest()


def poison(shard):
    return bytes([shard[0] ^ 1]) + shard[1:]


def expansion(risk, adaptive):
    if not adaptive:
        return 2.0
    if risk < 0.20:
        return 1.5
    if risk < 0.45:
        return 2.0
    if risk < 0.70:
        return 2.75
    return 3.5


@dataclass(frozen=True)
class Block:
    block_id: str
    shards: tuple[bytes, ...]
    commitments: tuple[str, ...]
    public_keys: tuple[bytes, ...]

    def context(self, i):
        return bytes.fromhex(self.block_id) + bytes([i]) + bytes.fromhex(self.commitments[i])

    def receipt(self, i, shard):
        public_key = self.public_keys[i]
        encoded = proof.prove(self.context(i), proof.witness(shard), public_key)
        start = perf_counter_ns()
        valid = proof.verify(self.context(i), public_key, encoded)
        elapsed = perf_counter_ns() - start
        if not valid:
            raise ValueError('Invalid witness for registered shard')
        return Receipt(shard_id=i, expected_commitment=self.commitments[i],
                       zk_public_key_hex=public_key.hex(), zk_proof_hex=encoded.hex()), elapsed


def placement(ring, phase, i):
    primary = (37 * i + phase) % NODES
    return ring[primary], ring[(primary + 12) % NODES]


def make_network(settings, rng):
    offline = round(settings.dropout_pct)
    malicious = min(round(settings.malicious_pct), NODES - offline)
    summary = Summary(online=NODES - offline - malicious, offline=offline, malicious=malicious)
    ring = list(range(NODES))
    rng.shuffle(ring)
    nodes = [Node(node_id=i, status='online') for i in range(NODES)]
    for pos, node_id in enumerate(ring[:offline + malicious]):
        nodes[node_id].status = 'offline' if pos < offline else 'malicious'
    return nodes, summary, ring, rng.randrange(NODES)


def simulate(settings: Settings, rng=None, payload=None):
    rng = rng if rng is not None else random.SystemRandom()
    payload = secrets.token_bytes(settings.block_size_kb * 1024) if payload is None else payload
    if len(payload) != settings.block_size_kb * 1024:
        raise ValueError('Payload size does not match request')
    logs = []

    def log(message, level='INFO', node_id=None, shard_id=None):
        logs.append(Event(timestamp=datetime.now(timezone.utc), level=level, node_id=node_id,
                          shard_id=shard_id, message=message))

    nodes, summary, ring, phase = make_network(settings, rng)
    log(f'Initialized {NODES} storage nodes with 100 stake each.')
    log(f'Fault allocation: {summary.offline} offline, {summary.malicious} malicious, {summary.online} online.')
    risk = (settings.dropout_pct + 1.5 * settings.malicious_pct) / 100
    factor = expansion(risk, settings.adaptive_mode)
    policy = 'Adaptive' if settings.adaptive_mode else 'Static'
    log(f'{policy} policy selected {factor}x expansion at risk {risk:.3f}.', 'ADAPTIVE')
    n = int(codec.K * factor)
    shards = codec.encode(payload, n)
    block_id = hashlib.sha256(payload).hexdigest()
    log(f'Encoded {len(payload)} bytes into 16 data and {n - codec.K} parity shards.')
    expected = tuple(commitment(i, shard) for i, shard in enumerate(shards))
    keys = tuple(proof.base(proof.witness(shard)) for shard in shards) if settings.zk_privacy_mode else ()
    block = Block(block_id, shards, expected, keys)
    log(f'Registered {n} domain-separated SHA-256 commitments.')
    # Each replica is independent of the producer snapshot. Cataloguing a bad
    # replica quarantines that (node, shard) once, even across repeated queries.
    replicas = []
    for i, shard in enumerate(shards):
        copies = [(node_id, poison(shard) if nodes[node_id].status == 'malicious' else shard)
                  for node_id in placement(ring, phase, i)]
        replicas.append(copies)
    log(f'Placed {n * REPLICAS} replicas across the ring.')
    verified, providers, matrix = {}, {}, []
    slashes = 0
    for i, copies in enumerate(replicas):
        providers[i] = []
        status = 'missing'
        for node_id, data in copies:
            node = nodes[node_id]
            if node.status == 'offline':
                continue
            if commitment(i, data) != expected[i]:
                node.stake -= 15.0
                node.slashed_amount += 15.0
                slashes += 1
                if slashes <= 3:
                    log('Commitment mismatch. Quarantined replica and slashed 15 stake.',
                        'SLASH', node_id, i)
                status = 'corrupted'
            else:
                providers[i].append((node_id, data))
                verified[i] = data
        matrix.append(Shard(shard_id=i, type='data' if i < codec.K else 'parity',
                            status='available' if providers[i] else status))
    log(f'Verified {len(verified)} distinct shards and quarantined {slashes} replicas.')
    log(f'Shard 0 classified as {matrix[0].status}.', shard_id=0)
    recovered = codec.recover(verified, n)
    equal = recovered == payload
    log('Decoder reconstructed the original bytes.' if equal else
        f'Decoder received {len(verified)} of 16 required shards.')

    valid_samples = bandwidth = verification_ns = 0
    receipts = []
    for query in range(settings.sample_queries):
        i = rng.randrange(n)
        if not providers[i]:
            if query < 3:
                log(f'Query {query + 1} found no verified provider.', shard_id=i)
            continue
        node_id, data = rng.choice(providers[i])
        bandwidth += len(data)
        if commitment(i, data) != expected[i]:
            raise ValueError('Quarantined replica entered verified provider index')
        if keys:
            receipt, elapsed = block.receipt(i, data)
            receipts.append(receipt)
            verification_ns += elapsed
            bandwidth += 96  # 64-byte proof + 32-byte registered public point.
        nodes[node_id].stake += 0.25
        nodes[node_id].rewards += 0.25
        valid_samples += 1
        if query < 3:
            log(f'Query {query + 1} verified. Credited 0.25 stake.', node_id=node_id, shard_id=i)
    if keys:
        log(f'Verified {len(receipts)} anonymous shard-witness proofs.', 'ZK')
    log(f'{valid_samples} of {settings.sample_queries} independent DAS queries verified.')
    log(f'Settled {valid_samples * 0.25:g} rewards and {slashes * 15:g} slashed stake.')
    # Under the worst unrecoverable hypothesis at most k-1 of n shards are good.
    confidence = 100 * (1 - ((codec.K - 1) / n) ** settings.sample_queries)
    size = len(shards[0])
    metrics = Metrics(block_size_kb=settings.block_size_kb, data_shards=codec.K, total_shards=n,
                      shard_size_bytes=size, replicas_per_shard=REPLICAS, risk_score=risk,
                      expansion_factor=factor, verified_shards=len(verified), block_recovered=equal,
                      recovered_sha256=hashlib.sha256(recovered).hexdigest() if recovered is not None else None,
                      sample_queries=settings.sample_queries, valid_samples=valid_samples,
                      das_confidence_pct=confidence if valid_samples == settings.sample_queries else 0,
                      storage_savings_pct=100 * (1 - n * REPLICAS * size / (NODES * len(payload))),
                      full_node_bandwidth_kb=len(payload) / 1024, das_bandwidth_kb=bandwidth / 1024,
                      zk_privacy_mode=settings.zk_privacy_mode, zk_proofs=receipts,
                      zk_verification_ms=verification_ns / 1e6 if keys else None)
    leaderboard = sorted(nodes, key=lambda node: (-node.slashed_amount, -node.rewards, node.node_id))
    return NetworkSimulation(block_id=block_id, metrics=metrics, shard_matrix=matrix, nodes_summary=summary, nodes=nodes,
                      node_leaderboard=leaderboard[:10], audit_logs=logs), block


def sample_shards(block, count, inject_tamper):
    rng = random.SystemRandom()
    population = range(len(block.shards))
    ids = rng.sample(population, min(count, len(population)))
    if len(ids) < count:
        ids.extend(rng.sample(population, count - len(ids)))
    samples = []
    for index, i in enumerate(ids):
        data = block.shards[i]
        tamper = inject_tamper and index == 0
        receipt = block.receipt(i, data)[0] if block.public_keys else None
        samples.append(Sample(shard_id=i, shard_hex=(poison(data) if tamper else data).hex(),
                              expected_commitment=block.commitments[i], simulated_tamper=tamper,
                              zk_public_key_hex=receipt.zk_public_key_hex if receipt else None,
                              zk_proof_hex=receipt.zk_proof_hex if receipt else None))
    return SampleResponse(block_id=block.block_id, commitment_prefix_template=PREFIX, samples=samples)
