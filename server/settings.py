"""Validated, persisted settings for the local lab."""

from __future__ import annotations

import os
import re
import threading

from .util import clamp, read_json, utc_now, write_json

DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"

DEFAULTS = {
    "ollamaUrl": DEFAULT_OLLAMA_URL,
    "model": "",
    "visionModel": "",
    "temperature": 0.7,
    "numCtx": 4096,
    "keepAlive": "10m",
    "frameMaxEdge": 896,
    "frameQuality": 0.78,
}

KEEP_ALIVE_CHOICES = ("0", "30s", "2m", "5m", "10m", "30m", "1h")


def normalize_url(value: str) -> str:
    url = (value or "").strip()
    if not url:
        return DEFAULT_OLLAMA_URL
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "http://" + url
    url = url.rstrip("/")
    if url.lower().endswith("/api"):
        url = url[:-4].rstrip("/")
    if not re.match(r"^https?://[^\s/]+", url):
        raise ValueError("Ollama URL must look like http://127.0.0.1:11434")
    if len(url) > 300:
        raise ValueError("Ollama URL is too long")
    return url


def _number(value, fallback, low, high, digits=2):
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        parsed = float(fallback)
    return round(clamp(parsed, low, high), digits)


def _model_name(value) -> str:
    if value is None:
        return ""
    name = str(value).strip()
    return name[:200]


class Settings:
    """Thread-safe settings store backed by one JSON file."""

    def __init__(self, path: str):
        self.path = path
        self._lock = threading.RLock()
        self._data = dict(DEFAULTS)
        stored = read_json(path, {})
        if isinstance(stored, dict):
            self._data.update(self._sanitize(stored, partial=True))
        self.save()

    # -- internals -----------------------------------------------------
    def _sanitize(self, patch: dict, partial: bool = False) -> dict:
        clean = {}
        if "ollamaUrl" in patch:
            clean["ollamaUrl"] = normalize_url(patch.get("ollamaUrl", DEFAULT_OLLAMA_URL))
        if "model" in patch:
            clean["model"] = _model_name(patch.get("model"))
        if "visionModel" in patch:
            clean["visionModel"] = _model_name(patch.get("visionModel"))
        if "temperature" in patch:
            clean["temperature"] = _number(patch.get("temperature"), 0.7, 0.0, 2.0)
        if "numCtx" in patch:
            clean["numCtx"] = int(_number(patch.get("numCtx"), 4096, 512, 131072, 0))
        if "keepAlive" in patch:
            value = str(patch.get("keepAlive") or "10m").strip()[:16]
            clean["keepAlive"] = value or "10m"
        if "frameMaxEdge" in patch:
            clean["frameMaxEdge"] = int(_number(patch.get("frameMaxEdge"), 896, 320, 1600, 0))
        if "frameQuality" in patch:
            clean["frameQuality"] = _number(patch.get("frameQuality"), 0.72, 0.4, 0.95, 2)
        return clean

    # -- public API ----------------------------------------------------
    def get(self) -> dict:
        with self._lock:
            return dict(self._data)

    def update(self, patch: dict) -> dict:
        if not isinstance(patch, dict):
            return self.get()
        with self._lock:
            self._data.update(self._sanitize(patch))
            self.save()
            return dict(self._data)

    def save(self) -> None:
        write_json(
            self.path,
            {"version": 1, "updatedAt": utc_now(), "settings": self._data},
        )

    def describe(self) -> dict:
        return {
            "values": self.get(),
            "path": self.path,
            "keepAliveChoices": list(KEEP_ALIVE_CHOICES),
            "dataDir": os.path.dirname(self.path),
        }
