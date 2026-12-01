"""Persist extracted video frames as ordinary files in the data folder."""

from __future__ import annotations

import os
import re
import uuid

from .util import parse_data_url

MAX_ASSET_BYTES = 8 * 1024 * 1024
EXTENSIONS = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
FOLDER_RE = re.compile(r"^[a-z0-9-]{1,24}$")


def save_image(upload_dir: str, data_url: str, folder: str = "frames") -> dict:
    mime, raw = parse_data_url(data_url)
    if mime not in EXTENSIONS:
        raise ValueError("Only JPEG, PNG and WebP images are supported")
    if len(raw) > MAX_ASSET_BYTES:
        raise ValueError("That frame is larger than 8 MB; extract at a smaller size")
    folder = folder if FOLDER_RE.match(folder or "") else "frames"
    target_dir = os.path.join(upload_dir, folder)
    os.makedirs(target_dir, exist_ok=True)
    name = "%s%s" % (uuid.uuid4().hex[:20], EXTENSIONS[mime])
    path = os.path.join(target_dir, name)
    with open(path, "wb") as handle:
        handle.write(raw)
    return {
        "url": "/uploads/%s/%s" % (folder, name),
        "bytes": len(raw),
        "mime": mime,
    }


def delete_folder(upload_dir: str, folder: str = "frames") -> int:
    target = os.path.join(upload_dir, folder)
    removed = 0
    if not os.path.isdir(target):
        return 0
    for name in os.listdir(target):
        path = os.path.join(target, name)
        if os.path.isfile(path):
            try:
                os.unlink(path)
                removed += 1
            except OSError:
                pass
    return removed


def delete_frame_urls(upload_dir: str, urls, keep_urls=()) -> int:
    """Remove orphaned frame files, never a URL another analysis still references."""
    folder = os.path.join(upload_dir, "frames")
    kept = set(keep_urls or ())
    removed = 0
    for url in set(urls or ()):
        if not isinstance(url, str) or url in kept:
            continue
        if not url.startswith("/uploads/frames/"):
            continue
        name = url.rsplit("/", 1)[-1]
        if not name or name != os.path.basename(url):
            continue
        path = os.path.join(folder, name)
        try:
            if os.path.isfile(path):
                os.unlink(path)
                removed += 1
        except OSError:
            continue
    return removed


def folder_stats(upload_dir: str) -> dict:
    total = 0
    count = 0
    for base, _dirs, files in os.walk(upload_dir):
        for name in files:
            path = os.path.join(base, name)
            try:
                total += os.path.getsize(path)
                count += 1
            except OSError:
                continue
    return {"files": count, "bytes": total}
