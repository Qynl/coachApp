#!/usr/bin/env python3
"""Test-only Ollama stand-in used to exercise Frame Advantage end to end.

This is not part of the app. It speaks just enough of the Ollama API
(/api/version, /api/tags, /api/show, /api/chat, /api/pull) to verify the UI,
streaming, vision payloads and the analysis pipeline on a machine without models.

    python3 tools/mock_ollama.py --port 11434
"""

from __future__ import annotations

import argparse
import json
import random
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

MODELS = [
    {
        "name": "llama3.1:8b",
        "model": "llama3.1:8b",
        "size": 4_920_000_000,
        "digest": "sha256:aaa111",
        "modified_at": "2025-11-02T10:04:11Z",
        "details": {"family": "llama", "parameter_size": "8.0B", "quantization_level": "Q4_K_M"},
        "capabilities": ["completion"],
        "context": 131072,
    },
    {
        "name": "llama3.2-vision:11b",
        "model": "llama3.2-vision:11b",
        "size": 7_900_000_000,
        "digest": "sha256:bbb222",
        "modified_at": "2025-11-09T18:22:40Z",
        "details": {"family": "mllama", "parameter_size": "10.7B", "quantization_level": "Q4_K_M"},
        "capabilities": ["completion", "vision"],
        "context": 131072,
    },
    {
        "name": "llava:7b",
        "model": "llava:7b",
        "size": 4_730_000_000,
        "digest": "sha256:ccc333",
        "modified_at": "2025-10-21T08:12:00Z",
        "details": {"family": "llama", "parameter_size": "7B", "quantization_level": "Q4_0"},
        "capabilities": ["completion", "vision"],
        "context": 4096,
    },
]

FRAME_RESULT = {
    "summary": "You hold the wide angle alone while your teammate rotates, and your crosshair is parked at chest height as the doorway opens.",
    "tags": ["crosshair", "positioning", "tempo"],
    "crosshair": {"score": 6, "note": "Crosshair floats at chest height and drops further when you strafe."},
    "positioning": {"score": 7, "note": "Crate cover is fine, but your right shoulder stays exposed to the long lane."},
    "movement": {"score": 5, "note": "Straight-line strafe into close range kills your first-shot advantage."},
    "loadout": {"score": 8, "note": "Rifle primary is right for this range; utility is still unused two minutes in."},
    "mistakes": [
        {
            "title": "Same-angle repeek",
            "detail": "You re-open the exact doorway you just fired from, so the enemy pre-aims your head.",
            "fix": "Shift one body width along the wall before every second peek.",
            "severity": "high",
        },
        {
            "title": "Chest-level crosshair",
            "detail": "Aim sits below head height on the approach, costing you the first frame of the fight.",
            "fix": "Set crosshair at neck height on the corner edge before you swing.",
            "severity": "medium",
        },
    ],
    "highlights": [
        {"title": "Clean trade", "detail": "You punish the over-extended push without losing the angle."}
    ],
    "drill": "10 reps: corner-slice with a one-body-width shift between peeks, 60 seconds each.",
}

REPORT_RESULT = {
    "headline": "You win the aim duel, then lose the information war",
    "verdict": "Mechanically you are ready for the next rank. Your losses here are decisions made before the fight: repeated angles, unused utility, and a crosshair that lives too low. Fix the pre-fight checklist and these rounds flip.",
    "score": {
        "aim": 6,
        "positioning": 7,
        "movement": 5,
        "decisions": 6,
        "consistency": 6,
        "overall": 6,
    },
    "strengths": [
        "First-shot accuracy inside 12 metres is genuinely strong.",
        "You take space immediately instead of waiting for the enemy to commit.",
    ],
    "weaknesses": [
        "Repeat peeks from the same pixel give the enemy a free pre-aim.",
        "Movement is linear in close range, so you trade instead of win.",
    ],
    "mistakes": [
        {
            "title": "Same-angle repeeks",
            "detail": "Three of four deaths came from re-opening the same doorway.",
            "fix": "Shift a body width, then re-peek with a jump or crouch variation.",
            "severity": "high",
        },
        {
            "title": "Utility banked all round",
            "detail": "Grenades stayed at two charges for over 90 seconds.",
            "fix": "Throw one piece of utility within five seconds of taking space.",
            "severity": "medium",
        },
    ],
    "highlights": [
        {"title": "Two-for-one hold", "detail": "You split two pushes with a single rifle mag and reset cleanly."}
    ],
    "checklist": [
        {"label": "Before every second peek: move one body width, then re-swing."},
        {"label": "Spend one utility charge within five seconds of taking a new angle."},
        {"label": "Pre-aim neck height on every corner for a full session."},
        {"label": "Strafe-stop before shooting instead of shooting mid-strafe."},
    ],
    "focus": "Pre-fight discipline: angle changes, crosshair height, and utility timing.",
    "drill": "15 minutes of corner-slice reps with a forced angle change, then two VOD rounds with utility rules.",
}

CUT_RESULT = {
    "title": "Win the fight before it starts",
    "subtitle": "Roblox Rivals · one clip, one habit",
    "hook": "Your aim is already good enough. These fights are being decided a second before the first shot.",
    "segments": [
        {
            "start": 0.8,
            "end": 4.2,
            "title": "The free pre-aim",
            "callout": "Move one body width",
            "narration": "You re-open the same doorway, so the enemy already has your head. Change the angle before you take the second peek.",
        },
        {
            "start": 5.2,
            "end": 8.8,
            "title": "Chest height",
            "callout": "Neck height on every corner",
            "narration": "Your crosshair sits at chest height while you clear. Put it at neck height on the corner edge and the first frame is yours.",
        },
        {
            "start": 9.8,
            "end": 13.2,
            "title": "Utility in the pocket",
            "callout": "Spend one charge on space",
            "narration": "Two grenades stay banked for most of the round. Throw one within five seconds of taking a new angle and make the enemy move.",
        },
        {
            "start": 14.2,
            "end": 17.6,
            "title": "The next queue",
            "callout": "One rule, three fights",
            "narration": "Take one rule into the next match: shift, pre-aim at neck height, then re-peek. Review the first three fights before changing anything else.",
        },
    ],
    "takeaway": "Win the information fight first; the aim duel is the easy part.",
    "cta": "Run ten minutes of corner-slice reps with a forced angle change, then queue one match with the rule.",
}

COACH_ANSWER = """**Diagnosis:** you are losing the *pre-fight*, not the aim duel.

Your crosshair drifts to chest height while you clear, so the enemy gets the first frame of the fight. Watch the pattern: you clear, you miss the first burst, then you recover with raw tracking. That works until someone holds a tighter angle than you.

**The fix, in order**
1. **Neck height on every corner.** Not head — neck. It covers crouch-peek and standing peek.
2. **One body width between peeks.** Same-pixel repeeks are free information for the enemy.
3. **Strafe-stop, then shoot.** Two frames of stillness beats any tracking correction.

**What it looks like in a round**
- Take the wide angle, hold for three seconds, then shift.
- Throw utility the moment you take space, not when you are already losing it.
- If you miss the first burst, break the angle instead of re-committing.

**NEXT REP** — 10 minutes: corner-slice a doorway, one body-width shift, re-peek with a crouch variation. Log the deaths that still happen; we will read them next session."""


def now_iso():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def _json(self, payload, status=200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode())
        except ValueError:
            return {}

    def _stream(self, events):
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        for event in events:
            self.wfile.write(json.dumps(event).encode() + b"\n")
            self.wfile.flush()
            time.sleep(0.02)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/version":
            self._json({"version": "0.9.9-mock"})
        elif path == "/api/tags":
            self._json(
                {
                    "models": [
                        {
                            "name": model["name"],
                            "model": model["model"],
                            "size": model["size"],
                            "digest": model["digest"],
                            "modified_at": model["modified_at"],
                            "details": model["details"],
                        }
                        for model in MODELS
                    ]
                }
            )
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        body = self._read()
        if path == "/api/show":
            name = body.get("model", "")
            model = next((item for item in MODELS if item["name"] == name), None)
            if not model:
                self._json({"error": "model not found"}, 404)
                return
            self._json(
                {
                    "details": model["details"],
                    "capabilities": model["capabilities"],
                    "model_info": {
                        "general.context_length": model["context"],
                        "general.parameter_count": int(model["size"] / 2),
                    },
                }
            )
        elif path == "/api/pull":
            name = body.get("model", "model")

            def events():
                for pct in (0, 12, 38, 64, 88, 100):
                    yield {"status": "pulling manifest" if pct == 0 else "downloading", "digest": name, "total": 100, "completed": pct}
                    time.sleep(0.06)
                yield {"status": "success"}

            self._stream(events())
        elif path == "/api/chat":
            messages = body.get("messages") or []
            last = messages[-1] if messages else {}
            content = last.get("content", "")
            images = last.get("images") or []
            wants_json = body.get("format") == "json"
            if wants_json and "Write the cut." in content:
                text = json.dumps(CUT_RESULT)
            elif wants_json and "SESSION SYNTHESIS" in content:
                text = json.dumps(REPORT_RESULT)
            elif wants_json and images:
                text = json.dumps(FRAME_RESULT)
            elif wants_json:
                text = json.dumps(REPORT_RESULT)
            else:
                text = COACH_ANSWER
            chunks = [text[index:index + 24] for index in range(0, len(text), 24)]

            def events():
                yield {"model": body.get("model", "mock"), "created_at": now_iso(), "message": {"role": "assistant", "content": ""}, "done": False}
                for index, chunk in enumerate(chunks):
                    if index % 6 == 0:
                        time.sleep(0.01)
                    yield {
                        "model": body.get("model", "mock"),
                        "created_at": now_iso(),
                        "message": {"role": "assistant", "content": chunk},
                        "done": False,
                    }
                yield {
                    "model": body.get("model", "mock"),
                    "created_at": now_iso(),
                    "message": {"role": "assistant", "content": ""},
                    "done": True,
                    "eval_count": 187,
                    "eval_duration": 1_800_000_000,
                    "prompt_eval_count": 120,
                }

            self._stream(events())
        else:
            self._json({"error": "not found"}, 404)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=11434)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    print("mock ollama on http://%s:%d" % (args.host, args.port))
    server.serve_forever()


if __name__ == "__main__":
    main()
