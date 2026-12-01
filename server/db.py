"""SQLite storage for sessions, analyses, drill logs and small key/value data."""

from __future__ import annotations

import json
import os
import sqlite3
import threading

from .util import new_id, safe_json_value, utc_now

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  game TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'coach',
  persona TEXT,
  model TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  model TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, id);
CREATE TABLE IF NOT EXISTS analyses (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  game TEXT NOT NULL,
  model TEXT,
  persona TEXT,
  source TEXT,
  duration REAL NOT NULL DEFAULT 0,
  frame_count INTEGER NOT NULL DEFAULT 0,
  score TEXT NOT NULL DEFAULT '{}',
  report TEXT NOT NULL DEFAULT '{}',
  frames TEXT NOT NULL DEFAULT '[]',
  checklist TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analyses_game ON analyses(game, created_at);
CREATE TABLE IF NOT EXISTS drill_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drill_id TEXT NOT NULL,
  game TEXT NOT NULL,
  title TEXT,
  reps INTEGER NOT NULL DEFAULT 1,
  minutes REAL NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS aim_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game TEXT NOT NULL,
  mode TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  accuracy REAL NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  misses INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  avg_time REAL NOT NULL DEFAULT 0,
  avg_reaction REAL NOT NULL DEFAULT 0,
  duration REAL NOT NULL DEFAULT 0,
  difficulty TEXT NOT NULL DEFAULT 'normal',
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aim_mode ON aim_runs(mode, score);
CREATE INDEX IF NOT EXISTS idx_aim_created ON aim_runs(created_at);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
"""

AIM_MODES = ("flick", "gridshot", "tracking", "precision", "reaction", "strafe")
AIM_DIFFICULTIES = ("easy", "normal", "hard", "expert")


class Store:
    def __init__(self, path: str):
        self.path = path
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self._lock = threading.RLock()
        self._init()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=20)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        return conn

    def _init(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(SCHEMA)

    # -- sessions ------------------------------------------------------
    def create_session(self, game: str, title: str, persona: str = "", model: str = "", mode: str = "coach") -> dict:
        session_id = new_id("s_")
        now = utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO sessions (id, title, game, mode, persona, model, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (session_id, (title or "New session")[:160], game, mode, persona, model, now, now),
            )
        return self.get_session(session_id)["session"]

    def list_sessions(self, game: str = "", query: str = "", limit: int = 60) -> list:
        sql = (
            "SELECT s.id, s.title, s.game, s.mode, s.persona, s.model, s.pinned, "
            "s.created_at, s.updated_at, "
            "(SELECT COUNT(*) FROM messages m WHERE m.session_id = s.id) AS message_count, "
            "(SELECT m.content FROM messages m WHERE m.session_id = s.id AND m.role = 'user' "
            " ORDER BY m.id LIMIT 1) AS preview "
            "FROM sessions s WHERE 1=1"
        )
        args = []
        if game:
            sql += " AND s.game = ?"
            args.append(game)
        if query:
            sql += (
                " AND (s.title LIKE ? OR EXISTS (SELECT 1 FROM messages m2 WHERE m2.session_id = s.id"
                " AND m2.content LIKE ?))"
            )
            like = "%" + query.strip() + "%"
            args.extend([like, like])
        sql += " ORDER BY s.pinned DESC, s.updated_at DESC LIMIT ?"
        args.append(max(1, min(200, int(limit))))
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, args).fetchall()
        return [self._session_summary(row) for row in rows]

    def get_session(self, session_id: str) -> dict:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            if not row:
                return None
            messages = conn.execute(
                "SELECT id, role, content, model, meta, created_at FROM messages"
                " WHERE session_id = ? ORDER BY id ASC",
                (session_id,),
            ).fetchall()
        session = self._session_summary(row)
        session["meta"] = safe_json_value(row["meta"], {})
        session["messages"] = [
            {
                "id": message["id"],
                "role": message["role"],
                "content": message["content"],
                "model": message["model"] or "",
                "meta": safe_json_value(message["meta"], {}),
                "createdAt": message["created_at"],
            }
            for message in messages
        ]
        return {"session": session, "messages": session["messages"]}

    def update_session(self, session_id: str, patch: dict) -> dict:
        fields = []
        args = []
        if "title" in patch:
            fields.append("title = ?")
            args.append(str(patch.get("title") or "Untitled")[:160])
        if "pinned" in patch:
            fields.append("pinned = ?")
            args.append(1 if patch.get("pinned") else 0)
        if "persona" in patch:
            fields.append("persona = ?")
            args.append(str(patch.get("persona") or "")[:40])
        if "game" in patch:
            fields.append("game = ?")
            args.append(str(patch.get("game") or "rivals")[:40])
        if fields:
            fields.append("updated_at = ?")
            args.append(utc_now())
            args.append(session_id)
            with self._lock, self._connect() as conn:
                conn.execute("UPDATE sessions SET %s WHERE id = ?" % ", ".join(fields), args)
        return self.get_session(session_id)

    def delete_session(self, session_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cursor = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            return cursor.rowcount > 0

    def delete_message(self, session_id: str, message_id: int) -> bool:
        with self._lock, self._connect() as conn:
            cursor = conn.execute(
                "DELETE FROM messages WHERE id = ? AND session_id = ?", (int(message_id), session_id)
            )
            if cursor.rowcount:
                conn.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (utc_now(), session_id))
            return cursor.rowcount > 0

    def add_message(self, session_id: str, role: str, content: str, model: str = "", meta: dict = None) -> dict:
        now = utc_now()
        with self._lock, self._connect() as conn:
            cursor = conn.execute(
                "INSERT INTO messages (session_id, role, content, model, meta, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?)",
                (session_id, role, content, model or "", json.dumps(meta or {}), now),
            )
            conn.execute("UPDATE sessions SET updated_at = ? WHERE id = ?", (now, session_id))
        return {
            "id": cursor.lastrowid,
            "role": role,
            "content": content,
            "model": model or "",
            "meta": meta or {},
            "createdAt": now,
        }

    @staticmethod
    def _session_summary(row) -> dict:
        keys = row.keys()
        preview = ""
        message_count = 0
        if "preview" in keys:
            preview = (row["preview"] or "").replace("\n", " ")[:180]
        if "message_count" in keys:
            message_count = int(row["message_count"] or 0)
        return {
            "id": row["id"],
            "title": row["title"],
            "game": row["game"],
            "mode": row["mode"],
            "persona": row["persona"] or "",
            "model": row["model"] or "",
            "pinned": int(row["pinned"] or 0) == 1,
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "messageCount": message_count,
            "preview": preview,
        }

    # -- analyses ------------------------------------------------------
    def create_analysis(self, data: dict) -> dict:
        analysis_id = new_id("a_")
        payload = (
            analysis_id,
            str(data.get("title") or "Untitled breakdown")[:180],
            str(data.get("game") or "rivals"),
            str(data.get("model") or ""),
            str(data.get("persona") or ""),
            str(data.get("source") or ""),
            float(data.get("duration") or 0),
            int(data.get("frameCount") or 0),
            json.dumps(data.get("score") or {}),
            json.dumps(data.get("report") or {}),
            json.dumps(data.get("frames") or []),
            json.dumps(data.get("checklist") or []),
            utc_now(),
        )
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO analyses (id, title, game, model, persona, source, duration, frame_count,"
                " score, report, frames, checklist, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                payload,
            )
        return self.get_analysis(analysis_id)

    def list_analyses(self, game: str = "", limit: int = 40) -> list:
        sql = (
            "SELECT id, title, game, model, persona, source, duration, frame_count, score,"
            " checklist, created_at FROM analyses"
        )
        args = []
        if game:
            sql += " WHERE game = ?"
            args.append(game)
        sql += " ORDER BY created_at DESC LIMIT ?"
        args.append(max(1, min(200, int(limit))))
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, args).fetchall()
        results = []
        for row in rows:
            score = safe_json_value(row["score"], {})
            checklist = safe_json_value(row["checklist"], [])
            results.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "game": row["game"],
                    "model": row["model"] or "",
                    "persona": row["persona"] or "",
                    "source": row["source"] or "",
                    "duration": float(row["duration"] or 0),
                    "frameCount": int(row["frame_count"] or 0),
                    "score": score,
                    "overall": score.get("overall"),
                    "checklistDone": sum(1 for item in checklist if item.get("done")),
                    "checklistTotal": len(checklist),
                    "createdAt": row["created_at"],
                }
            )
        return results

    def get_analysis(self, analysis_id: str) -> dict:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM analyses WHERE id = ?", (analysis_id,)).fetchone()
        if not row:
            return None
        score = safe_json_value(row["score"], {})
        frames = safe_json_value(row["frames"], [])
        return {
            "id": row["id"],
            "title": row["title"],
            "game": row["game"],
            "model": row["model"] or "",
            "persona": row["persona"] or "",
            "source": row["source"] or "",
            "duration": float(row["duration"] or 0),
            "frameCount": int(row["frame_count"] or len(frames)),
            "score": score,
            "overall": score.get("overall"),
            "report": safe_json_value(row["report"], {}),
            "frames": frames,
            "checklist": safe_json_value(row["checklist"], []),
            "createdAt": row["created_at"],
        }

    def update_analysis(self, analysis_id: str, patch: dict) -> dict:
        fields = []
        args = []
        if "checklist" in patch and isinstance(patch["checklist"], list):
            fields.append("checklist = ?")
            args.append(json.dumps(patch["checklist"][:24]))
        if "title" in patch:
            fields.append("title = ?")
            args.append(str(patch.get("title") or "Untitled")[:180])
        if fields:
            args.append(analysis_id)
            with self._lock, self._connect() as conn:
                conn.execute("UPDATE analyses SET %s WHERE id = ?" % ", ".join(fields), args)
        return self.get_analysis(analysis_id)

    def delete_analysis(self, analysis_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cursor = conn.execute("DELETE FROM analyses WHERE id = ?", (analysis_id,))
            return cursor.rowcount > 0

    def all_frame_urls(self, exclude_analysis_id: str = "") -> set:
        """Every frame URL still referenced by a saved analysis."""
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT frames FROM analyses WHERE id != ?", (exclude_analysis_id or "",)
            ).fetchall()
        urls = set()
        for row in rows:
            for frame in safe_json_value(row["frames"], []):
                if isinstance(frame, dict) and isinstance(frame.get("url"), str):
                    urls.add(frame["url"])
        return urls

    # -- drills --------------------------------------------------------
    def log_drill(self, drill_id: str, game: str, title: str = "", reps: int = 1, minutes: float = 0, note: str = "") -> dict:
        now = utc_now()
        with self._lock, self._connect() as conn:
            cursor = conn.execute(
                "INSERT INTO drill_log (drill_id, game, title, reps, minutes, note, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)",
                (drill_id, game, title[:140], max(1, int(reps)), float(minutes), note[:400], now),
            )
        return {
            "id": cursor.lastrowid,
            "drillId": drill_id,
            "game": game,
            "title": title,
            "reps": int(reps),
            "minutes": float(minutes),
            "note": note,
            "createdAt": now,
        }

    def list_drills(self, limit: int = 300) -> list:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM drill_log ORDER BY created_at DESC, id DESC LIMIT ?",
                (max(1, min(500, int(limit))),),
            ).fetchall()
        return [
            {
                "id": row["id"],
                "drillId": row["drill_id"],
                "game": row["game"],
                "title": row["title"] or "",
                "reps": int(row["reps"] or 1),
                "minutes": float(row["minutes"] or 0),
                "note": row["note"] or "",
                "createdAt": row["created_at"],
            }
            for row in rows
        ]

    def delete_drill(self, entry_id: int) -> bool:
        with self._lock, self._connect() as conn:
            cursor = conn.execute("DELETE FROM drill_log WHERE id = ?", (int(entry_id),))
            return cursor.rowcount > 0

    # -- aim trainer ---------------------------------------------------
    def log_aim_run(self, data: dict) -> dict:
        now = utc_now()
        with self._lock, self._connect() as conn:
            cursor = conn.execute(
                "INSERT INTO aim_runs (game, mode, score, accuracy, hits, misses, best_streak,"
                " avg_time, avg_reaction, duration, difficulty, detail, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    str(data.get("game") or "rivals"),
                    str(data.get("mode") or "flick"),
                    int(data.get("score") or 0),
                    float(data.get("accuracy") or 0),
                    int(data.get("hits") or 0),
                    int(data.get("misses") or 0),
                    int(data.get("bestStreak") or 0),
                    float(data.get("avgTime") or 0),
                    float(data.get("avgReaction") or 0),
                    float(data.get("duration") or 0),
                    str(data.get("difficulty") or "normal"),
                    json.dumps(data.get("detail") if isinstance(data.get("detail"), dict) else {}),
                    now,
                ),
            )
            run_id = cursor.lastrowid
            row = conn.execute("SELECT * FROM aim_runs WHERE id = ?", (run_id,)).fetchone()
        return self._aim_row(row)

    @staticmethod
    def _aim_row(row) -> dict:
        return {
            "id": int(row["id"]),
            "game": row["game"],
            "mode": row["mode"],
            "score": int(row["score"] or 0),
            "accuracy": float(row["accuracy"] or 0),
            "hits": int(row["hits"] or 0),
            "misses": int(row["misses"] or 0),
            "bestStreak": int(row["best_streak"] or 0),
            "avgTime": float(row["avg_time"] or 0),
            "avgReaction": float(row["avg_reaction"] or 0),
            "duration": float(row["duration"] or 0),
            "difficulty": row["difficulty"] or "normal",
            "detail": safe_json_value(row["detail"], {}),
            "createdAt": row["created_at"],
        }

    def list_aim_runs(self, game: str = "", mode: str = "", limit: int = 80) -> list:
        sql = "SELECT * FROM aim_runs"
        clauses = []
        args = []
        if game:
            clauses.append("game = ?")
            args.append(game)
        if mode:
            clauses.append("mode = ?")
            args.append(mode)
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY created_at DESC, id DESC LIMIT ?"
        args.append(max(1, min(500, int(limit))))
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, args).fetchall()
        return [self._aim_row(row) for row in rows]

    def delete_aim_run(self, run_id: int) -> bool:
        with self._lock, self._connect() as conn:
            cursor = conn.execute("DELETE FROM aim_runs WHERE id = ?", (int(run_id),))
            return cursor.rowcount > 0

    def aim_summary(self, game: str = "") -> dict:
        sql = "SELECT * FROM aim_runs"
        args = []
        if game:
            sql += " WHERE game = ?"
            args.append(game)
        sql += " ORDER BY created_at DESC, id DESC LIMIT 500"
        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, args).fetchall()
        runs = [self._aim_row(row) for row in rows]
        bests = {}
        for run in runs:
            key = run["mode"]
            current = bests.get(key)
            if not current or run["score"] > current["score"]:
                bests[key] = {
                    "mode": key,
                    "score": run["score"],
                    "accuracy": run["accuracy"],
                    "bestStreak": run["bestStreak"],
                    "avgReaction": run["avgReaction"],
                    "createdAt": run["createdAt"],
                }
        total_seconds = sum(run["duration"] for run in runs)
        recent = runs[:10]
        avg_recent = round(sum(run["score"] for run in recent) / len(recent), 1) if recent else 0
        return {
            "runs": len(runs),
            "seconds": round(total_seconds, 1),
            "minutes": round(total_seconds / 60.0, 1),
            "lastAt": runs[0]["createdAt"] if runs else "",
            "bests": bests,
            "avgRecent": avg_recent,
        }

    # -- key/value -----------------------------------------------------
    def get_kv(self, key: str, default=None):
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM kv WHERE key = ?", (key,)).fetchone()
        if not row:
            return default
        return safe_json_value(row["value"], default)

    def set_kv(self, key: str, value) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)"
                " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                (key, json.dumps(value), utc_now()),
            )

    # -- aggregates ----------------------------------------------------
    def stats(self) -> dict:
        with self._lock, self._connect() as conn:
            sessions = conn.execute("SELECT COUNT(*) AS n FROM sessions").fetchone()["n"]
            messages = conn.execute("SELECT COUNT(*) AS n FROM messages").fetchone()["n"]
            analyses = conn.execute("SELECT COUNT(*) AS n FROM analyses").fetchone()["n"]
            drills = conn.execute("SELECT COUNT(*) AS n FROM drill_log").fetchone()["n"]
            aim_runs = conn.execute("SELECT COUNT(*) AS n FROM aim_runs").fetchone()["n"]
            aim_seconds = conn.execute("SELECT COALESCE(SUM(duration), 0) AS n FROM aim_runs").fetchone()["n"]
            duration = conn.execute("SELECT COALESCE(SUM(duration), 0) AS n FROM analyses").fetchone()["n"]
            minutes = conn.execute("SELECT COALESCE(SUM(minutes), 0) AS n FROM drill_log").fetchone()["n"]
        return {
            "sessions": int(sessions),
            "messages": int(messages),
            "analyses": int(analyses),
            "drills": int(drills),
            "aimRuns": int(aim_runs),
            "aimSeconds": float(aim_seconds),
            "analyzedSeconds": float(duration),
            "drillMinutes": float(minutes),
        }

    def progress_payload(self) -> dict:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, title, game, score, frame_count, duration, created_at FROM analyses ORDER BY created_at ASC"
            ).fetchall()
        analyses = []
        for row in rows:
            score = safe_json_value(row["score"], {})
            analyses.append(
                {
                    "id": row["id"],
                    "title": row["title"],
                    "game": row["game"],
                    "createdAt": row["created_at"],
                    "frameCount": int(row["frame_count"] or 0),
                    "duration": float(row["duration"] or 0),
                    "score": score,
                    "overall": score.get("overall"),
                }
            )
        return {
            "analyses": analyses,
            "drills": self.list_drills(200),
            "aimRuns": self.list_aim_runs(limit=120),
            "aim": self.aim_summary(),
            "stats": self.stats(),
        }

    def export_payload(self) -> dict:
        with self._lock, self._connect() as conn:
            sessions = conn.execute("SELECT * FROM sessions ORDER BY created_at ASC").fetchall()
            messages = conn.execute("SELECT * FROM messages ORDER BY id ASC").fetchall()
            analyses = conn.execute("SELECT * FROM analyses ORDER BY created_at ASC").fetchall()
            drills = conn.execute("SELECT * FROM drill_log ORDER BY id ASC").fetchall()
            aim_runs = conn.execute("SELECT * FROM aim_runs ORDER BY id ASC").fetchall()
            kv = conn.execute("SELECT * FROM kv").fetchall()
        return {
            "sessions": [dict(row) for row in sessions],
            "messages": [dict(row) for row in messages],
            "analyses": [
                dict(row, score=safe_json_value(row["score"], {}), report=safe_json_value(row["report"], {}),
                     frames=safe_json_value(row["frames"], []), checklist=safe_json_value(row["checklist"], {}))
                for row in analyses
            ],
            "drills": [dict(row) for row in drills],
            "aimRuns": [dict(row, detail=safe_json_value(row["detail"], {})) for row in aim_runs],
            "kv": {row["key"]: safe_json_value(row["value"], None) for row in kv},
        }

    def reset(self, scope: str = "all") -> None:
        tables = {
            "all": ["messages", "sessions", "analyses", "drill_log", "aim_runs"],
            "sessions": ["messages", "sessions"],
            "analyses": ["analyses"],
            "drills": ["drill_log"],
            "aim": ["aim_runs"],
        }.get(scope)
        if not tables:
            raise ValueError("Unknown reset scope")
        with self._lock, self._connect() as conn:
            for table in tables:
                conn.execute("DELETE FROM %s" % table)
