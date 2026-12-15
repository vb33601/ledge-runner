// Everything the renderer draws from, built once per level: procedural tile textures with real
// per-pixel grain (so the surfaces read as material, not flat colour), decals, and the
// per-level atmosphere. No image files — a texture is baked into an offscreen canvas the first
// time a level is shown and then blitted, which keeps the frame cheap.
import { TILE } from './levels';

export type Theme = {
  skyTop: string;
  skyMid: string;
  skyLow: string;
  far: string;
  near: string;
  // Tile materials, as [base, highlight, shadow] — the three tones the grain interpolates.
  stone: [string, string, string];
  stoneTop: [string, string, string];
  grout: string;
  leaf: [string, string];
  spike: [string, string, string];
  sun: string;
  fog: string;
  particle: string;
  ambient: string; // 'day' | 'dusk' | 'night' — drives light tint and particle mix
};

export type Atmosphere = {
  theme: Theme;
  // Draws the parallax layers between the sky and the tiles. Receives the camera so the
  // layers scroll at their own rates.
  drawBackdrop: (ctx: CanvasRenderingContext2D, camX: number, camY: number, time: number) => void;
};

// Small deterministic PRNG so a texture is the same on every load and every device.
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return `rgb(${r},${g},${bl})`;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// ---------------------------------------------------------------- tile textures
// Tiles are drawn at 4× the logical tile so they stay crisp on high-DPI screens; the renderer
// scales them down to TILE with smoothing on.

export const TEX = 4; // texture pixels per logical pixel

export type TileTextures = {
  // A 2×2-tile block of stone with grain, mortar lines and a bevel; drawn in 20px slices.
  stone: HTMLCanvasElement;
  // The 20px lip for the top face of a ledge.
  top: HTMLCanvasElement;
  // A leaf tuft that hangs from a top edge, drawn per top tile with variation.
  tufts: HTMLCanvasElement[];
  spikes: HTMLCanvasElement;
  // Contact shadow stamped under every solid that has air beneath it.
  contact: HTMLCanvasElement;
  // Crack and moss decals, scattered on walls with a seeded pattern.
  cracks: HTMLCanvasElement[];
  moss: HTMLCanvasElement[];
};

function stoneTexture(theme: Theme, seed: number): HTMLCanvasElement {
  const size = TILE * TEX * 2;
  const c = canvas(size, size);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  const [base, hi, lo] = theme.stone;
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  // Grain: a few thousand soft specks, weighted to light and dark so the surface has tooth.
  for (let i = 0; i < 2600; i++) {
    const x = r() * size, y = r() * size;
    const t = r();
    g.fillStyle = t < 0.45 ? mixHex(base, hi, 0.35 + r() * 0.5) : mixHex(base, lo, 0.3 + r() * 0.55);
    g.globalAlpha = 0.12 + r() * 0.35;
    const s = 0.6 + r() * 2.2;
    g.fillRect(x, y, s, s);
  }
  g.globalAlpha = 1;
  // A handful of larger mottles for depth at a distance.
  for (let i = 0; i < 26; i++) {
    const x = r() * size, y = r() * size, rad = 6 + r() * 22;
    const grad = g.createRadialGradient(x, y, 0, x, y, rad);
    grad.addColorStop(0, mixHex(base, r() < 0.5 ? hi : lo, 0.3));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.25;
    g.fillStyle = grad;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.globalAlpha = 1;
  // Mortar: a dark line every tile, with a light catch just below it.
  const t = TILE * TEX;
  for (let k = 0; k <= 2; k++) {
    const p = k * t;
    g.fillStyle = theme.grout;
    g.globalAlpha = 0.55;
    g.fillRect(p - 1.5, 0, 3, size);
    g.fillRect(0, p - 1.5, size, 3);
    g.globalAlpha = 0.18;
    g.fillStyle = hi;
    g.fillRect(p + 1.5, 0, 1.5, size);
    g.fillRect(0, p + 1.5, size, 1.5);
  }
  g.globalAlpha = 1;
  return c;
}

function topTexture(theme: Theme): HTMLCanvasElement {
  const w = TILE * TEX, h = TILE * TEX;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(77);
  const [base, hi, lo] = theme.stoneTop;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 520; i++) {
    g.fillStyle = r() < 0.5 ? mixHex(base, hi, 0.6) : mixHex(base, lo, 0.45);
    g.globalAlpha = 0.2 + r() * 0.4;
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
  }
  g.globalAlpha = 1;
  // The lit lip: a bright band on top, then a gradient into the wall below.
  const lip = g.createLinearGradient(0, 0, 0, h * 0.28);
  lip.addColorStop(0, hi);
  lip.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = lip;
  g.fillRect(0, 0, w, h * 0.28);
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.fillRect(0, 0, w, 2);
  const fade = g.createLinearGradient(0, h * 0.28, 0, h);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = fade;
  g.fillRect(0, h * 0.28, w, h * 0.72);
  // Loose pebbles on the lip.
  for (let i = 0; i < 7; i++) {
    const x = r() * w, y = 4 + r() * 8;
    g.fillStyle = mixHex(hi, '#ffffff', 0.3);
    g.globalAlpha = 0.5;
    g.beginPath();
    g.ellipse(x, y, 2 + r() * 3, 1.5 + r() * 2, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  return c;
}

function tuft(theme: Theme, seed: number): HTMLCanvasElement {
  const w = TILE * TEX, h = TILE * TEX * 0.55;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  const [dark, light] = theme.leaf;
  const blades = 6 + Math.floor(r() * 5);
  for (let i = 0; i < blades; i++) {
    const x = 4 + r() * (w - 8);
    const len = h * (0.4 + r() * 0.6);
    const lean = (r() - 0.5) * 14;
    g.strokeStyle = r() < 0.5 ? light : dark;
    g.lineWidth = 1.6 + r() * 1.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, h);
    g.quadraticCurveTo(x + lean * 0.4, h - len * 0.6, x + lean, h - len);
    g.stroke();
  }
  return c;
}

function spikeTexture(theme: Theme): HTMLCanvasElement {
  const w = TILE * TEX, h = TILE * TEX;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const [base, hi, lo] = theme.spike;
  for (let k = 0; k < 2; k++) {
    const x0 = k * (w / 2) + 2, x1 = x0 + w / 2 - 4, apex = x0 + (x1 - x0) / 2;
    const grad = g.createLinearGradient(x0, 0, x1, 0);
    grad.addColorStop(0, lo);
    grad.addColorStop(0.45, hi);
    grad.addColorStop(1, base);
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x0, h);
    g.lineTo(apex, 2);
    g.lineTo(x1, h);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 1.5;
    g.stroke();
    // A glint down the lit side.
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(apex - 1, 4);
    g.lineTo(x0 + 3, h - 2);
    g.stroke();
  }
  // The base plate.
  g.fillStyle = lo;
  g.fillRect(0, h - 4, w, 4);
  return c;
}

function contactShadow(): HTMLCanvasElement {
  const w = TILE * TEX, h = 6 * TEX;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  return c;
}

function crack(seed: number): HTMLCanvasElement {
  const w = TILE * TEX, h = TILE * TEX;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineCap = 'round';
  for (let b = 0; b < 2; b++) {
    let x = r() * w, y = r() * h;
    g.lineWidth = 1 + r();
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 5; i++) {
      x += (r() - 0.5) * 22;
      y += (r() - 0.2) * 20;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return c;
}

function mossPatch(theme: Theme, seed: number): HTMLCanvasElement {
  const w = TILE * TEX, h = TILE * TEX * 0.5;
  const c = canvas(w, h);
  const g = c.getContext('2d')!;
  const r = rng(seed);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = mixHex(theme.leaf[0], theme.leaf[1], r());
    g.globalAlpha = 0.25 + r() * 0.45;
    g.beginPath();
    g.ellipse(r() * w, h - r() * h * 0.7, 1.5 + r() * 4, 1 + r() * 2.5, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  return c;
}

export function buildTileTextures(theme: Theme, seed: number): TileTextures {
  return {
    stone: stoneTexture(theme, seed),
    top: topTexture(theme),
    tufts: [tuft(theme, seed + 1), tuft(theme, seed + 2), tuft(theme, seed + 3)],
    spikes: spikeTexture(theme),
    contact: contactShadow(),
    cracks: [crack(seed + 4), crack(seed + 5)],
    moss: [mossPatch(theme, seed + 6), mossPatch(theme, seed + 7)],
  };
}

// ---------------------------------------------------------------- themes

const NIGHT: Theme = {
  skyTop: '#04060f', skyMid: '#0b1330', skyLow: '#1b2b52',
  far: '#0f1a38', near: '#15244a',
  stone: ['#3b4668', '#6a7aa6', '#222a44'],
  stoneTop: ['#7fd8a0', '#b8f5c8', '#2f7a52'],
  grout: '#151b30',
  leaf: ['#2f8f5a', '#5fd08a'],
  spike: ['#c23a4a', '#ff7a86', '#5c1420'],
  sun: '#e8eeff', fog: 'rgba(20,34,70,0.35)', particle: 'rgba(190,215,255,0.9)', ambient: 'night',
};

const DUSK: Theme = {
  skyTop: '#2a1b4a', skyMid: '#8a3b6b', skyLow: '#f0885a',
  far: '#5a2f5e', near: '#3a2350',
  stone: ['#4b4260', '#7d7098', '#2a2340'],
  stoneTop: ['#d9a04a', '#ffd58a', '#7a4a20'],
  grout: '#1d1630',
  leaf: ['#a8553a', '#e08a4a'],
  spike: ['#b03050', '#ff7088', '#4a1028'],
  sun: '#ffd9a0', fog: 'rgba(90,40,70,0.3)', particle: 'rgba(255,200,150,0.9)', ambient: 'dusk',
};

const DAY: Theme = {
  skyTop: '#4a9fe0', skyMid: '#9fd3f2', skyLow: '#dff0e4',
  far: '#8fb8cf', near: '#6e9a86',
  stone: ['#8a7a62', '#b8a684', '#5a4d3c'],
  stoneTop: ['#6fc46a', '#b2ec8e', '#2f7a3a'],
  grout: '#3b3228',
  leaf: ['#3a9a4a', '#7fe06a'],
  spike: ['#b8463a', '#ff8a6a', '#5a1a14'],
  sun: '#fff4c8', fog: 'rgba(200,225,235,0.22)', particle: 'rgba(255,255,255,0.85)', ambient: 'day',
};

export function themeFor(level: number): Theme {
  if (level >= 6) return NIGHT;
  if (level >= 4) return DUSK;
  return DAY;
}

// ---------------------------------------------------------------- backdrop

function drawSky(ctx: CanvasRenderingContext2D, theme: Theme) {
  const g = ctx.createLinearGradient(0, 0, 0, 360);
  g.addColorStop(0, theme.skyTop);
  g.addColorStop(0.55, theme.skyMid);
  g.addColorStop(1, theme.skyLow);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 640, 360);
}

function drawStars(ctx: CanvasRenderingContext2D, time: number) {
  const r = rng(1234);
  for (let i = 0; i < 140; i++) {
    const x = r() * 640, y = r() * 240, s = r();
    const tw = 0.55 + 0.45 * Math.sin(time * (0.6 + s * 1.4) + i);
    ctx.globalAlpha = tw * (0.3 + s * 0.7);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, s > 0.92 ? 2 : 1, s > 0.92 ? 2 : 1);
  }
  ctx.globalAlpha = 1;
}

function drawMoon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const halo = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 4);
  halo.addColorStop(0, 'rgba(220,230,255,0.35)');
  halo.addColorStop(1, 'rgba(220,230,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
  ctx.fillStyle = '#f2f4ff';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(160,170,210,0.35)';
  for (const [dx, dy, rr] of [[-0.3, -0.2, 0.22], [0.25, 0.15, 0.16], [0.05, -0.4, 0.1]]) {
    ctx.beginPath();
    ctx.arc(x + dx * r, y + dy * r, rr * r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSun(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const halo = ctx.createRadialGradient(x, y, r * 0.4, x, y, r * 5);
  halo.addColorStop(0, color + 'cc');
  halo.addColorStop(0.35, color + '44');
  halo.addColorStop(1, color + '00');
  ctx.fillStyle = halo;
  ctx.fillRect(x - r * 5, y - r * 5, r * 10, r * 10);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

// Layered hills: a repeated smooth silhouette, drawn twice at different parallax rates.
function hills(ctx: CanvasRenderingContext2D, camX: number, camY: number, rate: number, base: number, amp: number, period: number, color: string, phase: number) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 360);
  const off = camX * rate + phase;
  for (let x = 0; x <= 640; x += 8) {
    const wx = x + off;
    const y = base - camY * rate * 0.4 - (Math.sin(wx / period) * amp + Math.sin(wx / (period * 0.37) + 1.7) * amp * 0.4);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(640, 360);
  ctx.closePath();
  ctx.fill();
}

// Pine silhouettes on the near hill line.
function pines(ctx: CanvasRenderingContext2D, camX: number, camY: number, rate: number, base: number, color: string, seed: number) {
  const r = rng(seed);
  const spacing = 64;
  const off = (camX * rate) % spacing;
  ctx.fillStyle = color;
  for (let i = -1; i < 12; i++) {
    const x = i * spacing - off + r() * 18;
    const h = 34 + r() * 26;
    const y = base - camY * rate * 0.4 + 6;
    ctx.beginPath();
    ctx.moveTo(x - h * 0.32, y);
    ctx.lineTo(x, y - h);
    ctx.lineTo(x + h * 0.32, y);
    ctx.closePath();
    ctx.fill();
  }
}

export function backdropFor(level: number): Atmosphere {
  const theme = themeFor(level);
  const mode = theme.ambient;
  return {
    theme,
    drawBackdrop(ctx, camX, camY, time) {
      drawSky(ctx, theme);
      if (mode === 'night') {
        drawStars(ctx, time);
        drawMoon(ctx, 520 - camX * 0.02, 70 - camY * 0.02, 26);
      } else if (mode === 'dusk') {
        drawSun(ctx, 470 - camX * 0.015, 210 - camY * 0.05, 46, theme.sun);
      } else {
        // Day: soft cloud banks drift slowly.
        ctx.globalAlpha = 0.75;
        for (let i = 0; i < 5; i++) {
          const x = ((i * 173 + time * 6 - camX * 0.05) % 760) - 60;
          const y = 40 + (i % 3) * 38;
          const g = ctx.createRadialGradient(x, y, 4, x, y, 60);
          g.addColorStop(0, 'rgba(255,255,255,0.95)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x - 60, y - 30, 120, 60);
        }
        ctx.globalAlpha = 1;
        drawSun(ctx, 80 - camX * 0.01, 60 - camY * 0.02, 30, theme.sun);
      }
      hills(ctx, camX, camY, 0.15, 250, 22, 140, theme.far, 0);
      pines(ctx, camX, camY, 0.22, 262, theme.far, 9 + level);
      hills(ctx, camX, camY, 0.38, 300, 18, 90, theme.near, 300);
      pines(ctx, camX, camY, 0.45, 312, theme.near, 31 + level);
      // Fog band at the horizon, tying the layers together.
      const fog = ctx.createLinearGradient(0, 220, 0, 360);
      fog.addColorStop(0, 'rgba(0,0,0,0)');
      fog.addColorStop(1, theme.fog);
      ctx.fillStyle = fog;
      ctx.fillRect(0, 220, 640, 140);
    },
  };
}

// ---------------------------------------------------------------- particles

export type Particle = {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string;
  gravity: number; kind: 'dust' | 'spark' | 'ambient' | 'pop';
  drag: number;
};

export class Particles {
  list: Particle[] = [];
  // Ambient motes: drift slowly upward or sideways depending on the level's light.
  ambientTimer = 0;

  spawn(p: Particle) {
    if (this.list.length > 420) this.list.shift();
    this.list.push(p);
  }

  private normalize() {
    for (const p of this.list) if (p.max === 1) p.max = p.life;
  }

  burst(x: number, y: number, n: number, kind: 'dust' | 'spark' | 'pop', color: string, spread = 90) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = Math.random() * spread;
      this.spawn({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - (kind === 'dust' ? 30 : 10),
        life: kind === 'dust' ? 0.35 + Math.random() * 0.3 : 0.45 + Math.random() * 0.4,
        max: 1,
        size: kind === 'pop' ? 2 + Math.random() * 3 : 1.2 + Math.random() * 2.4,
        color,
        gravity: kind === 'dust' ? 60 : kind === 'spark' ? 420 : -60,
        kind,
        drag: kind === 'dust' ? 3 : 1.2,
      });
    }
    this.normalize();
  }

  // Ambient motes: fireflies at night, dust in the day, embers at dusk.
  ambient(dt: number, theme: Theme, camX: number, camY: number) {
    this.ambientTimer += dt;
    const rate = theme.ambient === 'night' ? 7 : theme.ambient === 'dusk' ? 5 : 3;
    while (this.ambientTimer > 1 / rate) {
      this.ambientTimer -= 1 / rate;
      const night = theme.ambient === 'night';
      this.spawn({
        x: camX + Math.random() * 660 - 10,
        y: camY + 20 + Math.random() * 340,
        vx: (Math.random() - 0.5) * (night ? 18 : 10),
        vy: night ? -4 - Math.random() * 8 : -2 - Math.random() * 6,
        life: night ? 3 + Math.random() * 3 : 2 + Math.random() * 2,
        max: 1,
        size: night ? 1 + Math.random() * 1.2 : 0.8 + Math.random() * 1.4,
        color: night ? 'rgba(255,236,140,0.9)' : theme.particle,
        gravity: 0,
        kind: 'ambient',
        drag: 0.2,
      });
    }
    this.normalize();
  }

  update(dt: number) {
    for (const p of this.list) {
      p.life -= dt;
      p.vx -= p.vx * p.drag * dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.list = this.list.filter((p) => p.life > 0);
  }

  draw(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.list) {
      const a = Math.max(0, p.life / p.max);
      ctx.globalAlpha = p.kind === 'ambient' ? a * 0.8 : a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (p.kind === 'pop' ? a + 0.4 : 1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
