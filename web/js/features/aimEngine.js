/**
 * Frame Advantage — canvas aim trainer.
 *
 * Six drills, one renderer, zero dependencies. Everything runs on the local
 * machine: pointer input in, honest numbers out. The engine owns its own
 * requestAnimationFrame loop and cleans up after itself via destroy().
 */

const DIFFICULTY = {
  easy: { radius: 1.32, speed: 0.7, count: 3 },
  normal: { radius: 1, speed: 1, count: 4 },
  hard: { radius: 0.76, speed: 1.35, count: 5 },
  expert: { radius: 0.58, speed: 1.8, count: 6 },
};

const RING_MODES = new Set(["flick", "gridshot", "precision", "strafe"]);

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function rgba(hex, alpha) {
  const value = String(hex || "").replace("#", "");
  if (value.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function average(list) {
  if (!list.length) return 0;
  return list.reduce((sum, value) => sum + value, 0) / list.length;
}

class SoundKit {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.ctx = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  ensure() {
    if (!this.enabled) return;
    try {
      if (!this.ctx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        this.ctx = new AudioContextClass();
      }
      if (this.ctx.state === "suspended") this.ctx.resume();
    } catch (error) {
      this.ctx = null;
    }
  }

  tone({ freq, duration, type = "sine", gain = 0.04, slide = 0, delay = 0 }) {
    if (!this.enabled || !this.ctx) return;
    try {
      const start = this.ctx.currentTime + delay;
      const oscillator = this.ctx.createOscillator();
      const volume = this.ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(freq, start);
      if (slide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), start + duration);
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(gain, start + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(volume);
      volume.connect(this.ctx.destination);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    } catch (error) {
      /* audio is a nicety, never a failure */
    }
  }

  hit(streak = 1) {
    this.tone({ freq: 640 + Math.min(320, streak * 16), duration: 0.055, type: "triangle", gain: 0.045 });
  }

  bullseye() {
    this.tone({ freq: 920, duration: 0.09, type: "triangle", gain: 0.05 });
    this.tone({ freq: 1240, duration: 0.07, type: "sine", gain: 0.028, delay: 0.045 });
  }

  miss() {
    this.tone({ freq: 150, duration: 0.08, type: "sawtooth", gain: 0.026, slide: -60 });
  }

  start() {
    this.tone({ freq: 420, duration: 0.1, type: "sine", gain: 0.035 });
    this.tone({ freq: 630, duration: 0.1, type: "sine", gain: 0.03, delay: 0.1 });
  }

  finish() {
    [523, 659, 784].forEach((freq, index) => {
      this.tone({ freq, duration: 0.16, type: "triangle", gain: 0.04, delay: index * 0.09 });
    });
  }
}

export class AimTrainer {
  constructor(canvas, config = {}, handlers = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.handlers = handlers;
    this.cfg = {
      game: "rivals",
      mode: "flick",
      duration: 30,
      difficulty: "normal",
      crosshair: { color: "#8bf6ff", size: 6, style: "cross", dot: true },
      ...config,
      crosshair: { ...{ color: "#8bf6ff", size: 6, style: "cross", dot: true }, ...(config.crosshair || {}) },
    };
    this.sound = new SoundKit(this.cfg.sound !== false);

    this.state = "idle";
    this.width = 640;
    this.height = 420;
    this.dpr = 1;
    this.pointer = { x: 0, y: 0, inside: false, down: false };
    this.targets = [];
    this.effects = [];
    this.raf = 0;
    this.lastTs = 0;
    this.runStart = 0;
    this.countdownEnd = 0;
    this.countdownStart = 0;
    this.elapsed = 0;
    this.pauseAt = 0;
    this.lastTick = 0;
    this.phase = "waiting";
    this.nextAt = 0;
    this.hits = [];
    this.resetStats();

    this.loadTheme();

    this.onPointerMove = (event) => this.handlePointerMove(event);
    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerUp = (event) => this.handlePointerUp(event);
    this.onPointerLeave = () => {
      this.pointer.inside = false;
      this.pointer.down = false;
      this.draw(performance.now(), 0);
    };
    this.onContextMenu = (event) => event.preventDefault();
    this.onVisibility = () => {
      if (document.hidden && this.state === "running") this.pause();
    };

    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("contextmenu", this.onContextMenu);
    document.addEventListener("visibilitychange", this.onVisibility);

    this.resizeObserver = null;
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
        this.draw(performance.now(), 0);
      });
      this.resizeObserver.observe(canvas.parentElement || canvas);
    }

    this.resize();
    this.draw(performance.now(), 0);
  }

  // -- lifecycle -----------------------------------------------------
  resetStats() {
    this.stats = {
      shots: 0,
      hits: 0,
      misses: 0,
      streak: 0,
      bestStreak: 0,
      reactions: [],
      ttks: [],
      radial: [],
      onTargetMs: 0,
      holdMs: 0,
      holds: 0,
      earlyClicks: 0,
    };
    this.hits = [];
  }

  loadTheme() {
    try {
      const styles = getComputedStyle(document.documentElement);
      this.accent = styles.getPropertyValue("--accent").trim() || "#ff3d63";
      this.accent2 = styles.getPropertyValue("--accent-2").trim() || "#ff8a3d";
    } catch (error) {
      this.accent = "#ff3d63";
      this.accent2 = "#ff8a3d";
    }
  }

  refreshTheme() {
    this.loadTheme();
    this.draw(performance.now(), 0);
  }

  configure(patch = {}) {
    if (patch.crosshair) {
      this.cfg.crosshair = { ...this.cfg.crosshair, ...patch.crosshair };
    }
    if (patch.sound !== undefined) {
      this.cfg.sound = Boolean(patch.sound);
      this.sound.setEnabled(this.cfg.sound);
    }
    for (const key of ["mode", "duration", "difficulty", "game"]) {
      if (patch[key] !== undefined) this.cfg[key] = patch[key];
    }
    this.draw(performance.now(), 0);
  }

  start({ mode, duration, difficulty, game } = {}) {
    if (mode) this.cfg.mode = mode;
    if (duration) this.cfg.duration = Number(duration);
    if (difficulty) this.cfg.difficulty = difficulty;
    if (game) this.cfg.game = game;
    this.sound.ensure();
    this.resetStats();
    this.effects = [];
    this.targets = [];
    this.pointer.down = false;
    this.loadTheme();
    this.resize();
    this.state = "countdown";
    this.countdownStart = performance.now();
    this.countdownEnd = this.countdownStart + 2600;
    this.elapsed = 0;
    this.phase = "waiting";
    this.emitState();
    this.ensureLoop();
  }

  ensureLoop() {
    if (this.raf) return;
    this.lastTs = 0;
    this.lastTick = 0;
    this.raf = requestAnimationFrame((ts) => this.loop(ts));
  }

  loop(ts) {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame((next) => this.loop(next));
    const dt = Math.min(50, ts - (this.lastTs || ts));
    this.lastTs = ts;

    if (this.state === "countdown") {
      if (ts >= this.countdownEnd) this.beginRun(ts);
    } else if (this.state === "running") {
      this.update(ts, dt);
    }
    this.draw(ts, dt);
    if (ts - this.lastTick > 100) {
      this.lastTick = ts;
      this.emitTick(true);
    }
    if (this.state === "finished" || this.state === "idle") {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  beginRun(ts) {
    this.state = "running";
    this.runStart = ts;
    this.lastTs = ts;
    this.phase = "waiting";
    this.setupTargets(ts);
    this.sound.start();
    this.emitState();
  }

  pause() {
    if (this.state !== "running") return;
    this.state = "paused";
    this.pauseAt = performance.now();
    this.pointer.down = false;
    this.emitState();
    this.emitTick();
    this.draw(performance.now(), 0);
  }

  resume() {
    if (this.state !== "paused") return;
    const now = performance.now();
    const delta = now - this.pauseAt;
    this.runStart += delta;
    this.nextAt += delta;
    for (const target of this.targets) target.spawnAt += delta;
    this.state = "running";
    this.lastTs = now;
    this.emitState();
    this.ensureLoop();
  }

  restart() {
    this.start();
  }

  abort() {
    this.state = "idle";
    this.targets = [];
    this.effects = [];
    this.pointer.down = false;
    this.elapsed = 0;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.emitState();
    this.emitTick();
    this.draw(performance.now(), 0);
  }

  destroy() {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (this.resizeObserver) this.resizeObserver.disconnect();
  }

  // -- geometry ------------------------------------------------------
  resize() {
    const rect = (this.canvas.parentElement || this.canvas).getBoundingClientRect();
    const width = Math.max(220, Math.round(rect.width || this.canvas.clientWidth || 640));
    const height = Math.max(220, Math.round(rect.height || this.canvas.clientHeight || 420));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  targetRadius() {
    const difficulty = DIFFICULTY[this.cfg.difficulty] || DIFFICULTY.normal;
    const mode = this.cfg.mode;
    const modeScale = mode === "precision" ? 0.66 : mode === "tracking" ? 1.45 : mode === "reaction" ? 1.2 : 1;
    const viewScale = clamp(Math.min(this.width, this.height) / 560, 0.66, 1.5);
    return clamp(26 * difficulty.radius * modeScale * viewScale, 9, 58);
  }

  bounds(padding = 0) {
    const inset = 26 + padding;
    return {
      left: inset,
      right: this.width - inset,
      top: inset + 28,
      bottom: this.height - inset - 18,
    };
  }

  randomPoint(radius, awayFrom = null) {
    const bounds = this.bounds(radius);
    for (let attempt = 0; attempt < 28; attempt += 1) {
      const x = bounds.left + Math.random() * Math.max(1, bounds.right - bounds.left);
      const y = bounds.top + Math.random() * Math.max(1, bounds.bottom - bounds.top);
      if (awayFrom) {
        const dx = x - awayFrom.x;
        const dy = y - awayFrom.y;
        if (Math.hypot(dx, dy) < radius * 2.8 + 70) continue;
      }
      let overlaps = false;
      for (const target of this.targets) {
        if (Math.hypot(x - target.x, y - target.y) < (radius + target.r) * 1.15) {
          overlaps = true;
          break;
        }
      }
      if (overlaps) continue;
      return { x, y };
    }
    return {
      x: bounds.left + Math.random() * Math.max(1, bounds.right - bounds.left),
      y: bounds.top + Math.random() * Math.max(1, bounds.bottom - bounds.top),
    };
  }

  makeTarget(origin = null) {
    const radius = this.targetRadius();
    const point = this.randomPoint(radius, origin);
    const target = {
      id: Math.random().toString(36).slice(2),
      x: point.x,
      y: point.y,
      r: radius,
      spawnAt: performance.now(),
      vx: 0,
      vy: 0,
      phaseX: Math.random() * Math.PI * 2,
      phaseY: Math.random() * Math.PI * 2,
      ampX: 0,
      ampY: 0,
      originX: point.x,
      originY: point.y,
      born: performance.now(),
    };
    if (this.cfg.mode === "strafe") {
      const speed = 120 * (DIFFICULTY[this.cfg.difficulty] || DIFFICULTY.normal).speed;
      const angle = Math.random() * Math.PI * 2;
      const pace = speed * (0.75 + Math.random() * 0.5);
      target.vx = Math.cos(angle) * pace;
      target.vy = Math.sin(angle) * pace * 0.45;
    }
    if (this.cfg.mode === "tracking") {
      const main = 0.18 + Math.random() * 0.3;
      target.ampX = this.width * main;
      target.ampY = this.height * (0.12 + Math.random() * 0.2);
      target.speed = 0.7 + Math.random() * 0.7;
      target.x = this.width / 2;
      target.y = this.height / 2;
      target.originX = target.x;
      target.originY = target.y;
    }
    return target;
  }

  setupTargets(now) {
    this.targets = [];
    const mode = this.cfg.mode;
    if (mode === "reaction") {
      this.phase = "waiting";
      this.nextAt = now + 700 + Math.random() * 1200;
      return;
    }
    if (mode === "tracking") {
      this.targets = [this.makeTarget()];
      return;
    }
    if (mode === "gridshot") {
      const count = (DIFFICULTY[this.cfg.difficulty] || DIFFICULTY.normal).count;
      for (let index = 0; index < count; index += 1) {
        const target = this.makeTarget();
        target.spawnAt = now;
        this.targets.push(target);
      }
      return;
    }
    const target = this.makeTarget();
    target.spawnAt = now;
    this.targets = [target];
  }

  update(ts, dt) {
    this.elapsed = (ts - this.runStart) / 1000;
    const mode = this.cfg.mode;

    if (mode === "reaction") {
      if (this.phase === "waiting" && ts >= this.nextAt) {
        const target = this.makeTarget();
        target.spawnAt = ts;
        this.targets = [target];
        this.phase = "visible";
      } else if (this.phase === "cooldown" && ts >= this.nextAt) {
        this.targets = [];
        this.phase = "waiting";
        this.nextAt = ts + 650 + Math.random() * 1700;
      }
    }

    for (const target of this.targets) {
      if (mode === "tracking") {
        const time = (ts - this.runStart) / 1000;
        const speed = target.speed || 1;
        target.x =
          target.originX +
          Math.sin(time * speed + target.phaseX) * target.ampX +
          Math.cos(time * speed * 2.2 + target.phaseY) * target.ampX * 0.22;
        target.y =
          target.originY +
          Math.cos(time * speed * 0.8 + target.phaseY) * target.ampY +
          Math.sin(time * speed * 1.9 + target.phaseX) * target.ampY * 0.2;
      } else if (mode === "strafe") {
        target.x += (target.vx * dt) / 1000;
        target.y += (target.vy * dt) / 1000;
        const bounds = this.bounds(target.r);
        if (target.x < bounds.left) {
          target.x = bounds.left;
          target.vx = Math.abs(target.vx);
        }
        if (target.x > bounds.right) {
          target.x = bounds.right;
          target.vx = -Math.abs(target.vx);
        }
        if (target.y < bounds.top) {
          target.y = bounds.top;
          target.vy = Math.abs(target.vy);
        }
        if (target.y > bounds.bottom) {
          target.y = bounds.bottom;
          target.vy = -Math.abs(target.vy);
        }
      }
    }

    if (mode === "tracking") {
      const target = this.targets[0];
      if (this.pointer.down) {
        this.stats.holdMs += dt;
        if (target && Math.hypot(this.pointer.x - target.x, this.pointer.y - target.y) <= target.r) {
          this.stats.onTargetMs += dt;
        }
      }
    }

    if (this.elapsed >= this.cfg.duration) this.finish();
  }

  // -- input ---------------------------------------------------------
  pointFromEvent(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  handlePointerMove(event) {
    const point = this.pointFromEvent(event);
    this.pointer.x = point.x;
    this.pointer.y = point.y;
    this.pointer.inside = true;
  }

  handlePointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const point = this.pointFromEvent(event);
    this.pointer.x = point.x;
    this.pointer.y = point.y;
    this.pointer.inside = true;
    if (this.state !== "running") return;
    event.preventDefault();

    if (this.cfg.mode === "tracking") {
      this.pointer.down = true;
      this.stats.holds += 1;
      if (this.canvas.setPointerCapture) {
        try {
          this.canvas.setPointerCapture(event.pointerId);
        } catch (error) {
          /* not all pointers can be captured */
        }
      }
      return;
    }

    this.stats.shots += 1;
    const target = this.targetAt(point.x, point.y);

    if (this.cfg.mode === "reaction") {
      if (!target || this.phase !== "visible") {
        this.miss(point.x, point.y, "early");
        if (this.phase === "waiting") {
          this.stats.earlyClicks += 1;
          this.nextAt = performance.now() + 900 + Math.random() * 900;
        }
        return;
      }
      this.reactionHit(target);
      return;
    }

    if (target) {
      this.hit(target, point);
    } else {
      this.miss(point.x, point.y);
    }
  }

  handlePointerUp() {
    this.pointer.down = false;
  }

  targetAt(x, y) {
    for (const target of this.targets) {
      if (Math.hypot(x - target.x, y - target.y) <= target.r) return target;
    }
    return null;
  }

  hit(target, point) {
    const now = performance.now();
    this.stats.hits += 1;
    this.stats.streak += 1;
    this.stats.bestStreak = Math.max(this.stats.bestStreak, this.stats.streak);
    this.stats.ttks.push(this.state === "running" ? now - target.spawnAt : 0);

    let perfect = false;
    if (this.cfg.mode === "precision") {
      const ratio = 1 - clamp(Math.hypot(point.x - target.x, point.y - target.y) / target.r, 0, 1);
      this.stats.radial.push(ratio);
      perfect = ratio > 0.78;
    }

    this.effects.push({
      type: "hit",
      x: target.x,
      y: target.y,
      r: target.r,
      life: 0,
      ttl: 420,
      perfect,
    });
    this.effects.push({
      type: "float",
      x: target.x,
      y: target.y - target.r - 10,
      life: 0,
      ttl: 650,
      text: perfect ? "PERFECT" : `+${Math.round(Math.max(40, 360 - (now - target.spawnAt)))}`,
    });

    this.targets = this.targets.filter((item) => item !== target);
    if (this.cfg.mode === "gridshot" || RING_MODES.has(this.cfg.mode)) {
      const next = this.makeTarget({ x: target.x, y: target.y });
      next.spawnAt = now;
      this.targets.push(next);
    }

    if (perfect) this.sound.bullseye();
    else this.sound.hit(this.stats.streak);
    this.emitTick(true);
  }

  reactionHit(target) {
    const now = performance.now();
    const reaction = now - target.spawnAt;
    this.stats.hits += 1;
    this.stats.streak += 1;
    this.stats.bestStreak = Math.max(this.stats.bestStreak, this.stats.streak);
    this.stats.reactions.push(reaction);
    this.effects.push({
      type: "hit",
      x: target.x,
      y: target.y,
      r: target.r,
      life: 0,
      ttl: 400,
      perfect: reaction < 260,
    });
    this.effects.push({
      type: "float",
      x: target.x,
      y: target.y - target.r - 10,
      life: 0,
      ttl: 700,
      text: `${Math.round(reaction)} ms`,
    });
    this.targets = [];
    this.phase = "cooldown";
    this.nextAt = now + 380 + Math.random() * 420;
    this.sound.hit(this.stats.streak);
    this.emitTick(true);
  }

  miss(x, y, kind = "") {
    this.stats.misses += 1;
    this.stats.streak = 0;
    this.effects.push({ type: "miss", x, y, life: 0, ttl: 380, kind });
    this.sound.miss();
    this.emitTick(true);
  }

  // -- scoring -------------------------------------------------------
  accuracy() {
    if (this.cfg.mode === "tracking") {
      return this.stats.holdMs > 0 ? clamp(this.stats.onTargetMs / this.stats.holdMs, 0, 1) : 0;
    }
    if (this.cfg.mode === "reaction") {
      return this.stats.shots > 0 ? clamp(this.stats.hits / this.stats.shots, 0, 1) : 0;
    }
    return this.stats.shots > 0 ? clamp(this.stats.hits / this.stats.shots, 0, 1) : 0;
  }

  score() {
    const mode = this.cfg.mode;
    const accuracy = this.accuracy();
    if (mode === "tracking") return Math.round(accuracy * 1000);
    if (mode === "reaction") {
      const points = this.stats.reactions.reduce((sum, ms) => sum + Math.max(40, Math.round(900 - ms)), 0);
      return Math.max(0, points - this.stats.misses * 70 + this.stats.bestStreak * 20);
    }
    const avgTtk = average(this.stats.ttks);
    const speed = avgTtk > 0 ? clamp((900 - avgTtk) / 900, 0, 1) : 0;
    const radial = this.stats.radial.length ? average(this.stats.radial) : 0;
    const base = this.stats.hits * 100 * (0.35 + 0.65 * accuracy);
    const speedBonus = this.stats.hits * speed * 55;
    const radialBonus = mode === "precision" ? this.stats.hits * 70 * radial : 0;
    return Math.round(base + speedBonus + radialBonus + this.stats.bestStreak * 12);
  }

  snapshot() {
    const accuracy = this.accuracy();
    const avgTime = average(this.stats.ttks);
    const avgReaction = average(this.stats.reactions);
    return {
      state: this.state,
      mode: this.cfg.mode,
      duration: this.cfg.duration,
      elapsed: clamp(this.elapsed, 0, this.cfg.duration),
      remaining: Math.max(0, this.cfg.duration - this.elapsed),
      progress: clamp(this.elapsed / this.cfg.duration, 0, 1),
      score: this.score(),
      accuracy,
      hits: this.stats.hits,
      misses: this.stats.misses,
      shots: this.stats.shots,
      streak: this.stats.streak,
      bestStreak: this.stats.bestStreak,
      avgTime,
      avgReaction,
      onTargetSeconds: this.stats.onTargetMs / 1000,
      holdSeconds: this.stats.holdMs / 1000,
      earlyClicks: this.stats.earlyClicks,
      targetsRemaining: this.targets.length,
    };
  }

  result() {
    const snapshot = this.snapshot();
    return {
      game: this.cfg.game,
      mode: this.cfg.mode,
      difficulty: this.cfg.difficulty,
      duration: this.cfg.duration,
      score: snapshot.score,
      accuracy: snapshot.accuracy,
      hits: snapshot.hits,
      misses: snapshot.misses,
      bestStreak: snapshot.bestStreak,
      avgTime: snapshot.avgTime,
      avgReaction: snapshot.avgReaction,
      detail: {
        targetRadius: Math.round(this.targetRadius()),
        onTargetSeconds: Math.round(snapshot.onTargetSeconds * 10) / 10,
        holdSeconds: Math.round(snapshot.holdSeconds * 10) / 10,
        radial: this.stats.radial.length ? Math.round(average(this.stats.radial) * 100) : 0,
        shots: snapshot.shots,
        earlyClicks: snapshot.earlyClicks,
      },
    };
  }

  finish() {
    if (this.state !== "running") return;
    this.state = "finished";
    this.elapsed = this.cfg.duration;
    this.sound.finish();
    const payload = this.result();
    this.emitState();
    this.emitTick(true);
    this.draw(performance.now(), 0);
    this.handlers.onFinish?.(payload);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  emitState() {
    this.handlers.onState?.(this.state, this.snapshot());
  }

  emitTick(force = false) {
    const now = performance.now();
    if (!force && now - this.lastTick < 100) return;
    this.handlers.onTick?.(this.snapshot());
  }

  // -- rendering -----------------------------------------------------
  draw(now = 0, dt = 0) {
    const ctx = this.ctx;
    const width = this.width;
    const height = this.height;
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);

    // Arena floor.
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, "#0a0d16");
    background.addColorStop(0.55, "#070910");
    background.addColorStop(1, "#05070d");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    const glow = ctx.createRadialGradient(width * 0.5, height * 0.46, 10, width * 0.5, height * 0.46, Math.max(width, height) * 0.62);
    glow.addColorStop(0, rgba(this.accent, 0.12));
    glow.addColorStop(0.55, rgba(this.accent, 0.035));
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    // Tactical grid.
    ctx.strokeStyle = "rgba(255,255,255,0.035)";
    ctx.lineWidth = 1;
    const grid = 52;
    const drift = ((now / 90) % grid) - grid;
    ctx.beginPath();
    for (let x = drift; x < width; x += grid) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = drift * 0.4; y < height; y += grid) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Corner brackets.
    ctx.strokeStyle = rgba(this.accent, 0.4);
    ctx.lineWidth = 1.4;
    const pad = 12;
    const arm = 16;
    for (const [x, y, sx, sy] of [
      [pad, pad, 1, 1],
      [width - pad, pad, -1, 1],
      [pad, height - pad, 1, -1],
      [width - pad, height - pad, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x, y + arm * sy);
      ctx.lineTo(x, y);
      ctx.lineTo(x + arm * sx, y);
      ctx.stroke();
    }

    // Effects behind targets.
    this.effects = this.effects.filter((effect) => effect.life < effect.ttl);
    for (const effect of this.effects) {
      effect.life += dt;
      const t = clamp(effect.life / effect.ttl, 0, 1);
      if (effect.type === "hit") {
        ctx.beginPath();
        ctx.arc(effect.x, effect.y, effect.r * (0.8 + t * 1.9), 0, Math.PI * 2);
        ctx.strokeStyle = effect.perfect ? rgba("#ffd166", 1 - t) : rgba(this.accent, 0.85 * (1 - t));
        ctx.lineWidth = 2.2 * (1 - t) + 0.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(effect.x, effect.y, Math.max(1, effect.r * (1 - t)), 0, Math.PI * 2);
        ctx.fillStyle = rgba(this.accent, 0.22 * (1 - t));
        ctx.fill();
      } else if (effect.type === "miss") {
        const size = 9 + t * 7;
        ctx.strokeStyle = rgba("#ff5f70", 0.85 * (1 - t));
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(effect.x - size, effect.y - size);
        ctx.lineTo(effect.x + size, effect.y + size);
        ctx.moveTo(effect.x + size, effect.y - size);
        ctx.lineTo(effect.x - size, effect.y + size);
        ctx.stroke();
      } else if (effect.type === "float") {
        ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.fillStyle = `rgba(240, 248, 255, ${0.9 * (1 - t)})`;
        ctx.fillText(effect.text, effect.x, effect.y - t * 26);
      }
    }

    // Targets.
    const trackingTarget = this.cfg.mode === "tracking" ? this.targets[0] : null;
    const onTarget =
      trackingTarget &&
      Math.hypot(this.pointer.x - trackingTarget.x, this.pointer.y - trackingTarget.y) <= trackingTarget.r;
    for (const target of this.targets) {
      this.drawTarget(target, now, onTarget);
    }

    // Countdown.
    if (this.state === "countdown") {
      const remaining = Math.max(0, this.countdownEnd - performance.now());
      const step = Math.ceil(remaining / 800);
      const fraction = (remaining % 800) / 800;
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = 0.35 + fraction * 0.65;
      ctx.fillStyle = this.accent;
      ctx.font = "700 92px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(step > 0 ? String(step) : "GO", width / 2, height / 2 - 4);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = "rgba(240,245,255,0.7)";
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.letterSpacing = "3px";
      ctx.fillText(
        `${this.cfg.mode.toUpperCase()} · ${this.cfg.difficulty.toUpperCase()} · ${this.cfg.duration}s`,
        width / 2,
        height / 2 + 62,
      );
      ctx.restore();
    }

    // Tracking status ring around the pointer while holding.
    if (this.cfg.mode === "tracking" && this.pointer.inside) {
      ctx.beginPath();
      ctx.arc(this.pointer.x, this.pointer.y, 18, 0, Math.PI * 2);
      ctx.strokeStyle = onTarget ? rgba("#3ee5a4", 0.55) : "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Crosshair.
    if (this.pointer.inside && this.state !== "idle") {
      this.drawCrosshair(this.pointer.x, this.pointer.y);
    }

    // Reaction wait indicator.
    if (this.cfg.mode === "reaction" && this.state === "running" && this.phase === "waiting") {
      ctx.save();
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,255,255,0.32)";
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText("WAIT FOR IT", width / 2, height - 34);
      ctx.restore();
    }

    // Corner vignette.
    const vignette = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.3, width / 2, height / 2, Math.max(width, height) * 0.78);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.52)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  drawTarget(target, now, onTarget) {
    const ctx = this.ctx;
    const { x, y, r } = target;
    const pulse = 1 + Math.sin(now / 180) * 0.02;
    ctx.save();
    ctx.shadowColor = this.accent;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(this.accent, onTarget ? 1 : 0.9);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.shadowBlur = 0;

    const fill = ctx.createRadialGradient(x, y, 1, x, y, r);
    fill.addColorStop(0, rgba(this.accent, 0.48));
    fill.addColorStop(0.55, rgba(this.accent, 0.14));
    fill.addColorStop(1, rgba(this.accent, 0.03));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.6, r * 0.14), 0, Math.PI * 2);
    ctx.fillStyle = "#f4f7ff";
    ctx.fill();

    if (this.cfg.mode === "precision") {
      ctx.strokeStyle = rgba("#ffffff", 0.22);
      ctx.lineWidth = 1;
      for (const factor of [0.45, 0.72]) {
        ctx.beginPath();
        ctx.arc(x, y, r * factor, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    if (this.cfg.mode === "tracking") {
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = rgba(this.accent2, 0.36);
      ctx.beginPath();
      ctx.arc(x, y, r + 9, now / 900, now / 900 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawCrosshair(x, y) {
    const ctx = this.ctx;
    const style = this.cfg.crosshair.style || "cross";
    const size = clamp(Number(this.cfg.crosshair.size) || 6, 2, 14);
    const color = this.cfg.crosshair.color || "#8bf6ff";
    const gap = 3 + size * 0.28;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = color;
    ctx.shadowBlur = 6;

    if (style === "cross" || style === "x") {
      const diagonal = style === "x";
      for (let index = 0; index < 4; index += 1) {
        const angle = (Math.PI / 2) * index + (diagonal ? Math.PI / 4 : 0);
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        ctx.beginPath();
        ctx.moveTo(x + dx * gap, y + dy * gap);
        ctx.lineTo(x + dx * (gap + size), y + dy * (gap + size));
        ctx.stroke();
      }
    }
    if (style === "circle") {
      ctx.beginPath();
      ctx.arc(x, y, gap + size * 0.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (this.cfg.crosshair.dot !== false || style === "dot") {
      ctx.beginPath();
      ctx.arc(x, y, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export { average as averageAimValue };
