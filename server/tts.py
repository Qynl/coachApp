"""Local text-to-speech using engines that already ship with the operating system.

No Python packages, no cloud calls, no API keys. The browser asks this service
for a WAV; the service drives the platform voice engine and caches the result on
disk. When no engine exists the app keeps working: the browser can still speak
the script live, and rendered videos fall back to music, game audio and captions.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import tempfile
import threading
import wave

MAX_TEXT = 1200
TIMEOUT = 45


class TTSError(Exception):
    def __init__(self, message: str, status: int = 503):
        super().__init__(message)
        self.status = status


def _clean(text: str) -> str:
    value = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", str(text or ""))
    value = re.sub(r"[ \t]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def _wav_ok(path: str) -> bool:
    try:
        if os.path.getsize(path) < 128:
            return False
        with open(path, "rb") as handle:
            header = handle.read(12)
        if header[:4] != b"RIFF" or header[8:12] != b"WAVE":
            return False
        with wave.open(path, "rb") as audio:
            return audio.getnframes() > 0 and audio.getframerate() >= 8000
    except (OSError, wave.Error, EOFError):
        return False


class TTSService:
    """Detect a platform voice once, then synthesize WAVs into a cache folder."""

    def __init__(self, cache_dir: str):
        self.cache_dir = os.path.abspath(cache_dir)
        os.makedirs(self.cache_dir, exist_ok=True)
        self._lock = threading.Lock()
        self._engine = None
        self._probed = False

    # -- engine detection ------------------------------------------------
    def engine(self):
        if self._probed:
            return self._engine
        self._probed = True
        if os.name == "nt":
            powershell = shutil.which("powershell") or shutil.which("pwsh")
            if powershell:
                self._engine = {
                    "id": "windows",
                    "label": "Windows system voice",
                    "command": powershell,
                }
        elif shutil.which("say") and shutil.which("afconvert"):
            self._engine = {
                "id": "macos",
                "label": "macOS system voice",
                "command": shutil.which("say"),
                "convert": shutil.which("afconvert"),
            }
        else:
            for name in ("espeak-ng", "espeak"):
                command = shutil.which(name)
                if command:
                    self._engine = {
                        "id": "espeak",
                        "label": "eSpeak NG" if name == "espeak-ng" else "eSpeak",
                        "command": command,
                    }
                    break
            if not self._engine:
                command = shutil.which("text2wave")
                if command:
                    self._engine = {
                        "id": "festival",
                        "label": "Festival text2wave",
                        "command": command,
                    }
        return self._engine

    def clear(self) -> None:
        try:
            for name in os.listdir(self.cache_dir):
                if name.endswith(".wav"):
                    try:
                        os.remove(os.path.join(self.cache_dir, name))
                    except OSError:
                        pass
        except OSError:
            pass

    def status(self) -> dict:
        engine = self.engine()
        if engine:
            return {
                "available": True,
                "engine": engine["id"],
                "label": engine["label"],
                "mode": "system",
                "hint": "",
            }
        return {
            "available": False,
            "engine": "",
            "label": "Browser voice",
            "mode": "browser",
            "hint": (
                "No local voice engine was found. Live previews still speak with your "
                "browser's built-in voice. Exported videos keep the music, game audio and "
                "captions but cannot include that voice. macOS and Windows include a voice; "
                "on Linux install eSpeak NG to add narration to exports."
            ),
        }

    # -- synthesis -------------------------------------------------------
    def synthesize(self, text: str) -> dict:
        cleaned = _clean(text)
        if not cleaned:
            raise TTSError("There is no narration to speak.", 400)
        if len(cleaned) > MAX_TEXT:
            cleaned = cleaned[:MAX_TEXT].rsplit(" ", 1)[0] + "…"
        engine = self.engine()
        if not engine:
            raise TTSError("No local voice engine is available on this machine.")

        digest = hashlib.sha256(("%s\n%s" % (engine["id"], cleaned)).encode("utf-8")).hexdigest()[:40]
        target = os.path.join(self.cache_dir, digest + ".wav")
        if _wav_ok(target):
            return {"file": target, "name": digest, "engine": engine["id"], "cached": True}

        with self._lock:
            if _wav_ok(target):
                return {"file": target, "name": digest, "engine": engine["id"], "cached": True}
            temp_dir = tempfile.mkdtemp(prefix="tts-", dir=self.cache_dir)
            text_path = os.path.join(temp_dir, "script.txt")
            raw_path = os.path.join(temp_dir, "voice.wav")
            try:
                with open(text_path, "w", encoding="utf-8") as handle:
                    handle.write(cleaned)
                self._run(engine, text_path, raw_path)
                if not _wav_ok(raw_path):
                    raise TTSError("The local voice engine returned no usable audio.")
                os.replace(raw_path, target)
            except subprocess.TimeoutExpired:
                raise TTSError("The local voice engine took too long. Try a shorter script.")
            except subprocess.CalledProcessError as error:
                detail = (error.stderr or error.stdout or b"")[-300:]
                if isinstance(detail, bytes):
                    detail = detail.decode("utf-8", "replace")
                raise TTSError("The local voice engine failed. %s" % (detail.strip() or "No detail."))
            finally:
                shutil.rmtree(temp_dir, ignore_errors=True)
        return {"file": target, "name": digest, "engine": engine["id"], "cached": False}

    def _run(self, engine: dict, text_path: str, out_path: str) -> None:
        if engine["id"] == "windows":
            script = os.path.join(self.cache_dir, "speak.ps1")
            if not os.path.isfile(script):
                with open(script, "w", encoding="utf-8") as handle:
                    handle.write(
                        "param([string]$TextFile,[string]$OutFile)\n"
                        "Add-Type -AssemblyName System.Speech\n"
                        "$text=[IO.File]::ReadAllText($TextFile)\n"
                        "$synth=New-Object System.Speech.Synthesis.SpeechSynthesizer\n"
                        "$synth.Rate=0\n"
                        "$synth.SetOutputToWaveFile($OutFile)\n"
                        "$synth.Speak($text)\n"
                        "$synth.Dispose()\n"
                    )
            subprocess.run(
                [
                    engine["command"],
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    script,
                    "-TextFile",
                    text_path,
                    "-OutFile",
                    out_path,
                ],
                check=True,
                capture_output=True,
                timeout=TIMEOUT,
            )
            return

        if engine["id"] == "macos":
            aiff_path = out_path + ".aiff"
            subprocess.run(
                [engine["command"], "-f", text_path, "-o", aiff_path],
                check=True,
                capture_output=True,
                timeout=TIMEOUT,
            )
            try:
                subprocess.run(
                    [engine["convert"], "-f", "WAVE", "-d", "LEI16@22050", aiff_path, out_path],
                    check=True,
                    capture_output=True,
                    timeout=TIMEOUT,
                )
            finally:
                try:
                    os.remove(aiff_path)
                except OSError:
                    pass
            return

        if engine["id"] == "festival":
            with open(text_path, "r", encoding="utf-8") as handle:
                text = handle.read()
            subprocess.run(
                [engine["command"], "-o", out_path],
                input=text.encode("utf-8"),
                check=True,
                capture_output=True,
                timeout=TIMEOUT,
            )
            return

        subprocess.run(
            [engine["command"], "-w", out_path, "-f", text_path, "-s", "158", "-v", "en-us"],
            check=True,
            capture_output=True,
            timeout=TIMEOUT,
        )
