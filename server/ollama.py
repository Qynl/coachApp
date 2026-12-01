"""Thin Ollama client: discovery, capability probing, streaming chat and pulls.

Everything runs through the local Python server, so the browser never talks to
Ollama directly and CORS is a non-issue. Only the standard library is used.
"""

from __future__ import annotations

import json
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

RECOMMENDED_MODELS = [
    {
        "name": "llama3.2-vision:11b",
        "label": "Llama 3.2 Vision 11B",
        "kind": "vision",
        "approx": "~7.9 GB",
        "note": "Strong all-round vision coach. Needs roughly 10 GB of VRAM or unified memory.",
    },
    {
        "name": "qwen2.5vl:7b",
        "label": "Qwen2.5-VL 7B",
        "kind": "vision",
        "approx": "~6.0 GB",
        "note": "Reads HUD text and UI elements well; good spatial reasoning for VOD frames.",
    },
    {
        "name": "gemma3:4b",
        "label": "Gemma 3 4B",
        "kind": "vision",
        "approx": "~3.3 GB",
        "note": "Smallest genuinely useful vision option. Great first download.",
    },
    {
        "name": "llava:7b",
        "label": "LLaVA 7B",
        "kind": "vision",
        "approx": "~4.7 GB",
        "note": "Classic, fast and light. Less precise on small HUD details.",
    },
    {
        "name": "llama3.1:8b",
        "label": "Llama 3.1 8B",
        "kind": "text",
        "approx": "~4.7 GB",
        "note": "Excellent text-only coach with low latency on most machines.",
    },
    {
        "name": "qwen2.5:7b",
        "label": "Qwen 2.5 7B",
        "kind": "text",
        "approx": "~4.7 GB",
        "note": "Strong structured plans, tables and matchup breakdowns.",
    },
    {
        "name": "phi4:14b",
        "label": "Phi-4 14B",
        "kind": "text",
        "approx": "~9.1 GB",
        "note": "Deeper reasoning if you have the memory to spare.",
    },
]

VISION_HINTS = (
    "llava",
    "bakllava",
    "moondream",
    "minicpm-v",
    "minicpmv",
    "qwen2-vl",
    "qwen2.5-vl",
    "qwen2.5vl",
    "qwen25vl",
    "qwen3-vl",
    "llama3.2-vision",
    "llama-3.2-11b-vision",
    "llama-3.2-90b-vision",
    "llama4",
    "llama-4",
    "gemma3",
    "mistral-small3.1",
    "mistral-small3.2",
    "granite3.2-vision",
    "granite-vision",
    "pixtral",
    "internvl",
    "phi-3.5-vision",
    "phi4-multimodal",
    "cogvlm",
    "glm4v",
    "glm-4v",
    "molmo",
    "idefics",
)

PROBE_CACHE_SECONDS = 300
LIST_CACHE_SECONDS = 8


class OllamaError(Exception):
    def __init__(self, message: str, code: str = "ollama_error", status: int = 0):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status = status


def friendly_network_error(error: BaseException, base_url: str) -> str:
    text = str(getattr(error, "reason", error) or error)
    if isinstance(error, urllib.error.HTTPError):
        try:
            body = error.read().decode("utf-8", "replace")
        except Exception:
            body = ""
        detail = body.strip()[:400]
        try:
            parsed = json.loads(body)
            if isinstance(parsed, dict) and parsed.get("error"):
                detail = str(parsed["error"])[:400]
        except ValueError:
            pass
        if error.code == 404:
            return "Ollama does not know that model (404). Pull it with `ollama pull <model>`, or choose another model. %s" % detail
        return "Ollama returned HTTP %s. %s" % (error.code, detail or "No response body.")
    if isinstance(error, (socket.timeout, TimeoutError)):
        return "Ollama did not answer in time at %s. Large models can be slow on first load; try again or use a smaller model." % base_url
    if isinstance(error, urllib.error.URLError) or isinstance(error, ConnectionError):
        return (
            "Can't reach Ollama at %s. Start it with `ollama serve` and make sure the URL in Settings is correct."
            % base_url
        )
    return "Ollama request failed: %s" % text[:400]


class OllamaClient:
    def __init__(self, get_settings, log, timeout: int = 600):
        self._get_settings = get_settings
        self._log = log
        self._timeout = timeout
        self._list_lock = threading.Lock()
        self._list_cache = None
        self._list_cache_at = 0.0
        self._probe_cache = {}
        self.last_error = ""

    # -- plumbing ------------------------------------------------------
    @property
    def base_url(self) -> str:
        return self._get_settings().get("ollamaUrl") or "http://127.0.0.1:11434"

    def _request(self, path: str, payload=None, timeout: float = 30.0, method: str = None):
        url = self.base_url.rstrip("/") + path
        data = None
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(url, data=data, method=method or ("POST" if data else "GET"))
        request.add_header("Content-Type", "application/json")
        request.add_header("Accept", "application/json")
        request.add_header("User-Agent", "FrameAdvantage/1.0")
        return urllib.request.urlopen(request, timeout=timeout)

    def _json(self, path: str, payload=None, timeout: float = 30.0):
        with self._request(path, payload, timeout) as response:
            raw = response.read()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8", "replace"))

    # -- discovery -----------------------------------------------------
    def version(self) -> str:
        data = self._json("/api/version", timeout=2.0)
        return str(data.get("version") or "unknown")

    def health(self) -> dict:
        started = time.perf_counter()
        try:
            version = self.version()
            latency = int((time.perf_counter() - started) * 1000)
            self.last_error = ""
            return {
                "reachable": True,
                "baseUrl": self.base_url,
                "version": version,
                "latencyMs": latency,
                "error": None,
            }
        except Exception as error:  # noqa: BLE001 - reported to the UI
            message = friendly_network_error(error, self.base_url)
            self.last_error = message
            return {
                "reachable": False,
                "baseUrl": self.base_url,
                "version": None,
                "latencyMs": None,
                "error": message,
            }

    def tags(self) -> list:
        data = self._json("/api/tags", timeout=10.0)
        models = data.get("models") or []
        return [model for model in models if isinstance(model, dict)]

    def show(self, name: str) -> dict:
        return self._json("/api/show", {"model": name}, timeout=20.0)

    def _probe(self, name: str, digest: str) -> dict:
        key = "%s@%s" % (name, digest or "")
        cached = self._probe_cache.get(key)
        now = time.time()
        if cached and now - cached[0] < PROBE_CACHE_SECONDS:
            return cached[1]
        detail = {}
        try:
            detail = self.show(name)
        except Exception as error:  # noqa: BLE001 - fall back to name heuristics
            self._log.add("warn", "Capability probe failed for %s: %s" % (name, error))
        info = detail.get("model_info") if isinstance(detail, dict) else None
        caps = []
        if isinstance(detail.get("capabilities"), list):
            caps = [str(item).lower() for item in detail["capabilities"]]
        name_lower = name.lower()
        hint = any(token in name_lower for token in VISION_HINTS)
        projector = bool(detail.get("projector_info"))
        families = []
        if isinstance(detail.get("details"), dict):
            families = [str(f).lower() for f in (detail["details"].get("families") or [])]
        if "clip" in families:
            projector = True
        if caps:
            vision = "vision" in caps
            source = "capabilities"
        else:
            vision = bool(hint or projector)
            source = "heuristic"
        context_length = None
        if isinstance(info, dict):
            for key, value in info.items():
                if key.endswith(".context_length") and isinstance(value, (int, float)):
                    context_length = int(value)
                    break
        result = {
            "capabilities": caps,
            "vision": vision,
            "visionSource": source,
            "contextLength": context_length,
            "families": families,
            "parameterSize": (detail.get("details") or {}).get("parameter_size")
            if isinstance(detail.get("details"), dict)
            else None,
        }
        self._probe_cache[key] = (now, result)
        return result

    def models(self, refresh: bool = False) -> dict:
        with self._list_lock:
            now = time.time()
            if not refresh and self._list_cache and now - self._list_cache_at < LIST_CACHE_SECONDS:
                return self._list_cache
        try:
            tagged = self.tags()
        except Exception as error:  # noqa: BLE001 - reported to the UI
            message = friendly_network_error(error, self.base_url)
            self.last_error = message
            payload = {
                "reachable": False,
                "baseUrl": self.base_url,
                "models": [],
                "error": message,
                "recommended": RECOMMENDED_MODELS,
            }
            return payload

        models = []
        for entry in tagged:
            name = str(entry.get("name") or entry.get("model") or "").strip()
            if not name:
                continue
            details = entry.get("details") or {}
            probe = self._probe(name, str(entry.get("digest") or ""))
            size = int(entry.get("size") or 0)
            models.append(
                {
                    "name": name,
                    "size": size,
                    "modifiedAt": entry.get("modified_at") or "",
                    "family": details.get("family") or "",
                    "parameterSize": details.get("parameter_size") or probe.get("parameterSize") or "",
                    "quantization": details.get("quantization_level") or "",
                    "capabilities": probe["capabilities"],
                    "vision": bool(probe["vision"]),
                    "visionSource": probe["visionSource"],
                    "contextLength": probe["contextLength"],
                    "digest": entry.get("digest") or "",
                }
            )
        models.sort(key=lambda model: (not model["vision"], model["name"].lower()))
        payload = {
            "reachable": True,
            "baseUrl": self.base_url,
            "models": models,
            "error": None,
            "recommended": RECOMMENDED_MODELS,
            "fetchedAt": time.time(),
        }
        with self._list_lock:
            self._list_cache = payload
            self._list_cache_at = time.time()
        self.last_error = ""
        return payload

    def invalidate(self) -> None:
        with self._list_lock:
            self._list_cache = None
            self._list_cache_at = 0.0
        self._probe_cache.clear()

    # -- streaming -----------------------------------------------------
    def _stream(self, path: str, payload: dict, timeout: float):
        """Yield decoded NDJSON lines, emitting a structured error line on failure."""
        base = self.base_url
        try:
            response = self._request(path, payload, timeout=timeout)
        except Exception as error:  # noqa: BLE001 - streamed to the browser
            message = friendly_network_error(error, base)
            self.last_error = message
            self._log.add("error", "%s failed: %s" % (path, message))
            yield json.dumps({"error": {"code": "ollama_unreachable", "message": message}}).encode() + b"\n"
            return
        try:
            while True:
                line = response.readline()
                if not line:
                    break
                line = line.strip()
                if not line:
                    continue
                try:
                    parsed = json.loads(line.decode("utf-8", "replace"))
                except ValueError:
                    continue
                if isinstance(parsed, dict) and parsed.get("error"):
                    self.last_error = str(parsed["error"])[:600]
                    self._log.add("error", "%s error: %s" % (path, self.last_error))
                    yield json.dumps(
                        {"error": {"code": "ollama_error", "message": str(parsed["error"])[:600]}}
                    ).encode() + b"\n"
                    continue
                yield json.dumps(parsed, ensure_ascii=False).encode() + b"\n"
        except (socket.timeout, TimeoutError):
            message = "Ollama stalled while streaming. The model may be too large for available memory."
            self.last_error = message
            self._log.add("error", message)
            yield json.dumps({"error": {"code": "timeout", "message": message}}).encode() + b"\n"
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:  # noqa: BLE001 - streamed to the browser
            message = friendly_network_error(error, base)
            self.last_error = message
            self._log.add("error", "%s stream died: %s" % (path, message))
            yield json.dumps({"error": {"code": "stream_error", "message": message}}).encode() + b"\n"
        finally:
            try:
                response.close()
            except Exception:
                pass

    def chat(self, payload: dict, timeout: float = None):
        return self._stream("/api/chat", payload, timeout or self._timeout)

    def pull(self, name: str):
        return self._stream("/api/pull", {"model": name, "stream": True}, timeout=3600)

    # -- payload building ---------------------------------------------
    def build_chat_payload(self, body: dict, settings: dict) -> dict:
        model = str(body.get("model") or settings.get("model") or "").strip()
        if not model:
            raise OllamaError("Pick a model first. Open Settings to choose one.", "no_model", 400)
        raw_messages = body.get("messages")
        if not isinstance(raw_messages, list) or not raw_messages:
            raise OllamaError("A chat needs at least one message.", "bad_messages", 400)
        messages = []
        for message in raw_messages[:80]:
            if not isinstance(message, dict):
                continue
            role = str(message.get("role") or "").lower()
            if role not in ("system", "user", "assistant"):
                continue
            content = message.get("content")
            if not isinstance(content, str):
                content = json.dumps(content, ensure_ascii=False)
            if len(content) > 120000:
                content = content[:120000]
            item = {"role": role, "content": content}
            images = message.get("images")
            if isinstance(images, list) and images:
                cleaned = []
                for image in images[:12]:
                    if not isinstance(image, str):
                        continue
                    image = re.sub(r"^data:image/[a-zA-Z+]+;base64,", "", image.strip())
                    if len(image) > 8000000:
                        raise OllamaError("One of the frames is too large. Re-extract at a lower size.", "image_too_large", 400)
                    cleaned.append(image)
                if cleaned:
                    item["images"] = cleaned
            messages.append(item)
        if not any(message["role"] == "user" for message in messages):
            raise OllamaError("A chat needs a user message.", "bad_messages", 400)

        options_in = body.get("options") if isinstance(body.get("options"), dict) else {}

        def number(key, fallback, low, high):
            try:
                value = float(options_in.get(key, fallback))
            except (TypeError, ValueError):
                value = float(fallback)
            return max(low, min(high, value))

        options = {
            "temperature": round(number("temperature", settings.get("temperature", 0.7), 0.0, 2.0), 2),
            "num_ctx": int(number("num_ctx", settings.get("numCtx", 4096), 512, 131072)),
            "top_p": round(number("top_p", 0.9, 0.05, 1.0), 2),
        }
        if "num_predict" in options_in:
            options["num_predict"] = int(number("num_predict", 1024, -1, 8192))
        payload = {"model": model, "messages": messages, "stream": True, "options": options}
        if str(body.get("format") or "").lower() == "json":
            payload["format"] = "json"
        keep_alive = str(body.get("keep_alive") or settings.get("keepAlive") or "10m")[:16]
        payload["keep_alive"] = keep_alive
        return payload


def parse_model_reference(text: str) -> str:
    """Accept `ollama pull x`, full commands, or a bare model name."""
    cleaned = (text or "").strip().strip("`")
    cleaned = re.sub(r"^ollama\s+pull\s+", "", cleaned, flags=re.IGNORECASE)
    cleaned = cleaned.strip().strip("'\"")
    if not re.match(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$", cleaned):
        raise ValueError("That doesn't look like a valid Ollama model name.")
    return cleaned


