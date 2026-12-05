"""Bounded process-local state for the demo."""
from collections import OrderedDict
from math import ceil
from secrets import token_urlsafe
from threading import Lock


class SessionStore:
    def __init__(self, clock, capacity=50, ttl=1800):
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
