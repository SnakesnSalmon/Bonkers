/**
 * Sound effects, synthesized with Web Audio (no sound files): short tones and
 * noise bursts with envelopes. Presentation only. Uses the AudioManager's
 * context and master volume (so the Sound setting and volume apply), at
 * SFX_VOLUME. Noise comes from the seeded Rng, never Math.random().
 */
import { CONFIG as C } from '../config.js';
import { Rng } from '../core/rng.js';

const NOISE_SEED = 0xb0b;

export class Sfx {
  /** @param {import('./audio.js').AudioManager} audio */
  constructor(audio) {
    this.audio = audio;
    this.noise = null;
  }

  get ctx() {
    const ctx = this.audio.ctx;
    return ctx && ctx.state === 'running' && C.audio.AUDIO_ENABLED && C.audio.SFX_ENABLED ? ctx : null;
  }

  noiseBuffer(ctx) {
    if (!this.noise) {
      const n = Math.round(ctx.sampleRate * 0.5);
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = buf.getChannelData(0);
      const rng = new Rng(NOISE_SEED);
      for (let i = 0; i < n; i++) d[i] = rng.next() * 2 - 1;
      this.noise = buf;
    }
    return this.noise;
  }

  /** A gain node with an attack/decay envelope, connected to the master. */
  env(ctx, peak, attack, decay, when = 0) {
    const g = ctx.createGain();
    const t = ctx.currentTime + when;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * C.audio.SFX_VOLUME), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    g.connect(this.audio.master);
    return { g, t, end: t + attack + decay + 0.02 };
  }

  tone(type, f0, f1, peak, attack, decay, when = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const { g, t, end } = this.env(ctx, peak, attack, decay, when);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    o.connect(g);
    o.start(t);
    o.stop(end);
  }

  burst(filterType, freq, q, peak, attack, decay, f1 = freq) {
    const ctx = this.ctx;
    if (!ctx) return;
    const { g, t, end } = this.env(ctx, peak, attack, decay);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    src.connect(f).connect(g);
    src.start(t);
    src.stop(end);
  }

  /** Play the sound for one presentation event (see ui/events.js). */
  play(type, strength = 1) {
    switch (type) {
      case 'jump':
        return this.tone('sine', 260, 520, 0.18, 0.01, 0.12);
      case 'land':
        if (strength < 0.15) return;
        this.burst('lowpass', 900 + 1500 * strength, 0.7, 0.15 + 0.5 * strength, 0.005, 0.08 + 0.18 * strength, 200);
        return this.tone('sine', 110, 50, 0.15 + 0.35 * strength, 0.005, 0.12 + 0.15 * strength);
      case 'death':
        this.burst('lowpass', 2500, 0.8, 0.7, 0.005, 0.45, 150);
        return this.tone('sawtooth', 320, 50, 0.25, 0.01, 0.45);
      case 'goal':
        [523, 659, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, 0.22, 0.01, 0.35, i * 0.09));
        return;
      case 'perk':
        this.tone('triangle', 660, 660, 0.2, 0.01, 0.18);
        return this.tone('triangle', 990, 990, 0.18, 0.01, 0.3, 0.08);
      case 'place':
        return this.tone('square', 330, 300, 0.12, 0.005, 0.1);
      case 'rope':
        return this.burst('bandpass', 900, 4, 0.35, 0.01, 0.15, 3200);
      case 'ropeMiss':
        return this.tone('sine', 300, 180, 0.12, 0.01, 0.12);
      case 'checkpoint':
        return this.tone('triangle', 880, 1320, 0.2, 0.01, 0.25);
      case 'respawn':
        return this.tone('sine', 440, 880, 0.2, 0.01, 0.3);
      case 'pound':
        return this.tone('sawtooth', 400, 80, 0.2, 0.01, 0.2);
      case 'brake':
        return this.burst('bandpass', 600, 1.5, 0.3, 0.01, 0.25, 250);
      default:
    }
  }
}
