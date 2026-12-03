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


generator = lru_cache(maxsize=16)(_generator)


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
    return data + tuple(_combine(row, data) for row in generator(n)[K:])


@lru_cache(maxsize=128)
def _inverse(n, indices):
    rows = [bytearray(generator(n)[idx] + bytes(int(i == j) for j in range(K)))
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

CELL_COLUMNS = K + 1


def encode_grid(payload, rows):
    """Encode rows horizontally, then independently encode every column."""
    size = (len(payload) + K * K - 1) // (K * K)
    padded = payload.ljust(size * K * K, b'\x00')
    data_rows = [encode(padded[i:i + size * K], CELL_COLUMNS)
                 for i in range(0, len(padded), size * K)]
    columns = [encode(b''.join(column), rows) for column in zip(*data_rows)]
    return tuple(zip(*columns))


def recover_grid(verified_rows, rows, size):
    if len(verified_rows) < K:
        return None
    repaired_rows = {}
    for index, cells in verified_rows.items():
        known = {col: cell for col, cell in enumerate(cells) if cell is not None}
        if len(known) == K:
            original = recover(known, CELL_COLUMNS)
            cells = encode(original, CELL_COLUMNS)
        repaired_rows[index] = cells
    columns = [recover({i: cells[col] for i, cells in repaired_rows.items() if cells[col] is not None}, rows)
               for col in range(K)]
    if any(column is None for column in columns):
        return None
    cell_bytes = len(columns[0]) // K
    return b''.join(columns[col][row * cell_bytes:(row + 1) * cell_bytes]
                    for row in range(K) for col in range(K))[:size]
