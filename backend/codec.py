"""Systematic Reed–Solomon over GF(256), with one codeword per byte column."""
from functools import lru_cache

import reedsolo

K = 16


def _tables():
    reedsolo.init_tables(prim=0x11D)
    return tuple(bytes(reedsolo.gf_mul(a, b) for b in range(256)) for a in range(256))


MUL = _tables()
INV = (0,) + tuple(row.index(1) for row in MUL[1:])


def _generator(n):
    codec = reedsolo.RSCodec(n - K, nsize=n)
    # Encoding unit vectors yields reedsolo's exact systematic generator.
    columns = [codec.encode(bytes(int(i == j) for i in range(K))) for j in range(K)]
    return tuple(bytes(row) for row in zip(*columns))


GENERATORS = {n: _generator(n) for n in (24, 32, 44, 56)}


def _combine(row, inputs):
    total = 0
    for coefficient, shard in zip(row, inputs):
        if coefficient:
            total ^= int.from_bytes(shard.translate(MUL[coefficient]), 'little')
    return total.to_bytes(len(inputs[0]), 'little')


def encode(payload, n):
    size, remainder = divmod(len(payload), K)
    if remainder or not size:
        raise ValueError('Expected 16 equally sized nonempty shards')
    data = tuple(payload[i:i + size] for i in range(0, len(payload), size))
    return data + tuple(_combine(row, data) for row in GENERATORS[n][K:])


@lru_cache(maxsize=128)
def _inverse(n, indices):
    rows = [bytearray(GENERATORS[n][idx] + bytes(int(i == j) for j in range(K)))
            for i, idx in enumerate(indices)]
    for i in range(K):
        pivot = next(j for j in range(i, K) if rows[j][i])
        rows[i], rows[pivot] = rows[pivot], rows[i]
        rows[i] = rows[i].translate(MUL[INV[rows[i][i]]])
        for j in range(K):
            if j != i and rows[j][i]:
                scaled = rows[i].translate(MUL[rows[j][i]])
                rows[j] = bytearray(a ^ b for a, b in zip(rows[j], scaled))
    return tuple(row[K:] for row in rows)


def recover(verified, n):
    if len(verified) < K:
        return None
    indices = tuple(sorted(verified)[:K])
    inputs = [verified[idx] for idx in indices]
    inverse = _inverse(n, indices)
    return b''.join(verified[i] if i in verified else _combine(inverse[i], inputs)
                    for i in range(K))
