"""Small, dependency-free helpers shared across the server."""

from __future__ import annotations

import base64
import binascii
import json
import os
import re
import tempfile
import time
import uuid

ISO_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
_DATA_URL_RE = re.compile(
    r"^data:(image/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$", re.IGNORECASE
)


def utc_now() -> str:
    """Current UTC timestamp in a stable, sortable format."""
    return time.strftime(ISO_FORMAT, time.gmtime())


def new_id(prefix: str = "") -> str:
    return "%s%s" % (prefix, uuid.uuid4().hex[:12])


def clamp(value, low, high):
    return max(low, min(high, value))


def read_json(path: str, default):
    """Read JSON from disk, returning *default* for anything unreadable."""
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def write_json(path: str, data) -> None:
    """Atomically write JSON so a crash never leaves a half-written file."""
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=folder, prefix=".write-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def parse_data_url(data_url: str):
    """Return (mime, raw_bytes) for a base64 image data URL, or raise ValueError."""
    if not isinstance(data_url, str):
        raise ValueError("Image payload must be a string")
    match = _DATA_URL_RE.match(data_url.strip())
    if not match:
        raise ValueError("Unsupported image encoding (expected base64 JPEG, PNG or WebP)")
    mime = match.group(1).lower().replace("image/jpg", "image/jpeg")
    payload = re.sub(r"\s+", "", match.group(2))
    try:
        raw = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("Image payload is not valid base64")
    if not raw:
        raise ValueError("Image payload was empty")
    return mime, raw


def human_bytes(size: float) -> str:
    units = ["B", "KB", "MB", "GB", "TB"]
    value = float(max(0, size))
    for unit in units:
        if value < 1024 or unit == units[-1]:
            return ("%d %s" % (value, unit)) if unit == "B" else ("%.1f %s" % (value, unit))
        value /= 1024.0
    return "%.1f TB" % value


def safe_json_value(text, default):
    """Parse a JSON value stored in SQLite, falling back to a default."""
    if text is None:
        return default
    if isinstance(text, (dict, list, int, float, bool)):
        return text
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        return default
