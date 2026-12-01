"""The entire HTTP surface: static files, JSON API, and NDJSON streaming."""

from __future__ import annotations

import json
import mimetypes
import os
import platform
import re
import sys
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler

from . import __version__
from . import assets as asset_store
from .db import AIM_DIFFICULTIES, AIM_MODES
from .ollama import OllamaError, parse_model_reference
from .tts import TTSError
from .util import human_bytes, utc_now

MAX_BODY_BYTES = 32 * 1024 * 1024

MIME_OVERRIDES = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json",
    ".woff2": "font/woff2",
    ".map": "application/json; charset=utf-8",
}

API_ROUTES = [
    ("GET", r"^/api/health$", "api_health"),
    ("GET", r"^/api/models$", "api_models"),
    ("POST", r"^/api/models/pull$", "api_pull"),
    ("GET", r"^/api/settings$", "api_settings_get"),
    ("PUT", r"^/api/settings$", "api_settings_put"),
    ("POST", r"^/api/chat$", "api_chat"),
    ("GET", r"^/api/sessions$", "api_sessions"),
    ("POST", r"^/api/sessions$", "api_session_create"),
    ("GET", r"^/api/sessions/(?P<sid>[A-Za-z0-9_-]{4,64})$", "api_session_get"),
    ("PATCH", r"^/api/sessions/(?P<sid>[A-Za-z0-9_-]{4,64})$", "api_session_patch"),
    ("DELETE", r"^/api/sessions/(?P<sid>[A-Za-z0-9_-]{4,64})$", "api_session_delete"),
    (
        "POST",
        r"^/api/sessions/(?P<sid>[A-Za-z0-9_-]{4,64})/messages$",
        "api_message_create",
    ),
    (
        "DELETE",
        r"^/api/sessions/(?P<sid>[A-Za-z0-9_-]{4,64})/messages/(?P<mid>\d{1,12})$",
        "api_message_delete",
    ),
    ("GET", r"^/api/analyses$", "api_analyses"),
    ("POST", r"^/api/analyses$", "api_analysis_create"),
    ("GET", r"^/api/analyses/(?P<aid>[A-Za-z0-9_-]{4,64})$", "api_analysis_get"),
    ("PATCH", r"^/api/analyses/(?P<aid>[A-Za-z0-9_-]{4,64})$", "api_analysis_patch"),
    ("DELETE", r"^/api/analyses/(?P<aid>[A-Za-z0-9_-]{4,64})$", "api_analysis_delete"),
    ("POST", r"^/api/assets$", "api_asset_create"),
    ("GET", r"^/api/drills/log$", "api_drill_log"),
    ("POST", r"^/api/drills/log$", "api_drill_create"),
    ("DELETE", r"^/api/drills/log/(?P<did>\d{1,12})$", "api_drill_delete"),
    ("GET", r"^/api/aim/runs$", "api_aim_runs"),
    ("POST", r"^/api/aim/runs$", "api_aim_create"),
    ("DELETE", r"^/api/aim/runs/(?P<rid>\d{1,12})$", "api_aim_delete"),
    ("GET", r"^/api/progress$", "api_progress"),
    ("GET", r"^/api/knowledge$", "api_knowledge_get"),
    ("PUT", r"^/api/knowledge$", "api_knowledge_put"),
    ("GET", r"^/api/tts/status$", "api_tts_status"),
    ("POST", r"^/api/tts$", "api_tts_create"),
    ("GET", r"^/api/tts/(?P<name>[a-f0-9]{16,64})\.wav$", "api_tts_audio"),
    ("GET", r"^/api/diagnostics$", "api_diagnostics"),
    ("GET", r"^/api/data/export$", "api_export"),
    ("POST", r"^/api/data/reset$", "api_reset"),
]

COMPILED_ROUTES = [(method, re.compile(pattern), handler) for method, pattern, handler in API_ROUTES]
KNOWN_API_PATHS = [re.compile(pattern) for _method, pattern, _handler in API_ROUTES]


class ApiError(Exception):
    def __init__(self, status: int, message: str, code: str = "bad_request"):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def _clean_notes(value) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:12000]


def make_handler(ctx):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "FrameAdvantage/" + __version__

        # -- logging -----------------------------------------------------
        def log_message(self, fmt, *args):  # silence the default per-request line
            return

        # -- low-level responses ----------------------------------------
        def _send(self, status, body: bytes, content_type, extra_headers=None):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            for key, value in (extra_headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD" and body:
                self.wfile.write(body)
            self._responded = True

        def json(self, payload, status=200, headers=None):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self._send(status, body, "application/json; charset=utf-8", headers)

        def text(self, message, status=200):
            self._send(status, message.encode("utf-8"), "text/plain; charset=utf-8")

        def stream(self, content_type, chunks):
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Cache-Control", "no-store, no-transform")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            self._responded = True
            for chunk in chunks:
                if isinstance(chunk, str):
                    chunk = chunk.encode("utf-8")
                try:
                    self.wfile.write(chunk)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    return

        # -- request plumbing -------------------------------------------
        def _read_body(self):
            raw_length = self.headers.get("Content-Length")
            if not raw_length:
                return {}
            try:
                length = int(raw_length)
            except ValueError:
                raise ApiError(400, "Invalid Content-Length header")
            if length > MAX_BODY_BYTES:
                raise ApiError(413, "Request body is too large")
            if length <= 0:
                return {}
            data = self.rfile.read(length)
            if not data:
                return {}
            try:
                parsed = json.loads(data.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                raise ApiError(400, "Request body must be valid JSON")
            if not isinstance(parsed, dict):
                raise ApiError(400, "Request body must be a JSON object")
            return parsed

        def q(self, name, default=None):
            values = self.query.get(name)
            if not values:
                return default
            return values[0]

        def qflag(self, name):
            return str(self.q(name, "")).lower() in ("1", "true", "yes", "on")

        def qint(self, name, default, low=1, high=500):
            try:
                value = int(self.q(name, default))
            except (TypeError, ValueError):
                value = int(default)
            return max(low, min(high, value))

        # -- dispatch ----------------------------------------------------
        def do_GET(self):
            self._handle("GET")

        def do_HEAD(self):
            self._handle("HEAD")

        def do_POST(self):
            self._handle("POST")

        def do_PUT(self):
            self._handle("PUT")

        def do_PATCH(self):
            self._handle("PATCH")

        def do_DELETE(self):
            self._handle("DELETE")

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Allow", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def _handle(self, method):
            started = time.perf_counter()
            self._responded = False
            self.body = {}
            parsed = urllib.parse.urlsplit(self.path)
            path = urllib.parse.unquote(parsed.path)
            self.query = urllib.parse.parse_qs(parsed.query)
            try:
                if path.startswith("/api/"):
                    self._route_api(method, path)
                else:
                    self._serve_static(path, head=method == "HEAD")
                if path.startswith("/api/") and ctx.debug:
                    ctx.log.add(
                        "api",
                        "%s %s" % (method, path),
                        ms=round((time.perf_counter() - started) * 1000),
                    )
            except ApiError as error:
                if not self._responded:
                    self.json({"error": {"code": error.code, "message": error.message}}, error.status)
            except OllamaError as error:
                if not self._responded:
                    self.json(
                        {"error": {"code": error.code, "message": error.message}},
                        error.status or 400,
                    )
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception as error:  # noqa: BLE001 - last-resort guard
                ctx.log.add(
                    "error",
                    "%s %s crashed: %s" % (method, path, error),
                    detail=traceback.format_exc()[-1600:],
                )
                if not self._responded:
                    try:
                        self.json(
                            {
                                "error": {
                                    "code": "internal",
                                    "message": "Server error: %s" % str(error)[:300],
                                }
                            },
                            500,
                        )
                    except Exception:
                        pass

        def _host_allowed(self):
            bind = (getattr(ctx, "bind_host", "127.0.0.1") or "").strip().lower()
            if bind not in ("127.0.0.1", "localhost", "::1", "[::1]"):
                return True
            host = (self.headers.get("Host") or "").strip().lower()
            if not host:
                return False
            if host.startswith("["):
                host = host.split("]", 1)[0] + "]"
            elif ":" in host:
                host = host.rsplit(":", 1)[0]
            return host in ("localhost", "127.0.0.1", "::1", "[::1]")

        def _check_mutation_origin(self):
            site = (self.headers.get("Sec-Fetch-Site") or "").lower()
            if site == "cross-site":
                raise ApiError(403, "Cross-site requests are not allowed.", "forbidden")
            if site in ("same-origin", "none"):
                return
            # Older browsers do not send Sec-Fetch-Site; fall back to Origin/Host.
            origin = self.headers.get("Origin")
            if not origin:
                return
            parsed_origin = urllib.parse.urlsplit(origin)
            host = (self.headers.get("Host") or "").strip().lower()
            if not host or parsed_origin.netloc.lower() != host:
                raise ApiError(403, "Cross-origin requests are not allowed.", "forbidden")

        def _route_api(self, method, path):
            if not self._host_allowed():
                raise ApiError(
                    403,
                    "This app only answers to localhost. Restart with --host 0.0.0.0 for LAN access.",
                    "forbidden",
                )
            if method in ("POST", "PUT", "PATCH", "DELETE"):
                self._check_mutation_origin()
            allowed = []
            for route_method, pattern, handler_name in COMPILED_ROUTES:
                match = pattern.match(path)
                if not match:
                    continue
                if route_method != method and not (method == "HEAD" and route_method == "GET"):
                    allowed.append(route_method)
                    continue
                if method in ("POST", "PUT", "PATCH"):
                    self.body = self._read_body()
                getattr(self, handler_name)(**match.groupdict())
                return
            if allowed:
                raise ApiError(405, "Method %s not allowed here. Try %s." % (method, ", ".join(sorted(set(allowed)))))
            for compiled in KNOWN_API_PATHS:
                if compiled.match(path):
                    raise ApiError(405, "Method %s not allowed here." % method)
            raise ApiError(404, "No API endpoint matches %s" % path)

        # -- static files ------------------------------------------------
        def _serve_static(self, path, head=False):
            if path in ("", "/"):
                path = "/index.html"
            if path == "/favicon.ico":
                path = "/assets/favicon.svg"
            if path.startswith("/uploads/"):
                root = ctx.upload_dir
                relative = path[len("/uploads/"):]
            else:
                root = ctx.web_dir
                relative = path.lstrip("/")
            relative = urllib.parse.unquote(relative)
            if not relative or ".." in relative.split("/") or relative.startswith("/"):
                raise ApiError(404, "Not found")
            full = os.path.realpath(os.path.join(root, relative))
            root_real = os.path.realpath(root)
            if not (full == root_real or full.startswith(root_real + os.sep)):
                raise ApiError(404, "Not found")
            if not os.path.isfile(full):
                if path.startswith("/uploads/"):
                    raise ApiError(404, "That frame is no longer on disk.")
                raise ApiError(404, "Not found: %s" % path)
            extension = os.path.splitext(full)[1].lower()
            content_type = MIME_OVERRIDES.get(extension) or mimetypes.guess_type(full)[0] or "application/octet-stream"
            try:
                with open(full, "rb") as handle:
                    body = handle.read()
            except OSError as error:
                raise ApiError(500, "Could not read %s: %s" % (relative, error))
            headers = {"Cache-Control": "no-cache"} if not path.startswith("/uploads/") else {"Cache-Control": "public, max-age=86400"}
            self._send(200, body, content_type, headers)

        # ===============================================================
        # API: system
        # ===============================================================
        def api_health(self):
            health = ctx.ollama.health()
            counts = ctx.store.stats()
            models_payload = None
            if health["reachable"]:
                try:
                    models_payload = ctx.ollama.models()
                except Exception:
                    models_payload = None
            self.json(
                {
                    "ok": True,
                    "app": {
                        "name": "Frame Advantage",
                        "version": __version__,
                        "python": platform.python_version(),
                        "platform": platform.system(),
                        "dataDir": ctx.data_dir,
                    },
                    "ollama": dict(health, modelCount=len((models_payload or {}).get("models") or []) if models_payload else None),
                    "counts": counts,
                    "time": utc_now(),
                }
            )

        def api_models(self):
            payload = ctx.ollama.models(refresh=self.qflag("refresh"))
            self.json(payload)

        def api_pull(self):
            try:
                name = parse_model_reference(self.body.get("name", ""))
            except ValueError as error:
                raise ApiError(400, str(error))
            ctx.log.add("info", "Pulling model %s" % name)
            self.stream("application/x-ndjson; charset=utf-8", ctx.ollama.pull(name))

        def api_settings_get(self):
            self.json(ctx.settings.describe())

        def api_settings_put(self):
            try:
                updated = ctx.settings.update(self.body)
            except ValueError as error:
                raise ApiError(400, str(error))
            ctx.ollama.invalidate()
            ctx.log.add("info", "Settings updated (model=%s, vision=%s)" % (updated.get("model"), updated.get("visionModel")))
            self.json(ctx.settings.describe())

        def api_chat(self):
            try:
                payload = ctx.ollama.build_chat_payload(self.body, ctx.settings.get())
            except OllamaError as error:
                raise ApiError(error.status or 400, error.message, error.code)
            except ValueError as error:
                raise ApiError(400, str(error))
            timeout = 900 if any(message.get("images") for message in payload["messages"]) else 600
            self.stream("application/x-ndjson; charset=utf-8", ctx.ollama.chat(payload, timeout=timeout))

        # ===============================================================
        # API: sessions
        # ===============================================================
        def api_sessions(self):
            game = str(self.q("game", "") or "")
            if game and game not in ("rivals", "minecraft"):
                game = ""
            sessions = ctx.store.list_sessions(
                game=game,
                query=str(self.q("q", "") or "")[:80],
                limit=self.qint("limit", 60, 1, 200),
            )
            self.json({"sessions": sessions})

        def api_session_create(self):
            game = str(self.body.get("game") or "rivals")
            if game not in ("rivals", "minecraft"):
                raise ApiError(400, "Unknown game")
            session = ctx.store.create_session(
                game=game,
                title=str(self.body.get("title") or "New coaching session")[:160],
                persona=str(self.body.get("persona") or "")[:40],
                model=str(self.body.get("model") or "")[:200],
                mode="coach",
            )
            self.json({"session": session}, 201)

        def api_session_get(self, sid):
            payload = ctx.store.get_session(sid)
            if not payload:
                raise ApiError(404, "Session not found")
            self.json(payload)

        def api_session_patch(self, sid):
            if not ctx.store.get_session(sid):
                raise ApiError(404, "Session not found")
            payload = ctx.store.update_session(sid, self.body)
            self.json(payload)

        def api_session_delete(self, sid):
            if not ctx.store.delete_session(sid):
                raise ApiError(404, "Session not found")
            self.json({"ok": True})

        def api_message_delete(self, sid, mid):
            if not ctx.store.get_session(sid):
                raise ApiError(404, "Session not found")
            if not ctx.store.delete_message(sid, int(mid)):
                raise ApiError(404, "Message not found")
            self.json({"ok": True})

        def api_message_create(self, sid):
            if not ctx.store.get_session(sid):
                raise ApiError(404, "Session not found")
            role = str(self.body.get("role") or "user")
            if role not in ("user", "assistant"):
                raise ApiError(400, "Only user and assistant messages are stored")
            content = self.body.get("content")
            if not isinstance(content, str) or not content.strip():
                raise ApiError(400, "Message content cannot be empty")
            meta = self.body.get("meta") if isinstance(self.body.get("meta"), dict) else {}
            message = ctx.store.add_message(
                sid,
                role,
                content[:60000],
                str(self.body.get("model") or "")[:200],
                meta,
            )
            self.json({"message": message}, 201)

        # ===============================================================
        # API: analyses
        # ===============================================================
        def api_analyses(self):
            game = str(self.q("game", "") or "")
            if game and game not in ("rivals", "minecraft"):
                game = ""
            self.json({"analyses": ctx.store.list_analyses(game=game, limit=self.qint("limit", 40, 1, 200))})

        def api_analysis_create(self):
            body = self.body
            frames = body.get("frames")
            if not isinstance(frames, list) or not frames:
                raise ApiError(400, "An analysis needs at least one frame")
            if len(frames) > 24:
                raise ApiError(400, "Too many frames (max 24)")
            clean_frames = []
            for frame in frames:
                if not isinstance(frame, dict):
                    continue
                url = str(frame.get("url") or "")
                if not url.startswith("/uploads/"):
                    raise ApiError(400, "Frame images must be saved assets first")
                clean_frames.append(
                    {
                        "url": url,
                        "time": round(float(frame.get("time") or 0), 3),
                        "width": int(frame.get("width") or 0),
                        "height": int(frame.get("height") or 0),
                        "analysis": frame.get("analysis") if isinstance(frame.get("analysis"), dict) else {},
                        "error": str(frame.get("error") or "")[:300],
                    }
                )
            if not clean_frames:
                raise ApiError(400, "No usable frames in payload")
            score = body.get("score") if isinstance(body.get("score"), dict) else {}
            report = body.get("report") if isinstance(body.get("report"), dict) else {}
            checklist = []
            for index, item in enumerate(body.get("checklist") or []):
                if not isinstance(item, dict):
                    continue
                label = str(item.get("label") or "").strip()
                if not label:
                    continue
                checklist.append({"id": str(item.get("id") or "c%d" % (index + 1))[:40], "label": label[:220], "done": bool(item.get("done"))})
            game = str(body.get("game") or "rivals")
            if game not in ("rivals", "minecraft"):
                raise ApiError(400, "Unknown game")
            analysis = ctx.store.create_analysis(
                {
                    "title": body.get("title") or "VOD breakdown",
                    "game": game,
                    "model": body.get("model") or "",
                    "persona": body.get("persona") or "",
                    "source": body.get("source") or "",
                    "duration": float(body.get("duration") or 0),
                    "frameCount": len(clean_frames),
                    "score": score,
                    "report": report,
                    "frames": clean_frames,
                    "checklist": checklist,
                }
            )
            ctx.log.add("info", "Saved analysis %s (%d frames)" % (analysis["id"], len(clean_frames)))
            self.json({"analysis": analysis}, 201)

        def api_analysis_get(self, aid):
            analysis = ctx.store.get_analysis(aid)
            if not analysis:
                raise ApiError(404, "Analysis not found")
            self.json({"analysis": analysis})

        def api_analysis_patch(self, aid):
            if not ctx.store.get_analysis(aid):
                raise ApiError(404, "Analysis not found")
            patch = {}
            if isinstance(self.body.get("checklist"), list):
                checklist = []
                for index, item in enumerate(self.body["checklist"][:24]):
                    if not isinstance(item, dict):
                        continue
                    label = str(item.get("label") or "").strip()
                    if not label:
                        continue
                    checklist.append(
                        {
                            "id": str(item.get("id") or "c%d" % (index + 1))[:40],
                            "label": label[:220],
                            "done": bool(item.get("done")),
                        }
                    )
                patch["checklist"] = checklist
            if "title" in self.body:
                patch["title"] = str(self.body.get("title") or "")[:180]
            self.json({"analysis": ctx.store.update_analysis(aid, patch)})

        def api_analysis_delete(self, aid):
            analysis = ctx.store.get_analysis(aid)
            if not analysis:
                raise ApiError(404, "Analysis not found")
            if not ctx.store.delete_analysis(aid):
                raise ApiError(404, "Analysis not found")
            frame_urls = [
                frame.get("url")
                for frame in analysis.get("frames") or []
                if isinstance(frame, dict) and isinstance(frame.get("url"), str)
            ]
            if frame_urls:
                asset_store.delete_frame_urls(ctx.upload_dir, frame_urls, ctx.store.all_frame_urls())
            self.json({"ok": True})

        # ===============================================================
        # API: local narration (TTS)
        # ===============================================================
        def api_tts_status(self):
            self.json(ctx.tts.status())

        def api_tts_create(self):
            text = self.body.get("text") if isinstance(self.body, dict) else ""
            try:
                result = ctx.tts.synthesize(text)
            except TTSError as error:
                raise ApiError(error.status, str(error), "tts_unavailable")
            self.json(
                {
                    "url": "/api/tts/%s.wav" % result["name"],
                    "name": result["name"],
                    "engine": result["engine"],
                    "cached": result["cached"],
                }
            )

        def api_tts_audio(self, name):
            path = os.path.join(ctx.tts.cache_dir, name + ".wav")
            if not os.path.isfile(path):
                raise ApiError(404, "That narration clip is no longer cached.")
            try:
                with open(path, "rb") as handle:
                    body = handle.read()
            except OSError as error:
                raise ApiError(500, "Could not read the narration clip: %s" % error)
            self._send(
                200,
                body,
                "audio/wav",
                {"Cache-Control": "public, max-age=31536000, immutable"},
            )

        # ===============================================================
        # API: assets, drills, progress, knowledge
        # ===============================================================
        def api_asset_create(self):
            data_url = self.body.get("dataUrl")
            if not isinstance(data_url, str):
                raise ApiError(400, "dataUrl is required")
            try:
                saved = asset_store.save_image(ctx.upload_dir, data_url, folder="frames")
            except ValueError as error:
                raise ApiError(400, str(error))
            self.json(saved, 201)

        def api_drill_log(self):
            self.json({"entries": ctx.store.list_drills(limit=self.qint("limit", 300, 1, 500))})

        def api_drill_create(self):
            drill_id = str(self.body.get("drillId") or "").strip()
            if not re.match(r"^[a-z0-9-]{3,60}$", drill_id):
                raise ApiError(400, "Invalid drill id")
            game = str(self.body.get("game") or "rivals")
            if game not in ("rivals", "minecraft"):
                raise ApiError(400, "Unknown game")
            try:
                reps = max(1, min(99, int(self.body.get("reps") or 1)))
            except (TypeError, ValueError):
                reps = 1
            try:
                minutes = max(0.0, min(240.0, float(self.body.get("minutes") or 0)))
            except (TypeError, ValueError):
                minutes = 0.0
            entry = ctx.store.log_drill(
                drill_id,
                game,
                title=str(self.body.get("title") or "")[:140],
                reps=reps,
                minutes=minutes,
                note=str(self.body.get("note") or "")[:400],
            )
            self.json({"entry": entry}, 201)

        def api_drill_delete(self, did):
            if not ctx.store.delete_drill(int(did)):
                raise ApiError(404, "Drill log entry not found")
            self.json({"ok": True})

        def api_aim_runs(self):
            game = str(self.q("game", "") or "")
            if game not in ("rivals", "minecraft"):
                game = ""
            mode = str(self.q("mode", "") or "")
            if mode not in AIM_MODES:
                mode = ""
            self.json(
                {
                    "runs": ctx.store.list_aim_runs(
                        game=game, mode=mode, limit=self.qint("limit", 80, 1, 500)
                    ),
                    "summary": ctx.store.aim_summary(game),
                }
            )

        def api_aim_create(self):
            game = str(self.body.get("game") or "rivals")
            if game not in ("rivals", "minecraft"):
                raise ApiError(400, "Unknown game")
            mode = str(self.body.get("mode") or "")
            if mode not in AIM_MODES:
                raise ApiError(400, "Unknown aim mode")
            difficulty = str(self.body.get("difficulty") or "normal")
            if difficulty not in AIM_DIFFICULTIES:
                difficulty = "normal"

            def number(key, low, high, default=0.0):
                try:
                    value = float(self.body.get(key))
                except (TypeError, ValueError):
                    value = float(default)
                if value != value:  # NaN guard
                    value = float(default)
                return max(low, min(high, value))

            detail = self.body.get("detail")
            if not isinstance(detail, dict):
                detail = {}
            try:
                if len(json.dumps(detail)) > 4000:
                    detail = {}
            except (TypeError, ValueError):
                detail = {}

            run = ctx.store.log_aim_run(
                {
                    "game": game,
                    "mode": mode,
                    "score": int(number("score", 0, 1_000_000)),
                    "accuracy": number("accuracy", 0, 1),
                    "hits": int(number("hits", 0, 100_000)),
                    "misses": int(number("misses", 0, 100_000)),
                    "bestStreak": int(number("bestStreak", 0, 100_000)),
                    "avgTime": number("avgTime", 0, 600_000),
                    "avgReaction": number("avgReaction", 0, 600_000),
                    "duration": number("duration", 1, 900),
                    "difficulty": difficulty,
                    "detail": detail,
                }
            )
            self.json({"run": run, "summary": ctx.store.aim_summary(game)}, 201)

        def api_aim_delete(self, rid):
            if not ctx.store.delete_aim_run(int(rid)):
                raise ApiError(404, "Aim run not found")
            self.json({"ok": True})

        def api_progress(self):
            self.json(ctx.store.progress_payload())

        def api_knowledge_get(self):
            stored = ctx.store.get_kv("meta_notes", {}) or {}
            self.json(
                {
                    "notes": {
                        "rivals": str((stored.get("rivals") or {}).get("notes") or ""),
                        "minecraft": str((stored.get("minecraft") or {}).get("notes") or ""),
                    },
                    "updatedAt": str(stored.get("updatedAt") or ""),
                }
            )

        def api_knowledge_put(self):
            game = str(self.body.get("game") or "")
            if game not in ("rivals", "minecraft"):
                raise ApiError(400, "Unknown game")
            stored = ctx.store.get_kv("meta_notes", {}) or {}
            notes = dict(stored.get("notes") or {})
            notes[game] = {"notes": _clean_notes(self.body.get("notes"))}
            payload = {"notes": notes, "updatedAt": utc_now()}
            ctx.store.set_kv("meta_notes", payload)
            self.json(payload)

        def api_diagnostics(self):
            uploads = asset_store.folder_stats(ctx.upload_dir)
            health = ctx.ollama.health()
            self.json(
                {
                    "app": {
                        "name": "Frame Advantage",
                        "version": __version__,
                        "python": platform.python_version(),
                        "platform": platform.platform(),
                        "pid": os.getpid(),
                        "startedAt": utc_now(),
                        "uptimeSeconds": ctx.describe()["uptimeSeconds"],
                        "debug": ctx.debug,
                    },
                    "paths": {
                        "root": ctx.root,
                        "data": ctx.data_dir,
                        "database": ctx.store.path,
                        "uploads": ctx.upload_dir,
                        "uploadsHuman": human_bytes(uploads["bytes"]),
                    },
                    "settings": ctx.settings.get(),
                    "ollama": health,
                    "counts": ctx.store.stats(),
                    "logs": ctx.log.tail(150),
                    "pythonExecutable": sys.executable,
                }
            )

        # ===============================================================
        # API: data management
        # ===============================================================
        def api_export(self):
            payload = {
                "app": "Frame Advantage",
                "version": __version__,
                "exportedAt": utc_now(),
                "settings": ctx.settings.get(),
                "knowledge": ctx.store.get_kv("meta_notes", {}),
                "data": ctx.store.export_payload(),
            }
            body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
            filename = "frame-advantage-backup-%s.json" % time.strftime("%Y%m%d-%H%M")
            self._send(
                200,
                body,
                "application/json; charset=utf-8",
                {"Content-Disposition": 'attachment; filename="%s"' % filename},
            )

        def api_reset(self):
            scope = str(self.body.get("scope") or "all")
            if scope not in ("all", "sessions", "analyses", "drills", "aim"):
                raise ApiError(400, "Unknown reset scope")
            if self.body.get("confirm") is not True:
                raise ApiError(400, "Reset requires {confirm: true}")
            ctx.store.reset(scope)
            if scope in ("all", "analyses"):
                asset_store.delete_folder(ctx.upload_dir, "frames")
            if scope == "all":
                ctx.tts.clear()
            ctx.log.add("warn", "User reset data (scope=%s)" % scope)
            self.json({"ok": True, "scope": scope, "stats": ctx.store.stats()})

    return Handler
