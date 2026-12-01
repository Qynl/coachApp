"""Shared application context: settings, database, Ollama client, log buffer."""

from __future__ import annotations

import os
import time

from .db import Store
from .events import EventLog
from .ollama import OllamaClient
from .settings import Settings
from .tts import TTSService


class Context:
    def __init__(self, root: str, data_dir: str, debug: bool = False, bind_host: str = "127.0.0.1"):
        self.root = os.path.abspath(root)
        self.data_dir = os.path.abspath(data_dir)
        self.web_dir = os.path.join(self.root, "web")
        self.upload_dir = os.path.join(self.data_dir, "uploads")
        self.debug = debug
        self.bind_host = bind_host or "127.0.0.1"
        self.started_at = time.time()

        os.makedirs(self.data_dir, exist_ok=True)
        os.makedirs(self.upload_dir, exist_ok=True)

        self.log = EventLog()
        self.settings = Settings(os.path.join(self.data_dir, "settings.json"))
        self.store = Store(os.path.join(self.data_dir, "lab.db"))
        self.ollama = OllamaClient(self.settings.get, self.log)
        self.tts = TTSService(os.path.join(self.data_dir, "tts"))

    def describe(self) -> dict:
        return {
            "root": self.root,
            "dataDir": self.data_dir,
            "webDir": self.web_dir,
            "uploadDir": self.upload_dir,
            "debug": self.debug,
            "uptimeSeconds": round(time.time() - self.started_at, 1),
        }

    def close(self) -> None:
            # The server opens short-lived SQLite connections, so there is
            # nothing held open here. Flush settings as a final safety net.
        try:
            self.settings.save()
        except OSError:
            pass
