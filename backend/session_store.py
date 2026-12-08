"""Bounded process-local state for the demo."""
import json
import sqlite3
from contextlib import closing, contextmanager
from collections import OrderedDict
from math import ceil
from secrets import token_urlsafe
from threading import Lock

from .merkle import MerkleTree
from .simulator import Block


class SessionStore:
    def __init__(self, clock, capacity=50, ttl=1800):
        if capacity < 1:
            raise ValueError('Session capacity must be positive')
        self.clock = clock
        self.capacity = capacity
        self.ttl = ttl
        self.blocks = OrderedDict()
        self.lock = Lock()

    def _prune(self, now):
        for token, (expires, _) in list(self.blocks.items()):
            if expires <= now:
                del self.blocks[token]

    def put(self, token, block):
        with self.lock:
            now = self.clock()
            self._prune(now)
            if token not in self.blocks:
                token = token_urlsafe(32)
            self.blocks[token] = (now + self.ttl, block)
            self.blocks.move_to_end(token)
            if len(self.blocks) > self.capacity:
                self.blocks.popitem(last=False)
            return token

    def contains(self, token):
        return self.get(token) is not None

    def get(self, token, block_id=None):
        with self.lock:
            self._prune(self.clock())
            if token not in self.blocks:
                return None
            _, block = self.blocks[token]
            if block_id is not None and block.block_id != block_id:
                return None
            self.blocks.move_to_end(token)
            return block


class WriteLimiter:
    def __init__(self, limit, clock, capacity=4096):
        if limit < 1:
            raise ValueError('GHOSTCHAIN_WRITES_PER_MINUTE must be positive')
        self.limit = limit
        self.clock = clock
        self.capacity = capacity
        self.windows = OrderedDict()
        self.lock = Lock()

    def retry_after(self, ip):
        with self.lock:
            now = self.clock()
            while self.windows and next(iter(self.windows.values()))[0] <= now:
                self.windows.popitem(last=False)
            if ip not in self.windows and len(self.windows) >= self.capacity:
                return max(1, ceil(next(iter(self.windows.values()))[0] - now))
            expiry, count = self.windows.get(ip, (now + 60, 0))
            if count >= self.limit:
                return max(1, ceil(expiry - now))
            self.windows[ip] = (expiry, count + 1)
            return None

class SQLiteSessionStore(SessionStore):
    """Optional durable state. Use a database path on a mounted persistent disk."""

    def __init__(self, path, clock, capacity=50, ttl=1800):
        super().__init__(clock, capacity, ttl)
        self.path = path
        with self.transaction() as db:
            db.execute('CREATE TABLE IF NOT EXISTS sessions '
                       '(token TEXT PRIMARY KEY, expires REAL, accessed REAL, block TEXT)')

    @contextmanager
    def transaction(self):
        with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            yield db

    def contains(self, token):
        with self.transaction() as db:
            return db.execute('SELECT 1 FROM sessions WHERE token=? AND expires>?',
                              (token, self.clock())).fetchone() is not None

    def put(self, token, block):
        encoded = json.dumps({
            'block_id': block.block_id, 'filename': block.filename,
            'levels': [[cell.hex() for cell in level] for level in block.tree.levels],
            'available': {row: [cell.hex() for cell in cells] for row, cells in block.available.items()},
            'recovered': block.recovered.hex() if block.recovered is not None else None,
        }, separators=(',', ':'))
        with self.transaction() as db:
            now = self.clock()
            db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
            if not db.execute('SELECT 1 FROM sessions WHERE token=?', (token,)).fetchone():
                token = token_urlsafe(32)
            db.execute('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?, ?)',
                       (token, now + self.ttl, now, encoded))
            db.execute('DELETE FROM sessions WHERE token IN '
                       '(SELECT token FROM sessions ORDER BY accessed DESC, rowid DESC LIMIT -1 OFFSET ?)',
                       (self.capacity,))
        return token

    def get(self, token, block_id=None):
        with self.transaction() as db:
            now = self.clock()
            db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
            row = db.execute('SELECT block FROM sessions WHERE token=?', (token,)).fetchone()
            if not row:
                return None
            data = json.loads(row[0])
            if block_id is not None and data['block_id'] != block_id:
                return None
            db.execute('UPDATE sessions SET accessed=? WHERE token=?', (now, token))
        tree = MerkleTree.__new__(MerkleTree)
        tree.levels = [tuple(map(bytes.fromhex, level)) for level in data['levels']]
        return Block(data['block_id'], tree,
                     {int(i): tuple(map(bytes.fromhex, cells)) for i, cells in data['available'].items()},
                     bytes.fromhex(data['recovered']) if data['recovered'] is not None else None,
                     data['filename'])
