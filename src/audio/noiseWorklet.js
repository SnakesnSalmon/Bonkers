/**
 * AudioWorklet: endless white noise for the falling whoosh. Every sample is
 * new (a looped buffer would repeat audibly in a long fall). Seeded xorshift32,
 * never Math.random(). Loaded by audio.js with audioWorklet.addModule().
 */
class NoiseProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.state = options?.processorOptions?.seed >>> 0 || 0x5eed;
  }

  process(inputs, outputs) {
    let s = this.state;
    for (const channel of outputs[0]) {
      for (let i = 0; i < channel.length; i++) {
        s = (s ^ (s << 13)) >>> 0;
        s = (s ^ (s >>> 17)) >>> 0;
        s = (s ^ (s << 5)) >>> 0;
        channel[i] = (s / 4294967296) * 2 - 1;
      }
    }
    this.state = s;
    return true; // keep running (the whoosh's volume decides what is heard)
  }
}

registerProcessor('bonkers-noise', NoiseProcessor);
