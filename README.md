# Frame Advantage

A local-first AI coaching lab for **Roblox Rivals** and **Minecraft**. Text coaching, VOD breakdowns, frame-by-frame vision analysis, a built-in aim trainer, narrated highlight films, drills, streaks and a scorecard history — all running on your own machine through Ollama.

No pip installs. No npm installs. No CDNs, accounts, API keys or telemetry. Python's standard library serves the app; the browser UI is plain ES modules; Ollama does the model work. Video editing and rendering happen in the browser with Canvas + MediaRecorder, so ffmpeg is not required either.

---

## 1. What you need

| Requirement | Notes |
| --- | --- |
| **Python 3.9+** | Tested on 3.12. No packages, no virtualenv required. |
| **Ollama** | Free, from [ollama.com/download](https://ollama.com/download). Runs the models locally. |
| **A modern browser** | Chrome, Edge, Firefox or Safari. Chrome/Edge handle the widest range of video files and can write films straight to a chosen folder. |
| **A local voice** (optional) | Windows and macOS include one. Linux users can add eSpeak NG or Festival for voiced film exports; without a voice engine the film still renders with music, game audio and captions. |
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
4. Drop a gameplay clip into **Film Room**, trim it, extract frames, and press **Run AI breakdown**. On the report, press **Make a film** for a spoken, edited cut (see §7).
5. Open **Aim Lab** and run a 15-second Flick or Gridshot round; the run is saved with the rest of your training.
6. Open **Progress** to see scores, streaks and the next thing to fix. **Drills** has timed routines that log reps.

### The views

| View | What it is for |
| --- | --- |
| **Command Deck** | Readiness ring, average score, streak, coach's next move, recent sessions, model bay and score trend. |
| **Coach** | Streaming text coaching with five personas, saved sessions, slash commands and quick prompts. |
| **Aim Lab** | Six canvas drills, difficulty and duration presets, daily/circuit runs, crosshair and sensitivity tools, scored runs saved to your progress. |
| **Film Room** | Load a VOD, trim it, extract frames (Spread / Scene change / markers), run a vision breakdown, get a scorecard, mistake/highlight reels, checklist and frame-by-frame notes. **Make a film** turns the report into a narrated, edited cut. |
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
7. **Make a film.** Press **Make a film** on the report. The director writes a short narrated cut, the studio trims the moments you kept, records a voiceover with the local voice engine, and renders a downloadable video. See §7.

### Video formats and limits

- Best support: **MP4 (H.264/AAC)** and **WebM (VP8/VP9)**.
- MOV, M4V and OGV usually work if the browser can decode them. Safari's WebM support varies.
- Maximum file size: **2.5 GB** (the browser holds the file in memory).
- WebM files recorded by MediaRecorder often have no duration in the container. The loader detects this, recovers the real duration by seeking, and rewinds to the start. Director exports add a proper Duration header after recording, so seeking works in normal players. If a source clip still cannot be read, re-export it as MP4.
- Frame images are saved under `data/uploads/frames/` and referenced by the report.

If a clip will not open, the most reliable fix is to export an H.264 MP4 at 1080p or lower. That is optional, not required by the app.

---

## 6. Aim Lab

Aim Lab is a canvas trainer built into the app. It uses the same local server for run history, so a drill is not a throwaway mini-game: it feeds your streak, heatmap, personal bests and progress cards.

| Mode | What it trains |
| --- | --- |
| **Flick** | One target at a time: snap, stop, click. Precision and first-shot speed. |
| **Gridshot** | Several live targets: plan the next click before you finish the current one. |
| **Tracking** | Hold and stay glued to a drifting target. Smooth control. |
| **Micro** | Tiny targets and bullseye scoring. Small-target precision. |
| **Reaction** | Random wait, then click the instant a target appears. |
| **Strafe** | Moving targets. Meet the path instead of chasing it. |

Each run takes **15, 30 or 60 seconds**. Choose a difficulty (Easy, Normal, Hard, Expert), a crosshair colour, and a sensitivity if you want the app to show the cm/360 for your mouse DPI. The arena uses your real cursor position, not a fake mouse layer.

- **Circuits** combine modes into a session. The daily circuit is deterministic for the date, so everyone sees the same workout. Deep links `#/aim/daily` and `#/aim/<circuit-id>` start it directly.
- **Grades** require both accuracy and speed. A slow, accurate round should not earn an S; the thresholds are deliberately strict.
- **Run log** keeps every score, accuracy, average time, streak and the per-target detail. Delete a bad run from the log if you need to.
- Keyboard: `Space` start/pause/resume, `Esc` pause/resume, `R` restart, `M` mute. All controls also work with the mouse.
- Aim runs are included in **Progress**, the activity heatmap, streaks, data export and the **Aim performance** card. Resetting data has a separate **aim** scope as well as **all**.

## 7. Director: narrated films

After a VOD breakdown, **Make a film** opens the Director. It is an AI editor and voiceover studio that runs entirely on your machine.

1. **The local model writes the cut.** The text model receives the report and the frame notes and returns a small JSON plan: a title, a hook, three to five chronological beats with start/end times, on-screen callouts, spoken narration, a takeaway and a next action. The plan is validated against the real clip length, sorted, de-overlapped and clamped. If the model is offline or returns prose, a deterministic cut is assembled from the report notes, so the studio never dead-ends.
2. **The studio cuts the source.** Each beat seeks the source video to its in-point, plays only the planned window, then freezes the last frame if the narration needs more time. If you open a saved breakdown without the source clip loaded, the same film becomes a slow-pan visual essay over the saved frames instead.
3. **The local voice speaks it.** The browser asks the Python server for a WAV per line. The server uses an engine already installed on the operating system, caches each line under `data/tts/`, and returns it to the browser. The voice, music bed, game audio and captions are mixed in the browser.
4. **The canvas records the film.** A 1280x720 or 1920x1080 canvas draws the picture, lower thirds and captions. MediaRecorder records the canvas plus the Web Audio mix in real time. The result is a normal video file with a real duration header, not a screen recording.
5. **You choose where it goes.** Chrome and Edge can write straight to a folder you pick; the folder handle is remembered in IndexedDB. Otherwise the browser saves to its Downloads folder. The picker opens before recording starts, so a long render never loses the save handle.

### Voice engines

| System | Engine | Notes |
| --- | --- | --- |
| Windows | PowerShell + `System.Speech` | Included with Windows. No extra install. |
| macOS | `say` + `afconvert` | Included with macOS. |
| Linux | `espeak-ng`, `espeak` or Festival `text2wave` | Optional. Install one with your package manager if you want voice in exports. |
| None found | Browser `speechSynthesis` | Live previews still speak. Browsers do not expose that voice to MediaRecorder, so exported films keep the music, game audio and captions but not the spoken voice. |

The voice engine is optional by design: the app never downloads or installs one. On Debian/Ubuntu, `sudo apt install espeak-ng` is enough to add voiced exports. The app reports which engine it found in the Release panel.

### Render and storage details

- Rendering is **real time**: a 40-second cut takes about 40 seconds plus seek time. Keep the tab visible while it records; background tabs throttle canvas frames.
- The default is **WebM (VP9/VP8 + Opus)**. MediaRecorder normally writes an unknown duration; Frame Advantage appends a Duration element to Segment Info afterwards, so players show the length and seeking works. Safari falls back to MP4 where WebM recording is unavailable.
- Typical size is roughly 12-25 MB per minute at 720p. The exact size depends on the bitrate and source motion.
- **Music bed**, **game audio** and **voiceover** each have a toggle. Turning narration off leaves music, game audio and burned-in captions. Resolution can be changed before a render.
- Every film comes with a **script download** and a copy button, so you can reuse the narration in a session plan or another edit.
- **Save a copy** and **Download** remain available after the render. The finished film is not uploaded and is not stored in the app database; it lives wherever you saved it. The source video never leaves the browser tab.
- If a render is cancelled, nothing is written. If writing fails after recording, the studio keeps the blob in memory so you can download it or choose another folder.

### Limits

- The Director edits one source clip into one narrated film. It is not a multi-clip NLE and there is no manual timeline; the AI shot list is the edit, and you can rewrite it or change the title before rendering.
- Voice quality depends on the operating-system voice. Windows and macOS provide usable built-in voices; Linux voices vary with the engine.
- The film is rendered by the browser, not ffmpeg. Very long source clips and 1080p renders use more memory and CPU.
- The AI director uses the text model, not the vision model. It works from the report and the saved frame notes; it does not re-read the video.

## 8. Privacy and data

Everything is local by default:

- **Database:** `data/lab.db` (SQLite, Python standard library).
- **Frames:** `data/uploads/frames/*.jpg`.
- **Narration cache:** `data/tts/*.wav` (regenerated on demand; safe to delete).
- **Settings:** `data/settings.json`.
- **Finished films:** wherever you choose in the Director. They are not copied into `data/` unless you pick that folder.
- **No accounts, analytics, telemetry, CDNs or external fonts.**
- The only outbound call is to the Ollama URL you configure. If that URL points to another machine, chat prompts and extracted frames are sent to that machine; the video file itself never leaves your browser.

**Settings → Local data** can export your sessions, reports, drill log and settings as one JSON file (frame JPEGs stay in `data/uploads/frames/`), clear sessions/breakdowns/drills individually, or reset all data. Deleting the `data/` folder is also safe when the app is stopped. The app recreates it on the next start.

Use `--data-dir` to keep a separate lab:

```bash
python3 app.py --data-dir ~/FrameAdvantageData
```

---

## 9. Command-line options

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

## 10. Keyboard workflow

| Keys | Action |
| --- | --- |
| `Ctrl+K` / `⌘K` | Command palette |
| `Alt+1…9` | Jump between views (`2` is Aim Lab) |
| `?` | Shortcut sheet |
| `/` | Focus the coach composer |
| `Enter` | Send a message |
| `Shift+Enter` | New line |
| `Space` | Play/pause footage (Film Room) or the film preview (Director) |
| `F` | Add a frame marker |
| `A` | Run the AI breakdown |
| `I` / `O` | Set trim in/out |
| `Esc` | Close a dialog or the slash menu |

Shortcuts are ignored while you are typing in a field.

---

## 11. Architecture

```text
app.py                     CLI, port fallback, banner, browser launch
run.sh / run.bat           Zero-install launchers
server/
  httpd.py                 HTTP routes, static files, NDJSON streaming, validation
  ollama.py                Discovery, capability probing, chat/pull streaming
  tts.py                   Local OS voice detection and WAV synthesis cache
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
  js/features/             Prompts, knowledge, Ollama state, video lab, analysis, metrics,
                           director plan, canvas presenter, folder-aware storage
  js/ui/                   Cards, charts, trimmer, timer, shortcuts
  js/views/                Deck, aim, coach, film, studio, report, lab, drills, progress,
                           library, settings
  js/data/                 Personas, Rivals knowledge, Minecraft data, drills, aim modes
  css/aim.css              Aim Lab arena and HUD
  css/studio.css           Director studio and film export UI
tools/mock_ollama.py       Test-only Ollama stand-in (not part of the app)
data/                      Created at runtime; ignored by Git
```

- **Backend:** Python 3 standard library only (`http.server`, `sqlite3`, `urllib`, `json`, `threading`).
- **Frontend:** native ES modules, CSS custom properties, Canvas frame capture from `<video>`. No framework, no bundler, no build step.
- **Streaming:** NDJSON over `fetch`, so token streaming works without WebSockets.
- **Fallbacks:** offline Ollama, missing vision model, malformed model JSON, unreadable video duration, cancelled analysis, empty history.

---

## 12. Troubleshooting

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

### There is no voice in the exported film

The Director found no local voice engine. Live preview can still use the browser voice, but browsers do not let the page record speechSynthesis into a file. Check the Release panel. On Linux, install eSpeak NG with your package manager, then restart the app and press Rewrite with AI. Windows and macOS already include a voice. Everything else in the film still renders without one.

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

## 13. Testing without models

`tools/mock_ollama.py` is a test-only stand-in with three fake models. It is not required by the app and is not part of the product.

```bash
# terminal 1 — fake Ollama on the real port
python3 tools/mock_ollama.py --port 11434

# terminal 2 — the app
python3 app.py --no-open --data-dir /tmp/frame-advantage-test
```

The mock speaks enough of the Ollama API (`/api/version`, `/api/tags`, `/api/show`, `/api/chat`, `/api/pull`) to exercise model detection, streaming, vision payloads and the analysis pipeline. It also answers the Director cut prompt, so **Make a film** works without a real model. The real app only ever calls your Ollama URL.

---

## 14. Notes and limitations

- Rivals coaching is built on durable archetypes (pre-fight discipline, angle changes, utility timing, trade discipline), not patch-specific weapon numbers. Patch notes you add in the Meta Lab are injected into every prompt.
- Minecraft advice uses verified Java values for core mechanics and is presented as coaching heuristics. Confirm version-specific numbers in your own install.
- The Director renders a narrated single-clip film. Comparisons remain scorecard-based, not a side-by-side video replay.
- Aim Lab scores are local training data, not a leaderboard. The grade thresholds are tuned to reward accuracy and speed together, not raw score volume.
- Voiced film exports need an OS voice engine. Windows and macOS ship one; Linux may need eSpeak NG or Festival. Without one, the film still renders with music, game audio and captions.
- Analysis quality is bounded by the local vision model. The app never invents a score when it has no frames; it says so.
- Frame Advantage is an independent coaching tool. It is not affiliated with Roblox, Mojang, Microsoft or Ollama.

Built to run offline, keep your clips on your machine, and turn the last game into the next win.
