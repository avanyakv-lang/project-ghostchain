import hashlib
import math
import random
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from time import perf_counter

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import codec, merkle
from .models import Event, Metrics, NetworkSimulation, Node, Sample, SampleResponse, Settings, Shard, Summary

NODES = 100
# Illustrative demo amounts; no claim of equilibrium or incentive compatibility.
REPLICAS = 2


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
    tree: merkle.MerkleTree
    available: dict[int, tuple[bytes, ...]]
    recovered: bytes | None
    filename: str | None

    def sample(self, index, cell, tampered=False):
        return Sample(shard_id=index // codec.CELL_COLUMNS, cell_index=index,
                      cell_hex=cell.hex(), simulated_tamper=tampered,
                      merkle_proof=[s.hex() for s in self.tree.path(index)])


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


def simulate(settings: Settings, rng=None, payload=None, filename=None):
    """One trusted simulator produces the block commitment and samples its own network model."""
    rng = rng if rng is not None else random.SystemRandom()
    payload = secrets.token_bytes(settings.block_size_kb * 1024) if payload is None else payload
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
    n = math.ceil(codec.K * factor)
    original_hash = hashlib.sha256(payload).hexdigest()
    cipher = AESGCM(AESGCM.generate_key(bit_length=256)) if settings.zk_privacy_mode else None
    nonce = secrets.token_bytes(12) if cipher else b''
    encoded_payload = nonce + cipher.encrypt(nonce, payload, None) if cipher else payload
    shards = codec.encode_grid(encoded_payload, n)
    tree = merkle.MerkleTree([cell for row in shards for cell in row])
    block_id = tree.root.hex()
    log(f'Encoded {len(encoded_payload)} bytes into a {n} x {codec.CELL_COLUMNS} cell grid.')
    log(f'Committed {n * codec.CELL_COLUMNS} cells under SHA-256 Merkle root {block_id}.')
    # Each replica is independent of the producer snapshot. Cataloguing a bad
    # replica quarantines that (node, shard) once, even across repeated queries.
    replicas = []
    for i, shard in enumerate(shards):
        copies = [(node_id, (poison(shard[0]), *shard[1:]) if nodes[node_id].status == 'malicious' else shard)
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
            if any(merkle.leaf(i * codec.CELL_COLUMNS + col, cell) != tree.levels[0][i * codec.CELL_COLUMNS + col]
                   for col, cell in enumerate(data)):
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
    started = perf_counter()
    recovered = codec.recover_grid(verified, n, len(encoded_payload))
    if recovered is not None and cipher:
        recovered = cipher.decrypt(recovered[:12], recovered[12:], None)
    recovery_ms = (perf_counter() - started) * 1000
    equal = recovered == payload
    block = Block(block_id, tree, verified, recovered if equal else None, filename)
    log('Decoder reconstructed the original bytes.' if equal else
        f'Decoder received {len(verified)} of {codec.K} required rows.')

    valid_samples = failed_samples = downloaded_bytes = 0
    verification_seconds = 0.0
    columns = codec.CELL_COLUMNS
    total_cells = n * columns
    surviving_cells = len(verified) * columns
    required_cells = codec.K * columns
    for query in range(settings.sample_queries):
        index = rng.randrange(total_cells)
        row, col = divmod(index, columns)
        if not providers[row]:
            failed_samples += 1
            if query < 3:
                log(f'Query {query + 1} failed: no available copy.', shard_id=row)
            continue
        node_id, cells = rng.choice(providers[row])
        # Simulated transport uses the same JSON cell/proof record as the sample API.
        wire = block.sample(index, cells[col]).model_dump_json().encode('utf-8')
        downloaded_bytes += len(wire)
        received = Sample.model_validate_json(wire)
        start = perf_counter()
        valid = merkle.verify(tree.root, received.cell_index, bytes.fromhex(received.cell_hex),
                              [bytes.fromhex(s) for s in received.merkle_proof])
        verification_seconds += perf_counter() - start
        if not valid:
            failed_samples += 1
            continue
        nodes[node_id].stake += 0.25
        nodes[node_id].rewards += 0.25
        valid_samples += 1
        if query < 3:
            log(f'Cell {index} verified. Credited 0.25 stake.', node_id=node_id, shard_id=row)
    log(f'{valid_samples} of {settings.sample_queries} cell queries passed; {failed_samples} failed.')
    log(f'Settled {valid_samples * 0.25:g} rewards and {slashes * 15:g} slashed stake.')
    queries = valid_samples + failed_samples
    confidence = 0.0
    if valid_samples and equal:
        # Failures are placed by whole row, so an unrecoverable grid has at most K-1 good rows.
        q = min(surviving_cells, required_cells - columns) / total_cells
        p_fp = sum(math.comb(queries, i) * q**i * (1 - q)**(queries - i)
                   for i in range(valid_samples, queries + 1))
        confidence = (1.0 - p_fp) * 100.0
    metrics = Metrics(block_size_kb=len(payload) / 1024, data_shards=codec.K, total_shards=n,
                      shard_size_bytes=sum(map(len, shards[0])), replicas_per_shard=REPLICAS, risk_score=risk,
                      expansion_factor=factor, stored_cell_overhead=total_cells / (codec.K * codec.K),
                      verified_shards=len(verified), block_recovered=equal,
                      recovered_sha256=hashlib.sha256(recovered).hexdigest() if equal else None,
                      sample_queries=queries, valid_samples=valid_samples, failed_samples=failed_samples,
                      das_confidence_pct=confidence,
                      storage_savings_pct=(1 - downloaded_bytes / len(payload)) * 100,
                      traditional_full_node_kb=len(payload) / 1024, ghostchain_light_client_kb=downloaded_bytes / 1024,
                      zk_privacy_mode=settings.zk_privacy_mode, actual_downloaded_bytes=downloaded_bytes,
                      merkle_verification_ms=verification_seconds * 1000, recovery_ms=recovery_ms,
                      surviving_cells=surviving_cells, total_cells=total_cells, required_cells=required_cells)
    leaderboard = sorted(nodes, key=lambda node: (-node.slashed_amount, -node.rewards, node.node_id))
    return NetworkSimulation(block_id=block_id, merkle_root=tree.root.hex(), original_sha256=original_hash, filename=filename, metrics=metrics, shard_matrix=matrix, nodes_summary=summary, nodes=nodes,
                      node_leaderboard=leaderboard[:10], audit_logs=logs), block


def sample_shards(block, count, inject_tamper):
    available = [(row * codec.CELL_COLUMNS + col, cell)
                 for row, cells in block.available.items() for col, cell in enumerate(cells)]
    chosen = random.SystemRandom().sample(available, min(count, len(available)))
    samples = [block.sample(index, poison(cell) if inject_tamper and i == 0 else cell,
                            inject_tamper and i == 0)
               for i, (index, cell) in enumerate(chosen)]
    return SampleResponse(block_id=block.block_id, merkle_root=block.tree.root.hex(), samples=samples)
