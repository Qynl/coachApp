"""A tiny in-memory log buffer surfaced by the diagnostics panel."""

from __future__ import annotations

import threading
import time
from collections import deque

from .util import utc_now


class EventLog:
    def __init__(self, capacity: int = 400):
        self._items = deque(maxlen=capacity)
        self._lock = threading.Lock()

    def add(self, level: str, message: str, **extra) -> None:
        entry = {
            "at": utc_now(),
            "level": level,
            "message": str(message)[:2000],
            "epoch": time.time(),
        }
        if extra:
            entry.update({key: value for key, value in extra.items() if value is not None})
        with self._lock:
            self._items.append(entry)
        if level in ("error", "warn"):
            print("[%s] %s" % (level.upper(), message))

    def tail(self, count: int = 120) -> list:
        with self._lock:
            items = list(self._items)
        return items[-max(1, min(400, int(count))):]
