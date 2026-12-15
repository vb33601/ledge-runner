// The renderer. The static world (stone, lips, tufts, spikes, decals, shadows) is painted once
// into an offscreen canvas per level and blitted each frame; everything that moves is drawn live.
import { TILE } from './levels';
import type { ParsedLevel } from './levels';
import { PLAYER_W, PLAYER_H, WALKER_W, WALKER_H } from './engine';
import type { RunState } from './engine';
import { buildTileTextures, backdropFor, Particles, rng, TEX } from './assets';
import type { TileTextures, Theme } from './assets';

export const VIEW_W = 640;
export const VIEW_H = 360;

export type View = { camX: number; camY: number; shakeX: number; shakeY: number };

type World = { canvas: HTMLCanvasElement; theme: Theme; textures: TileTextures };

const worlds = new Map<number, World>();

// Rounded-rect path; Canvas has roundRect on current browsers, but the fallback keeps older ones working.
function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function paintWorld(level: ParsedLevel): World {
  const theme = backdropFor(level.number).theme;
  const textures = buildTileTextures(theme, level.number * 97 + 11);
  const c = document.createElement('canvas');
  c.width = level.width;
  c.height = level.height;
  const g = c.getContext('2d')!;
  const r = rng(level.number * 313 + 7);
  const solid = (cx: number, cy: number) =>
    cx >= 0 && cx < level.cols && cy >= 0 && cy < level.rows && level.solids[cy * level.cols + cx] === 1;

  // Pass 1: stone. Tiles that continue upward into more stone are drawn dark, so walls recede.
  for (let cy = 0; cy < level.rows; cy++) {
    for (let cx = 0; cx < level.cols; cx++) {
      if (!solid(cx, cy)) continue;
      const px = cx * TILE, py = cy * TILE;
      g.drawImage(textures.stone, (cx % 2) * TILE * TEX, (cy % 2) * TILE * TEX, TILE * TEX, TILE * TEX, px, py, TILE, TILE);
      if (solid(cx, cy - 1)) {
        g.fillStyle = 'rgba(0,0,0,0.22)';
        g.fillRect(px, py, TILE, TILE);
      }
    }
  }

  // Pass 2: the lit top lip and the grass tufts that hang from it.
  for (let cy = 0; cy < level.rows; cy++) {
    for (let cx = 0; cx < level.cols; cx++) {
      if (!solid(cx, cy) || solid(cx, cy - 1)) continue;
      const px = cx * TILE, py = cy * TILE;
      g.drawImage(textures.top, 0, 0, TILE * TEX, TILE * TEX, px, py, TILE, TILE);
      if (r() < 0.6) {
        const t = textures.tufts[Math.floor(r() * textures.tufts.length)];
        g.drawImage(t, 0, 0, TILE * TEX, t.height, px, py - t.height / TEX, TILE, t.height / TEX);
      }
    }
  }

  // Pass 3: decals on wall faces — cracks and moss — placed by a seeded hash so they never move.
  for (let cy = 0; cy < level.rows; cy++) {
    for (let cx = 0; cx < level.cols; cx++) {
      if (!solid(cx, cy) || solid(cx, cy - 1)) continue;
      const px = cx * TILE, py = cy * TILE;
      if (solid(cx, cy + 1) && r() < 0.35) {
        const d = textures.cracks[Math.floor(r() * textures.cracks.length)];
        g.globalAlpha = 0.5 + r() * 0.3;
        g.drawImage(d, 0, 0, TILE * TEX, TILE * TEX, px, py, TILE, TILE);
        g.globalAlpha = 1;
      }
      if (r() < 0.3) {
        const m = textures.moss[Math.floor(r() * textures.moss.length)];
        g.globalAlpha = 0.8;
        g.drawImage(m, 0, 0, TILE * TEX, m.height, px + (r() - 0.5) * 6, py + TILE - m.height / TEX, TILE, m.height / TEX);
        g.globalAlpha = 1;
      }
    }
  }

  // Pass 4: contact shadows under every overhang, so ledges sit on the world instead of floating.
  for (let cy = 0; cy < level.rows; cy++) {
    for (let cx = 0; cx < level.cols; cx++) {
      if (!solid(cx, cy) || solid(cx, cy + 1)) continue;
      g.drawImage(textures.contact, 0, 0, TILE * TEX, textures.contact.height, cx * TILE, (cy + 1) * TILE, TILE, textures.contact.height / TEX);
    }
  }

  // Pass 5: spikes.
  for (const s of level.spikes) {
    g.drawImage(textures.spikes, 0, 0, TILE * TEX, TILE * TEX, s.x * TILE, s.y * TILE, TILE, TILE);
  }

  return { canvas: c, theme, textures };
}

function world(level: ParsedLevel): World {
  let w = worlds.get(level.number);
  if (!w) {
    w = paintWorld(level);
    worlds.set(level.number, w);
  }
  return w;
}

// Camera: follows the player with a dead zone and a look-ahead in the facing direction, eased.
export function cameraTarget(level: ParsedLevel, state: RunState | null): { x: number; y: number } {
  const p = state?.player;
  if (!p) return { x: 0, y: Math.max(0, level.height - VIEW_H) };
  const look = p.facing * 40;
  const x = Math.max(0, Math.min(level.width - VIEW_W, p.x + PLAYER_W / 2 - VIEW_W / 2 + look));
  const y = Math.max(0, Math.min(level.height - VIEW_H, p.y + PLAYER_H / 2 - VIEW_H * 0.58));
  return { x, y };
}

export function draw(
  ctx: CanvasRenderingContext2D,
  level: ParsedLevel,
  state: RunState | null,
  view: View,
  particles: Particles,
  time: number,
) {
  const S = 2;
  ctx.setTransform(S, 0, 0, S, 0, 0);
  const w = world(level);
  const { theme, textures } = w;

  // Sky and parallax layers (screen space; they scroll at their own rates).
  backdropFor(level.number).drawBackdrop(ctx, view.camX, view.camY, time);

  // World space. Round the camera to whole texture pixels to keep blits crisp.
  ctx.save();
  ctx.translate(Math.round(-view.camX) + view.shakeX, Math.round(-view.camY) + view.shakeY);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(w.canvas, 0, 0);

  // Coins: a spinning coin with a glow, bobbing on a sine.
  level.coins.forEach((c, i) => {
    if (state?.coinsTaken.has(i)) return;
    const cx = c.x * TILE + TILE / 2;
    const cy = c.y * TILE + TILE / 2 + Math.sin(time * 2.2 + c.x * 0.7) * 1.6;
    const spin = Math.cos(time * 3.2 + c.x * 0.5);
    const rw = Math.max(1.4, Math.abs(spin) * 6);
    const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, 14);
    glow.addColorStop(0, 'rgba(255,214,90,0.55)');
    glow.addColorStop(1, 'rgba(255,214,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(cx - 14, cy - 14, 28, 28);
    ctx.fillStyle = '#b8791a';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rw + 1, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();
    const face = ctx.createLinearGradient(cx - rw, cy - 6, cx + rw, cy + 6);
    face.addColorStop(0, '#fff2a8');
    face.addColorStop(0.5, '#f6c84a');
    face.addColorStop(1, '#d99a22');
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rw, 5.4, 0, 0, Math.PI * 2);
    ctx.fill();
    if (rw > 3) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(cx - rw * 0.25, cy - 3, Math.max(0.8, rw * 0.3), 2);
    }
  });

  // Goal: a banner on a pole, waving, with a light column above it.
  {
    const gx = level.goal.x * TILE + TILE / 2;
    const gy = level.goal.y * TILE + TILE;
    const beam = ctx.createLinearGradient(0, gy - 120, 0, gy);
    beam.addColorStop(0, 'rgba(124,241,208,0)');
    beam.addColorStop(1, 'rgba(124,241,208,0.28)');
    ctx.fillStyle = beam;
    ctx.fillRect(gx - 10, gy - 120, 20, 120);
    ctx.fillStyle = '#2a3a46';
    ctx.fillRect(gx - 1.5, gy - 34, 3, 34);
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath();
    ctx.arc(gx, gy - 35, 2.6, 0, Math.PI * 2);
    ctx.fill();
    const wave = Math.sin(time * 4) * 2;
    const grad = ctx.createLinearGradient(gx, 0, gx + 18, 0);
    grad.addColorStop(0, '#7cf1d0');
    grad.addColorStop(1, '#2fbf9a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(gx + 1.5, gy - 33);
    ctx.quadraticCurveTo(gx + 9, gy - 32 + wave, gx + 18, gy - 30);
    ctx.lineTo(gx + 16, gy - 20);
    ctx.quadraticCurveTo(gx + 8, gy - 21 - wave, gx + 1.5, gy - 17);
    ctx.closePath();
    ctx.fill();
  }

  // Enemies: a spiky shell that walks, squashes on each step, and glares in its direction.
  for (const e of state?.walkers ?? []) {
    const bob = Math.abs(Math.sin(time * 9 + e.homeX)) * 1.4;
    const x = e.x + WALKER_W / 2, y = e.y + WALKER_H - bob;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(x, e.y + WALKER_H + 0.5, WALKER_W * 0.6, 2, 0, 0, Math.PI * 2);
    ctx.fill();
    const body = ctx.createRadialGradient(x - 2, y - 6, 1, x, y - 2, WALKER_W);
    body.addColorStop(0, '#c96ae0');
    body.addColorStop(0.6, '#8a3fb0');
    body.addColorStop(1, '#4a1a66');
    ctx.fillStyle = body;
    rr(ctx, e.x, y - WALKER_H, WALKER_W, WALKER_H, 5);
    ctx.fill();
    // Spines.
    ctx.fillStyle = '#e0a0f5';
    for (let k = 0; k < 4; k++) {
      const sx = e.x + 2 + k * 3.4;
      ctx.beginPath();
      ctx.moveTo(sx, y - WALKER_H + 1);
      ctx.lineTo(sx + 1.7, y - WALKER_H - 3);
      ctx.lineTo(sx + 3.4, y - WALKER_H + 1);
      ctx.closePath();
      ctx.fill();
    }
    // Eyes.
    const ex = e.facing === 1 ? e.x + WALKER_W - 5 : e.x + 2.5;
    ctx.fillStyle = '#fff6d0';
    ctx.fillRect(ex, y - WALKER_H + 4, 2.5, 2.5);
    ctx.fillStyle = '#1a0a22';
    ctx.fillRect(ex + (e.facing === 1 ? 1 : 0.6), y - WALKER_H + 4.6, 1.2, 1.6);
  }

  // Player.
  if (state) drawPlayer(ctx, state, time);

  // Particles live in world space.
  particles.draw(ctx);
  ctx.restore();

  // Screen-space lighting: a warm/cool grade, a vignette, and the spawn flash.
  drawGrade(ctx, theme);
  if (state && state.spawnFlash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(0.5, state.spawnFlash)})`;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}

function drawGrade(ctx: CanvasRenderingContext2D, theme: Theme) {
  const night = theme.ambient === 'night';
  ctx.globalCompositeOperation = 'soft-light';
  const tint = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  tint.addColorStop(0, night ? 'rgba(70,90,200,0.45)' : 'rgba(255,240,200,0.28)');
  tint.addColorStop(1, night ? 'rgba(20,20,60,0.5)' : 'rgba(30,60,90,0.25)');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.globalCompositeOperation = 'source-over';
  const v = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.42, VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.95);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, night ? 'rgba(0,0,0,0.55)' : 'rgba(0,10,30,0.32)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}

// The runner: a scarf, a body that leans into its run, legs that cycle, arms that swing,
// squash on landing and stretch at the top of a jump.
function drawPlayer(ctx: CanvasRenderingContext2D, state: RunState, time: number) {
  const p = state.player;
  const cx = p.x + PLAYER_W / 2;
  const feet = p.y + PLAYER_H;
  const moving = Math.abs(p.vx) > 1;
  const grounded = p.onGround;

  // Shadow on the ground under the player, fainter while airborne.
  ctx.fillStyle = `rgba(0,0,0,${grounded ? 0.35 : 0.15})`;
  ctx.beginPath();
  ctx.ellipse(cx, feet + 0.8, grounded ? 7 : 5, 1.8, 0, 0, Math.PI * 2);
  ctx.fill();

  const runPhase = time * 14;
  const airborne = !grounded;
  let sx = 1, sy = 1;
  if (airborne) { sy = p.vy < 0 ? 1.1 : 0.94; sx = 1 / sy; }
  else if (moving) { sy = 1 - Math.abs(Math.sin(runPhase)) * 0.05; sx = 1 / sy; }
  const w = PLAYER_W * sx, h = PLAYER_H * sy;
  const x = cx - w / 2, y = feet - h;
  const lean = airborne ? (p.vy < 0 ? 0.12 : -0.06) : moving ? 0.1 : 0;
  const dir = p.facing;

  // Scarf: a ribbon that trails behind the run and flutters.
  const scarfLen = moving || airborne ? 12 : 7;
  ctx.strokeStyle = '#e2585f';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const sx0 = cx - dir * 2, sy0 = y + 6;
  ctx.moveTo(sx0, sy0);
  const flutter = Math.sin(time * 12) * (moving ? 2.2 : 0.8);
  ctx.quadraticCurveTo(sx0 - dir * scarfLen * 0.6, sy0 + 2 + flutter, sx0 - dir * scarfLen, sy0 + 5 - flutter * 0.5);
  ctx.stroke();

  ctx.save();
  ctx.translate(cx, feet);
  ctx.rotate(lean * dir);
  ctx.translate(-cx, -feet);

  // Legs.
  const swing = moving && grounded ? Math.sin(runPhase) * 3.2 : airborne ? (p.vy < 0 ? 2 : -1) : 0;
  ctx.strokeStyle = '#1e3a8a';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(cx - 2, y + h - 6);
  ctx.lineTo(cx - 2 + swing, feet);
  ctx.moveTo(cx + 2, y + h - 6);
  ctx.lineTo(cx + 2 - swing, feet);
  ctx.stroke();

  // Body.
  const body = ctx.createLinearGradient(x, y, x + w, y + h);
  body.addColorStop(0, '#eef4ff');
  body.addColorStop(0.55, '#c9d8f5');
  body.addColorStop(1, '#7d9bd6');
  ctx.fillStyle = body;
  rr(ctx, x, y, w, h - 2, 4.5);
  ctx.fill();
  ctx.strokeStyle = '#2a4f9e';
  ctx.lineWidth = 1.1;
  rr(ctx, x, y, w, h - 2, 4.5);
  ctx.stroke();
  // A lit rim on the leading edge.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + (dir === 1 ? w - 2 : 2), y + 3);
  ctx.lineTo(x + (dir === 1 ? w - 2 : 2), y + h - 5);
  ctx.stroke();

  // Arm swinging.
  const arm = moving && grounded ? -Math.sin(runPhase) * 3 : airborne ? -2.5 : 0;
  ctx.strokeStyle = '#8fb0e8';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx + dir * 2, y + 6);
  ctx.lineTo(cx + dir * 2 + arm, y + 11);
  ctx.stroke();

  // Eyes.
  const ex = dir === 1 ? x + w - 5.5 : x + 2.5;
  ctx.fillStyle = '#0e1626';
  ctx.fillRect(ex, y + 4, 3, 3.2);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillRect(ex + (dir === 1 ? 1.6 : 0.3), y + 4.3, 1, 1);
  ctx.restore();
}
