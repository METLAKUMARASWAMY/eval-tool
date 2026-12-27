"""In-memory rate limits. The API runs as one process, so one counter is enough."""

import math
import threading
import time
from collections import OrderedDict, deque

from app.core.errors import AppError

MAX_KEYS = 50_000


def too_many(retry_after: float) -> AppError:
    seconds = max(1, math.ceil(retry_after))
    return AppError(
        429,
        "TOO_MANY_REQUESTS",
        f"Too many requests. Please wait {seconds} seconds and try again.",
        {"Retry-After": str(seconds)},
    )


class SlidingWindow:
    def __init__(self) -> None:
        self._hits: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window: float) -> None:
        now = time.monotonic()
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            self._hits.move_to_end(key)
            while hits and hits[0] <= now - window:
                hits.popleft()
            if len(hits) >= limit:
                raise too_many(hits[0] + window - now)
            hits.append(now)
            while len(self._hits) > MAX_KEYS:
                self._hits.popitem(last=False)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


class FailureBackoff:
    """After 5 wrong passwords for one email, wait 15 s, then 30 s, 60 s ... up to 5 minutes.

    It treats unknown emails the same way, so it does not reveal which accounts exist.
    """

    FREE_FAILURES = 5
    BASE_SECONDS = 15.0
    MAX_SECONDS = 300.0
    FORGET_AFTER = 3600.0

    def __init__(self) -> None:
        self._state: OrderedDict[str, tuple[int, float]] = OrderedDict()
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        with self._lock:
            failures, last = self._state.get(key, (0, 0.0))
        if failures < self.FREE_FAILURES:
            return
        delay = min(self.MAX_SECONDS, self.BASE_SECONDS * 2 ** (failures - self.FREE_FAILURES))
        remaining = last + delay - time.monotonic()
        if remaining > 0:
            raise too_many(remaining)

    def failed(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            failures, last = self._state.get(key, (0, now))
            if now - last > self.FORGET_AFTER:
                failures = 0
            self._state[key] = (min(failures + 1, 20), now)
            self._state.move_to_end(key)
            while len(self._state) > MAX_KEYS:
                self._state.popitem(last=False)

    def succeeded(self, key: str) -> None:
        with self._lock:
            self._state.pop(key, None)

    def reset(self) -> None:
        with self._lock:
            self._state.clear()


window = SlidingWindow()
login_backoff = FailureBackoff()
