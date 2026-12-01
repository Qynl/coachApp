# Frame Advantage

A local-first AI coaching lab for **Roblox Rivals** and **Minecraft**. Text coaching, VOD breakdowns, frame-by-frame vision analysis, drills, streaks and a scorecard history — all running on your own machine through Ollama.

No pip installs. No npm installs. No CDNs, accounts, API keys or telemetry. Python's standard library serves the app; the browser UI is plain ES modules; Ollama does the model work.

---

## 1. What you need

| Requirement | Notes |
| --- | --- |
| **Python 3.9+** | Tested on 3.12. No packages, no virtualenv required. |
| **Ollama** | Free, from [ollama.com/download](https://ollama.com/download). Runs the models locally. |
| **A modern browser** | Chrome, Edge, Firefox or Safari. Chrome/Edge handle the widest range of video files. |
| **A text model** | Recommended: `llama3.1:8b` (~4.7 GB) or `qwen2.5:7b` (~4.7 GB). |
| **A vision model** (for VODs) | Recommended: `gemma3:4b` (~3.3 GB, smallest useful) or `llama3.2-vision:11b` (~7.9 GB, strongest). |

Frame Advantage never talks to a cloud model. If Ollama is not running, the app still opens and explains how to start it.

---

## 2. Quick start (5 minutes)

### Step 1 — Install and start Ollama

Install Ollama from [ollama.com/download](https://ollama.com/download), then start it. The desktop app starts the server for you. To run it manually:

```bash
ollama serve
```

It listens on `http://127.0.0.1:11434` by default.

### Step 2 — Pull a text model and a vision model

In a second terminal:

```bash
ollama pull llama3.1:8b
ollama pull gemma3:4b
```

You can also pull models from **Settings → Models → Pull another model** after the app is running.

### Step 3 — Start Frame Advantage

From this folder:

```bash
python3 app.py
```

On Windows:

```bat
run.bat
```

macOS/Linux shortcut:

```bash
./run.sh
```

The app prints its URL and opens `http://127.0.0.1:7777` automatically. If port 7777 is busy it tries the next free port and prints which one it used. Press `Ctrl+C` to stop it.

That is the whole installation. There is nothing to `pip install` and nothing to `npm install`.

---

## 3. First five minutes in the app

1. The **Command Deck** loads and detects your Ollama models. The pill in the top bar turns green when Ollama answers.
2. Pick a game with the **RIV / MC** switch at the bottom of the left rail.
3. Ask the coach something: **Coach →** type a question, press **Enter**. Try `/loadout`, `/matchup`, `/plan`, `/drill`, `/vod`, `/review` or `/warmup`.
4. Drop a gameplay clip into **Film Room**, trim it, extract frames, and press **Run AI breakdown**.
5. Open **Progress** to see scores, streaks and the next thing to fix. **Drills** has timed routines that log reps.

### The views

| View | What it is for |
| --- | --- |
| **Command Deck** | Readiness ring, average score, streak, coach's next move, recent sessions, model bay and score trend. |
| **Coach** | Streaming text coaching with five personas, saved sessions, slash commands and quick prompts. |
| **Film Room** | Load a VOD, trim it, extract frames (Spread / Scene change / markers), run a vision breakdown, get a scorecard, mistake/highlight reels, checklist and frame-by-frame notes. |
| **Meta Lab** | Loadout builder and prompt preview for Rivals, kit/win-condition builder for Minecraft, matchup matrix, training-plan generator, and your own patch notes. |
| **Drills** | Warm-up generator (5/10/15/20 minutes), 13 drills with pass standards, a running timer and a practice log. |
| **Progress** | Skill radar, score trend, dimension deltas, practice heatmap, weakest dimensions and suggested drills. |
| **Library** | Every saved session and breakdown. Search, filter, pin, rename, delete, open, or compare two breakdowns. |
| **Settings** | Ollama URL, model switching and pulling, generation defaults, frame extraction defaults, game accent, data export/reset, diagnostics. |

---

## 4. Connecting Ollama properly

### The default setup

- Ollama URL: `http://127.0.0.1:11434`
- The browser never calls Ollama directly. Every model request goes through the local Python server, so **CORS never matters** and you never need `OLLAMA_ORIGINS`.
- The app probes `/api/tags` and `/api/show` to identify text-only versus vision-capable models and their context lengths. You can override the split at any time with the model picker or **Settings → Models**.

### Ollama on another machine

On the machine running Ollama:

```bash
OLLAMA_HOST=0.0.0.0 ollama serve
```

Then, in **Settings → Ollama connection**, enter the LAN URL, for example `http://192.168.1.40:11434`, and press **Save & test**.

Only do this on a trusted network. Ollama has no authentication in front of it, and anyone who can reach the port can use your models.

### Choosing models

| Model | Kind | Approx. size | Best for |
| --- | --- | --- | --- |
| `llama3.1:8b` | text | ~4.7 GB | Fast, strong all-round coaching. Default first pick. |
| `qwen2.5:7b` | text | ~4.7 GB | Structured plans, tables, matchup breakdowns. |
| `phi4:14b` | text | ~9.1 GB | Deeper reasoning if you have the memory. |
| `gemma3:4b` | vision | ~3.3 GB | Smallest genuinely useful vision model. Good first VOD model. |
| `qwen2.5vl:7b` | vision | ~6.0 GB | Reads HUD text and UI elements well. |
| `llava:7b` | vision | ~4.7 GB | Fast and light, less precise on small HUD details. |
| `llama3.2-vision:11b` | vision | ~7.9 GB | Strongest all-round vision coach. |

Model names change. If a tag is missing, search [ollama.com/library](https://ollama.com/library) for the current name and paste it into the **Pull another model** field.

### Text-only mode

Everything except frame analysis works with a text model. If no vision model is installed, the Film Room explains what to pull and disables the breakdown button; the rest of the app still works.

---

## 5. The Film Room workflow

1. **Open a clip.** Drag it onto the drop zone or use **Open clip**. The file stays in your browser tab; only extracted JPEG frames are sent to the local Python server and saved on disk.
2. **Trim the fight.** Drag the IN/OUT handles, click the waveform, or press `I` and `O` at the playhead. Video playback stays inside the trim window.
3. **Pick a strategy.**
   - **Spread** — even coverage across the trim.
   - **Scene change** — samples luma differences and favours cuts, peeks and rotations.
   - **Markers** — only the moments you marked with `F` / **Add marker**.
4. **Extract frames.** Choose 4–16 frames, JPEG quality and a max edge (640 / 896 / 1152 px). Frame extraction happens in the browser with `<video>` + Canvas — no ffmpeg.
5. **Run AI breakdown.** The active vision model reads each frame with a strict JSON prompt, then a synthesis call produces the scorecard. If a model returns malformed JSON, the app retries with looser parsing and finally builds a local fallback report from the frame data, so the workflow never dead-ends.
6. **Read the report.** Overall score and radar, strengths/weaknesses, mistake and highlight reels, a tickable next-session checklist, and every frame paired with its image and coaching notes. Copy the report, export it, compare it with another breakdown, or send it to the coach as a session.

### Video formats and limits

- Best support: **MP4 (H.264/AAC)** and **WebM (VP8/VP9)**.
- MOV, M4V and OGV usually work if the browser can decode them. Safari's WebM support varies.
- Maximum file size: **2.5 GB** (the browser holds the file in memory).
- WebM files recorded by MediaRecorder often have no duration in the container. The loader detects this, recovers the real duration by seeking, and rewinds to the start. If it still cannot read the file, re-export it as MP4.
- Frame images are saved under `data/uploads/frames/` and referenced by the report.

If a clip will not open, the most reliable fix is to export an H.264 MP4 at 1080p or lower. That is optional, not required by the app.

---

## 6. Privacy and data

Everything is local by default:

- **Database:** `data/lab.db` (SQLite, Python standard library).
- **Frames:** `data/uploads/frames/*.jpg`.
- **Settings:** `data/settings.json`.
- **No accounts, analytics, telemetry, CDNs or external fonts.**
- The only outbound call is to the Ollama URL you configure. If that URL points to another machine, chat prompts and extracted frames are sent to that machine; the video file itself never leaves your browser.

**Settings → Local data** can export your sessions, reports, drill log and settings as one JSON file (frame JPEGs stay in `data/uploads/frames/`), clear sessions/breakdowns/drills individually, or reset all data. Deleting the `data/` folder is also safe when the app is stopped. The app recreates it on the next start.

Use `--data-dir` to keep a separate lab:

```bash
python3 app.py --data-dir ~/FrameAdvantageData
```

---

## 7. Command-line options

```text
python3 app.py [options]

  --port 7777          Port to listen on (default 7777, env FRAMEADV_PORT)
  --host 127.0.0.1     Bind address (default 127.0.0.1, env FRAMEADV_HOST)
  --data-dir ./data    Where the database, frames and settings live (env FRAMEADV_DATA)
  --no-open            Do not open a browser tab
  --debug              Log every API request to the diagnostics panel
```

The server binds to loopback by default. In that mode the API also rejects requests whose `Host` header is not `localhost`, `127.0.0.1` or `::1`, which blocks DNS-rebinding pages from reading or changing your library. If you deliberately bind it to `0.0.0.0` to use it from another device, that guard is off and there is no login — use it only on a trusted network.

---

## 8. Keyboard workflow

| Keys | Action |
| --- | --- |
| `Ctrl+K` / `⌘K` | Command palette |
| `Alt+1…8` | Jump between views |
| `?` | Shortcut sheet |
| `/` | Focus the coach composer |
| `Enter` | Send a message |
| `Shift+Enter` | New line |
| `Space` | Play/pause footage (Film Room) |
| `F` | Add a frame marker |
| `A` | Run the AI breakdown |
| `I` / `O` | Set trim in/out |
| `Esc` | Close a dialog or the slash menu |

Shortcuts are ignored while you are typing in a field.

---

## 9. Architecture

```text
app.py                     CLI, port fallback, banner, browser launch
run.sh / run.bat           Zero-install launchers
server/
  httpd.py                 HTTP routes, static files, NDJSON streaming, validation
  ollama.py                Discovery, capability probing, chat/pull streaming
  db.py                    SQLite schema and CRUD
  settings.py              Defaults and validation
  assets.py                Saves base64 frames as JPEG files
  context.py               Wires the store, Ollama client and settings together
  events.py                Diagnostics log
  util.py                  IDs, time, JSON helpers
web/
  index.html               Shell
  css/                     Design tokens, base, components, views
  js/core/                 DOM helpers, store, API streaming, markdown, modals, palette, router
  js/features/             Prompts, knowledge, Ollama state, video lab, analysis, metrics
  js/ui/                   Cards, charts, trimmer, timer, shortcuts
  js/views/                Deck, coach, film, report, lab, drills, progress, library, settings
  js/data/                 Personas, Rivals knowledge, Minecraft data, drills
tools/mock_ollama.py       Test-only Ollama stand-in (not part of the app)
data/                      Created at runtime; ignored by Git
```

- **Backend:** Python 3 standard library only (`http.server`, `sqlite3`, `urllib`, `json`, `threading`).
- **Frontend:** native ES modules, CSS custom properties, Canvas frame capture from `<video>`. No framework, no bundler, no build step.
- **Streaming:** NDJSON over `fetch`, so token streaming works without WebSockets.
- **Fallbacks:** offline Ollama, missing vision model, malformed model JSON, unreadable video duration, cancelled analysis, empty history.

---

## 10. Troubleshooting

### "Ollama is not answering"

1. Start Ollama (`ollama serve`, or open the desktop app).
2. Check `http://127.0.0.1:11434` in a browser — it should answer.
3. Confirm the URL in **Settings → Ollama connection**. Press **Save & test**.
4. Remote machine? Make sure it runs with `OLLAMA_HOST=0.0.0.0` and that the firewall allows port 11434.

### "Ollama is running but has no models"

```bash
ollama pull llama3.1:8b
ollama pull gemma3:4b
```

Then press **Refresh models** in Settings. Frame Advantage only lists what Ollama reports; it does not download anything behind your back.

### A vision model is missing in the Film Room

The Film Room needs a vision-capable model. Pull one (for example `gemma3:4b`), refresh models, then choose it in the **Vision model** selector. Text coaching still works without it.

### "The model does not support images"

The active model is text-only. Film analysis uses the separate vision model setting. Pick a vision model in the Film Room or Settings.

### The model is slow or runs out of memory

- Start with `gemma3:4b` for vision and `llama3.1:8b` for text.
- Reduce **Settings → Generation → Context** to 2048 or 4096.
- Set **Keep model loaded** to unload when idle if you need the RAM back.
- Lower the frame count (4–6), max edge (640) and quality for faster analysis.
- The first request after loading a model is always slower.

### The clip will not load

- Try a different browser (Chrome/Edge decode the most formats).
- Re-export as MP4 H.264. Streamed or DRM-protected files, audio-only files and broken containers cannot be read by the browser.
- Check the 2.5 GB limit.
- If the toast says the duration is unreadable, the app already tried the recovery seek; a local re-export is the reliable fix.

### A breakdown produced weak or generic notes

Vision models read pixels, not the game engine. Small HUD text gets lost. Use a sharper clip, higher max edge, a stronger vision model, and keep the frames focused on fights rather than menus. The fallback report is deliberately conservative when the model returns unusable JSON.

### Port already in use

The app automatically tries nearby ports and prints the one it chose. Or pass one explicitly:

```bash
python3 app.py --port 8080
```

### How do I start over?

**Settings → Local data → Reset all data**, or stop the app and delete the `data/` folder. Frames and the database are recreated on the next launch.

---

## 11. Testing without models

`tools/mock_ollama.py` is a test-only stand-in with three fake models. It is not required by the app and is not part of the product.

```bash
# terminal 1 — fake Ollama on the real port
python3 tools/mock_ollama.py --port 11434

# terminal 2 — the app
python3 app.py --no-open --data-dir /tmp/frame-advantage-test
```

The mock speaks enough of the Ollama API (`/api/version`, `/api/tags`, `/api/show`, `/api/chat`, `/api/pull`) to exercise model detection, streaming, vision payloads and the analysis pipeline. The real app only ever calls your Ollama URL.

---

## 12. Notes and limitations

- Rivals coaching is built on durable archetypes (pre-fight discipline, angle changes, utility timing, trade discipline), not patch-specific weapon numbers. Patch notes you add in the Meta Lab are injected into every prompt.
- Minecraft advice uses verified Java values for core mechanics and is presented as coaching heuristics. Confirm version-specific numbers in your own install.
- The app compares **scorecards**, frames and notes. It does not render a side-by-side video replay.
- Analysis quality is bounded by the local vision model. The app never invents a score when it has no frames; it says so.
- Frame Advantage is an independent coaching tool. It is not affiliated with Roblox, Mojang, Microsoft or Ollama.

Built to run offline, keep your clips on your machine, and turn the last game into the next win.
