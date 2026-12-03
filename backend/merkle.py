"""Domain-separated, position-bound SHA-256 Merkle commitments."""
from hashlib import sha256


def leaf(index, cell):
    return sha256(b'\x00' + index.to_bytes(4, 'big') + cell).digest()


def parent(left, right):
    return sha256(b'\x01' + left + right).digest()


class MerkleTree:
    def __init__(self, cells):
        self.levels = [tuple(leaf(i, cell) for i, cell in enumerate(cells))]
        while len(self.levels[-1]) > 1:
            level = self.levels[-1]
            self.levels.append(tuple(parent(level[i], level[min(i + 1, len(level) - 1)])
                                     for i in range(0, len(level), 2)))

    @property
    def root(self):
        return self.levels[-1][0]

    def path(self, index):
        siblings = []
        for level in self.levels[:-1]:
            siblings.append(level[index ^ 1] if index ^ 1 < len(level) else level[index])
            index //= 2
        return siblings


def verify(root, index, cell, siblings):
    digest = leaf(index, cell)
    for sibling in siblings:
        digest = parent(sibling, digest) if index % 2 else parent(digest, sibling)
        index //= 2
    return digest == root
