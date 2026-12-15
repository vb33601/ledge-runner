'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LEVELS, PARSED_LEVELS, ParsedLevel, TILE } from './lib/levels';
import { Input, RunState, formatTime, newRun, step, PLAYER_W, PLAYER_H, overlapsSolid } from './lib/engine';
import { fetchProgress, fetchScores, saveProgress, submitScore, Progress, Score, serverReachable } from './lib/api';
import { Particles, themeFor } from './lib/assets';
import { VIEW_W, VIEW_H, cameraTarget, draw } from './lib/render';
import type { View } from './lib/render';
import { isMuted, setMuted, sfx, unlockAudio } from './lib/sound';

const PLAYER_ID_KEY = 'ledge-runner.playerId';
const NAME_KEY = 'ledge-runner.name';
const MUTE_KEY = 'ledge-runner.muted';

function getPlayerId(): string {
  try {
    let id = localStorage.getItem(PLAYER_ID_KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(PLAYER_ID_KEY, id); }
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const fmt = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 10));
  return `${Math.floor(total / 6000)}:${String(Math.floor((total % 6000) / 100)).padStart(2, '0')}.${String(total % 100).padStart(2, '0')}`;
};

export default function LevelRunner() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [levelNumber, setLevelNumber] = useState(1);
  const [name, setName] = useState('');
  const [scores, setScores] = useState<Score[]>([]);
  const [scoresError, setScoresError] = useState<string | null>(null);
  // The store the board is reading from: the server, or this device when there is no server
  // (the APK has no API at all). Set by fetchScores/submitScore, which fall back silently.
  const [boardLocal, setBoardLocal] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(1);
  const [muted, setMutedState] = useState(false);

  // The game loop lives in refs; React state only mirrors what the HUD needs.
  const stateRef = useRef<RunState | null>(null);
  const levelRef = useRef<ParsedLevel>(PARSED_LEVELS[0]);
  const inputRef = useRef<Input>({ left: false, right: false, jumpPressed: false });
  const jumpHeldRef = useRef(false);
  const viewRef = useRef<View>({ camX: 0, camY: 0, shakeX: 0, shakeY: 0 });
  const particlesRef = useRef(new Particles());
  const wasGroundRef = useRef(true);
  const lastCoinsRef = useRef(0);
  const lastDeathsRef = useRef(0);
  const lastWalkersRef = useRef(0);
  const lastStatusRef = useRef<'playing' | 'won'>('playing');
  const [hud, setHud] = useState({ time: 0, deaths: 0, coins: 0, total: 0, status: 'playing' as 'playing' | 'won', started: false, finalMs: 0 });

  const loadScores = useCallback(async (lvl: number) => {
    try {
      const r = await fetchScores(lvl);
      setScores(r.scores);
      setScoresError(null);
      setBoardLocal(!serverReachable());
    } catch (e) {
      setScores([]);
      setScoresError((e as Error).message);
    }
  }, []);

  // On mount: identity, saved progress, name, mute preference.
  useEffect(() => {
    try {
      setName(localStorage.getItem(NAME_KEY) ?? '');
      const m = localStorage.getItem(MUTE_KEY) === '1';
      setMuted(m);
      setMutedState(m);
    } catch { /* private mode */ }
    const id = getPlayerId();
    fetchProgress(id)
      .then(({ progress }) => {
        setProgress(progress);
        setUnlocked(progress.level);
        setLevelNumber(progress.level);
      })
      .catch(() => { /* offline: start at level 1 */ });
  }, []);

  useEffect(() => { loadScores(levelNumber); }, [levelNumber, loadScores]);

  const startLevel = useCallback((n: number) => {
    const level = PARSED_LEVELS.find((l) => l.number === n) ?? PARSED_LEVELS[0];
    levelRef.current = level;
    stateRef.current = newRun(level);
    particlesRef.current.list = [];
    lastCoinsRef.current = 0;
    lastDeathsRef.current = 0;
    lastWalkersRef.current = 0;
    lastStatusRef.current = 'playing';
    wasGroundRef.current = true;
    // Start the camera where it will settle, so the level doesn't slide in on the first frame.
    const t = cameraTarget(level, stateRef.current);
    viewRef.current = { camX: t.x, camY: t.y, shakeX: 0, shakeY: 0 };
    setLevelNumber(level.number);
    setSubmitResult(null);
    setHud({ time: 0, deaths: 0, coins: 0, total: level.coinCount, status: 'playing', started: true, finalMs: 0 });
  }, []);

  // Keyboard + touch input.
  useEffect(() => {
    const jumpKeys = ['arrowup', 'w', ' '];
    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (['arrowleft', 'a', 'arrowright', 'd', 'arrowup', 'w', ' ', 'arrowdown', 's'].includes(k)) e.preventDefault();
      unlockAudio();
      if (k === 'arrowleft' || k === 'a') inputRef.current.left = true;
      if (k === 'arrowright' || k === 'd') inputRef.current.right = true;
      if (jumpKeys.includes(k)) {
        // A fresh press (not the OS key-repeat) starts a jump; holding keeps jumpPressed true.
        if (!jumpHeldRef.current && !e.repeat) sfx.jump();
        jumpHeldRef.current = true;
      }
      if (k === 'r' && stateRef.current) startLevel(levelRef.current.number);
      if (k === 'enter' && stateRef.current && !hud.started) startLevel(levelNumber);
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') inputRef.current.left = false;
      if (k === 'arrowright' || k === 'd') inputRef.current.right = false;
      if (jumpKeys.includes(k)) jumpHeldRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [startLevel, hud.started, levelNumber]);

  // Render + fixed-timestep loop. Runs whenever the canvas is mounted.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const FIXED = 1 / 120;

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dtReal = Math.min(0.05, (now - last) / 1000);
      last = now;
      const level = levelRef.current;
      const particles = particlesRef.current;
      let s = stateRef.current;
      if (s && s.status === 'playing') {
        acc += dtReal;
        let guard = 0;
        while (acc >= FIXED && guard++ < 20) {
          // jumpPressed stays true while the key is down: step() reads it to decide whether to cut
          // the rise, so clearing it after the first tick turns every held jump into a 15px tap.
          s = step(level, s, { ...inputRef.current, jumpPressed: jumpHeldRef.current }, FIXED);
          acc -= FIXED;
        }
        stateRef.current = s;
        effects(level, s, particles);
        setHud({ time: s.elapsed * 1000, deaths: s.deaths, coins: s.coinsTaken.size, total: level.coinCount, status: s.status, started: true, finalMs: Math.round(s.elapsed * 1000) });
      }

      // Camera: ease toward the target, then shake decays.
      const view = viewRef.current;
      const target = cameraTarget(level, stateRef.current);
      const k = 1 - Math.pow(0.001, dtReal);
      view.camX += (target.x - view.camX) * k;
      view.camY += (target.y - view.camY) * k;
      const shake = stateRef.current?.shake ?? 0;
      const amp = shake > 0 ? (shake / 0.25) * 4 : 0;
      view.shakeX = (Math.random() - 0.5) * amp;
      view.shakeY = (Math.random() - 0.5) * amp;

      particles.ambient(dtReal, themeFor(level.number), Math.round(view.camX), Math.round(view.camY));
      particles.update(dtReal);
      draw(ctx, level, stateRef.current, view, particles, now / 1000);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Effects driven by differences between states: dust on landing, coin sparkle, pops, a burst
  // on death. The engine is pure, so the renderer infers events by comparing successive states.
  function effects(level: ParsedLevel, s: RunState, particles: Particles) {
    const p = s.player;
    const feetY = p.y + PLAYER_H;
    if (p.onGround && !wasGroundRef.current) {
      particles.burst(p.x + PLAYER_W / 2, feetY, 8, 'dust', 'rgba(220,210,190,0.8)', 50);
    }
    wasGroundRef.current = p.onGround;
    if (s.coinsTaken.size > lastCoinsRef.current) {
      const idx = [...s.coinsTaken].at(-1)!;
      const c = level.coins[idx];
      particles.burst(c.x * TILE + TILE / 2, c.y * TILE + TILE / 2, 14, 'spark', 'rgba(255,225,120,0.95)', 120);
      sfx.coin();
    }
    lastCoinsRef.current = s.coinsTaken.size;
    if (s.walkers.length < lastWalkersRef.current) {
      // A stomp: the walker that vanished was under the player's feet.
      particles.burst(p.x + PLAYER_W / 2, p.y + PLAYER_H, 12, 'pop', 'rgba(220,140,255,0.95)', 110);
      sfx.stomp();
    }
    lastWalkersRef.current = s.walkers.length;
    if (s.deaths > lastDeathsRef.current) {
      particles.burst(p.x + PLAYER_W / 2, feetY, 22, 'pop', 'rgba(255,120,120,0.95)', 160);
      sfx.death();
    }
    lastDeathsRef.current = s.deaths;
    if (s.status === 'won' && lastStatusRef.current !== 'won') sfx.win();
    lastStatusRef.current = s.status;
  }

  // Test hook: a real player never calls this, but a headless driver needs to see the run state.
  useEffect(() => {
    (window as unknown as { __ledge?: unknown }).__ledge = {
      run: () => stateRef.current && { x: stateRef.current.player.x, y: stateRef.current.player.y, vy: stateRef.current.player.vy, onGround: stateRef.current.player.onGround, status: stateRef.current.status, deaths: stateRef.current.deaths, elapsed: stateRef.current.elapsed, coins: stateRef.current.coinsTaken.size, walkers: stateRef.current.walkers.map((w) => ({ x: w.x, y: w.y, vx: w.vx })), level: levelRef.current.number, started: hud.started },
      win: () => { const lvl = levelRef.current; const s = stateRef.current; if (!s) return; s.player.x = lvl.goal.x * TILE; s.player.y = lvl.goal.y * TILE; s.player.vy = 0; },
    };
  });

  const won = hud.status === 'won';
  const finalMs = hud.finalMs;
  const level = levelRef.current;
  const hasNext = level.number < LEVELS.length;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const s = stateRef.current;
    if (!s || s.status !== 'won' || !name.trim()) return;
    setSubmitting(true);
    setSubmitResult(null);
    const timeMs = Math.max(1000, Math.round(s.elapsed * 1000));
    try {
      const res = await submitScore({ name: name.trim(), level: levelRef.current.number, timeMs, deaths: s.deaths });
      setBoardLocal(!serverReachable());
      setSubmitResult(`${serverReachable() ? '#' : 'Saved on this device — #'}${res.rank} on this level.`);
      loadScores(levelRef.current.number);
      const next = Math.min(LEVELS.length, levelRef.current.number + 1);
      setUnlocked((u) => Math.max(u, next));
      const pr = await saveProgress({ playerId: getPlayerId(), level: next, bestTimeMs: timeMs });
      setProgress(pr.progress);
    } catch (err) {
      setSubmitResult(`Could not submit: ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  }

  function changeName(v: string) {
    setName(v);
    try { localStorage.setItem(NAME_KEY, v); } catch { /* ignore */ }
  }

  function toggleMute() {
    const m = !isMuted();
    setMuted(m);
    setMutedState(m);
    try { localStorage.setItem(MUTE_KEY, m ? '1' : '0'); } catch { /* ignore */ }
  }

  const coinPct = hud.total ? (hud.coins / hud.total) * 100 : 0;

  return (
    <div className="game-wrap">
      <div className="stage">
        <canvas ref={canvasRef} width={VIEW_W * 2} height={VIEW_H * 2} className="game-canvas" aria-label="Platformer level" />

        {hud.started && (
          <div className="hud" aria-live="polite">
            <div className="hud-left">
              <span className="hud-level"><em>{level.number}</em>{level.name}</span>
              <span className="hud-coins" aria-label={`${hud.coins} of ${hud.total} coins`}>
                <i className="coin-dot" />
                {hud.coins}<span className="dim">/{hud.total}</span>
              </span>
              <span className="hud-deaths">☠ {hud.deaths}</span>
            </div>
            <div className="hud-right">
              <span className="hud-time">{fmt(hud.time)}</span>
              <button className="icon-btn" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'}>
                {muted ? '♪̸' : '♪'}
              </button>
            </div>
          </div>
        )}
        {hud.started && <div className="coin-bar"><span style={{ width: `${coinPct}%` }} /></div>}

        {!hud.started && (
          <div className="overlay title-overlay">
            <div className="brand">
              <span className="brand-kicker">A ledge-to-ledge dash</span>
              <h2>Ledge Runner</h2>
            </div>
            <div className="keys">
              <span><kbd>←</kbd><kbd>→</kbd><kbd>A</kbd><kbd>D</kbd> run</span>
              <span><kbd>Space</kbd><kbd>W</kbd><kbd>↑</kbd> jump — hold for height</span>
              <span><kbd>R</kbd> restart</span>
            </div>
            <p className="hint">Stomp the purple spikers. Touch them from the side and it&apos;s over.</p>
            <div className="touch">
              <button onPointerDown={() => { unlockAudio(); inputRef.current.left = true; }} onPointerUp={() => (inputRef.current.left = false)} onPointerLeave={() => (inputRef.current.left = false)} onPointerCancel={() => (inputRef.current.left = false)} aria-label="Run left">◀</button>
              <button onPointerDown={() => { unlockAudio(); inputRef.current.right = true; }} onPointerUp={() => (inputRef.current.right = false)} onPointerLeave={() => (inputRef.current.right = false)} onPointerCancel={() => (inputRef.current.right = false)} aria-label="Run right">▶</button>
              <button className="jump" onPointerDown={() => { unlockAudio(); sfx.jump(); jumpHeldRef.current = true; }} onPointerUp={() => (jumpHeldRef.current = false)} onPointerLeave={() => (jumpHeldRef.current = false)} onPointerCancel={() => (jumpHeldRef.current = false)} aria-label="Jump">Jump</button>
            </div>
            <button className="cta" onClick={() => { unlockAudio(); startLevel(levelNumber); }}>
              {levelNumber > 1 ? `Continue · level ${levelNumber}` : 'Start'}
              <span aria-hidden="true"> →</span>
            </button>
          </div>
        )}

        {won && (
          <div className="overlay clear-overlay">
            <span className="brand-kicker">Level {level.number} clear</span>
            <h2>{level.name}</h2>
            <div className="results">
              <div><span>Time</span><strong>{formatTime(finalMs)}</strong></div>
              <div><span>Coins</span><strong>{hud.coins}/{hud.total}</strong></div>
              <div><span>Deaths</span><strong>{hud.deaths}</strong></div>
            </div>
            <form onSubmit={onSubmit} className="submit-form">
              <input value={name} onChange={(e) => changeName(e.target.value)} placeholder="Your name" maxLength={16} aria-label="Your name" />
              <button type="submit" disabled={submitting || !name.trim()}>{submitting ? 'Saving…' : submitResult ? 'Saved' : 'Submit score'}</button>
            </form>
            {submitResult && <p className="submit-result">{submitResult}</p>}
            <div className="overlay-actions">
              <button onClick={() => startLevel(level.number)}>Replay</button>
              {hasNext
                ? <button className="cta" onClick={() => startLevel(level.number + 1)}>Next level →</button>
                : <span className="muted">You&apos;ve cleared every level.</span>}
            </div>
          </div>
        )}
      </div>

      <aside className="side">
        <section className="panel">
          <h3>Levels <span className="dim">{unlocked}/{LEVELS.length}</span></h3>
          <div className="levels">
            {LEVELS.map((l) => {
              const locked = l.number > unlocked;
              const done = l.number < unlocked || (l.number === LEVELS.length && progress?.level === LEVELS.length);
              return (
                <button
                  key={l.number}
                  className={`${l.number === levelNumber ? 'active' : ''} ${locked ? 'locked' : ''}`}
                  disabled={locked}
                  onClick={() => startLevel(l.number)}
                  title={locked ? 'Finish the previous level to unlock' : l.name}
                  aria-label={`Level ${l.number}: ${l.name}${locked ? ' (locked)' : ''}`}
                >
                  {done && !locked ? '✓' : l.number}
                </button>
              );
            })}
          </div>
        </section>
        <section className="panel">
          <h3>Leaderboard <span className="dim">level {levelNumber}{boardLocal ? ' · on this device' : ''}</span></h3>
          {scoresError ? (
            <p className="err">Leaderboard unavailable: {scoresError}</p>
          ) : scores.length === 0 ? (
            <p className="muted">No scores yet — be the first.</p>
          ) : (
            <ol className="scores">
              {scores.map((s) => (
                <li key={`${s.name}-${s.rank}`} className={s.rank <= 3 ? `top r${s.rank}` : ''}>
                  <span className="rank">{s.rank}</span>
                  <span className="who">{s.name}</span>
                  <span className="t">{fmt(s.timeMs)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="panel">
          <h3>Saved progress</h3>
          {progress ? (
            <p className="muted">
              Furthest level: <strong>{progress.level}</strong>
              {progress.bestTimeMs ? <> · best {fmt(progress.bestTimeMs)}</> : null}
            </p>
          ) : (
            <p className="muted">Loading…</p>
          )}
        </section>
      </aside>
    </div>
  );
}

// Re-exported for the test page.
export { overlapsSolid };
