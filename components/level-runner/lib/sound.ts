// Tiny synthesized sound effects — no audio files. The context is created on the first user
// gesture (browsers refuse one before that) and every sound is a short, enveloped oscillator.

type Ctx = AudioContext;

let ctx: Ctx | null = null;
let muted = false;

export function unlockAudio() {
  if (ctx) { if (ctx.state === 'suspended') void ctx.resume(); return; }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
}

export function setMuted(m: boolean) {
  muted = m;
}

export function isMuted() {
  return muted;
}

function tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export const sfx = {
  jump() { tone(320, 0.16, 'square', 0.06, 620); },
  coin() { tone(980, 0.09, 'triangle', 0.08); setTimeout(() => tone(1480, 0.12, 'triangle', 0.06), 55); },
  stomp() { tone(180, 0.12, 'sawtooth', 0.07, 90); },
  death() { tone(220, 0.35, 'sawtooth', 0.08, 60); },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.07), i * 110));
  },
};
