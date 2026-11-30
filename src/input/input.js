/**
 * Input: merges keyboard and touch sources into one InputFrame per fixed tick.
 *
 * Gameplay only ever sees InputFrames, sampled once per physics tick. That
 * makes runs reproducible from (seed, per-tick input log), which Milestone 7
 * uses for run recording/replay. A press shorter than one tick is latched so
 * it still shows up in the next frame.
 *
 * Meta actions (restart, perk choice, ...) are delivered separately as
 * one-shot events, also sampled per tick.
 */

/** Gameplay actions held per tick. */
export const ACTIONS = ['left', 'right', 'jump', 'down', 'item', 'brake'];
/** One-shot meta actions. */
export const META_ACTIONS = ['restart', 'perk1', 'perk2', 'perk3'];

/**
 * @typedef {{left:boolean, right:boolean, jump:boolean, down:boolean, item:boolean, brake:boolean}} InputFrame
 */

/** @returns {InputFrame} */
export function emptyFrame() {
  return { left: false, right: false, jump: false, down: false, item: false, brake: false };
}

/**
 * Base class for input sources. Subclasses call press()/release() with an
 * action name and a "control id" (a key code, a pointer id...), so two
 * controls mapped to the same action don't cancel each other.
 */
export class InputSource {
  constructor() {
    this.held = new Map(); // action -> Set of control ids
    this.latched = new Set(); // actions pressed since the last sample
    this.meta = new Set(); // meta actions triggered since the last sample
  }

  press(action, controlId) {
    if (META_ACTIONS.includes(action)) {
      this.meta.add(action);
      return;
    }
    let set = this.held.get(action);
    if (!set) this.held.set(action, (set = new Set()));
    set.add(controlId);
    this.latched.add(action);
  }

  release(action, controlId) {
    this.held.get(action)?.delete(controlId);
  }

  releaseAll() {
    this.held.clear();
  }

  isHeld(action) {
    const set = this.held.get(action);
    return !!set && set.size > 0;
  }
}

export class InputManager {
  constructor() {
    /** @type {InputSource[]} */
    this.sources = [];
    this.enabled = true;
  }

  addSource(source) {
    this.sources.push(source);
    return source;
  }

  /** Sample one tick: held state OR latched presses, then clear latches. */
  sample() {
    const frame = emptyFrame();
    const meta = new Set();
    for (const src of this.sources) {
      if (this.enabled) {
        for (const a of ACTIONS) if (src.isHeld(a) || src.latched.has(a)) frame[a] = true;
        for (const m of src.meta) meta.add(m);
      }
      src.latched.clear();
      src.meta.clear();
    }
    return { frame, meta };
  }

  releaseAll() {
    for (const src of this.sources) src.releaseAll();
  }
}
