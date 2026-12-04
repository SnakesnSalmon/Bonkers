/**
 * Game audio (Web Audio API, no sound files). Presentation only: nothing here
 * affects the simulation.
 *
 * Whoosh: endless noise (audio/noiseWorklet.js; never a loop, so a long fall
 * doesn't repeat itself) -> band-pass filter -> flutter (LFO on the volume) ->
 * volume -> master. Browsers without AudioWorklet get a looped noise buffer. As the ball falls faster than DANGER_WARNING_RATIO of the
 * lethal impact speed, the whoosh fades in, its pitch rises and the flutter
 * speeds up, reaching full strength at DANGER_FULL_RATIO.
 *
 * Browsers only allow sound after a user gesture, so the audio context is
 * created on the first key press / pointer press.
 */
import { CONFIG as C } from '../config.js';
import { Rng } from '../core/rng.js';

const NOISE_SECONDS = 2; // length of the looped noise buffer (only without AudioWorklet)
const NOISE_SEED = 0x5eed; // noise samples come from the seeded Rng, never Math.random()

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.level = -1;
    const unlock = () => this.unlock();
    window.addEventListener('keydown', unlock, { capture: true });
    window.addEventListener('pointerdown', unlock, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else this.ctx.resume();
    });
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return; // no audio support: play silently
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    this.buildWhoosh();
  }

  /** Endless noise into `dest`: the worklet, or (no AudioWorklet support) a looped buffer. */
  async startNoise(dest) {
    const ctx = this.ctx;
    try {
      await ctx.audioWorklet.addModule(new URL('./noiseWorklet.js', import.meta.url).href);
      const node = new AudioWorkletNode(ctx, 'bonkers-noise', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { seed: NOISE_SEED } });
      node.connect(dest);
      return;
    } catch {
      // no AudioWorklet (old browser, or not a secure page): fall back to a loop
    }
    const length = Math.round(ctx.sampleRate * NOISE_SECONDS);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    const rng = new Rng(NOISE_SEED);
    for (let i = 0; i < length; i++) data[i] = rng.next() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    noise.connect(dest);
    noise.start();
  }

  buildWhoosh() {
    const ctx = this.ctx;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';

    // Flutter: volume = 1 + lfo * depth.
    const flutter = ctx.createGain();
    flutter.gain.value = 1;
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0;
    lfo.connect(lfoDepth).connect(flutter.gain);

    const volume = ctx.createGain();
    volume.gain.value = 0;

    filter.connect(flutter).connect(volume).connect(this.master);
    this.startNoise(filter);
    lfo.start();
    this.whoosh = { filter, lfo, lfoDepth, volume };
  }

  /**
   * Call once per rendered frame.
   * @param {number} danger 0..1 from dangerLevel()
   */
  update(danger) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const A = C.audio;
    const t = this.ctx.currentTime;
    const tc = Math.max(0.001, A.WHOOSH_RESPONSE);
    const masterTarget = A.AUDIO_ENABLED ? A.MASTER_VOLUME : 0;
    if (masterTarget !== this.masterTarget) {
      this.masterTarget = masterTarget;
      this.master.gain.setTargetAtTime(masterTarget, t, 0.05);
    }

    const level = Math.round(danger * 200) / 200; // skip automation updates for invisible changes
    if (level === this.level) return;
    this.level = level;
    const w = this.whoosh;
    const lerp = (a, b) => a + (b - a) * level;
    // Squared so the fade-in starts gently (loudness is perceived roughly logarithmically).
    w.volume.gain.setTargetAtTime(A.WHOOSH_VOLUME * level * level, t, tc);
    w.filter.frequency.setTargetAtTime(lerp(A.WHOOSH_FREQ_MIN, A.WHOOSH_FREQ_MAX), t, tc);
    w.filter.Q.setTargetAtTime(A.WHOOSH_Q, t, tc);
    w.lfo.frequency.setTargetAtTime(lerp(A.WHOOSH_FLUTTER_RATE_MIN, A.WHOOSH_FLUTTER_RATE_MAX), t, tc);
    w.lfoDepth.gain.setTargetAtTime(A.WHOOSH_FLUTTER_DEPTH * level, t, tc);
  }
}
