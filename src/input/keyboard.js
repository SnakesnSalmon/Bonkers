/**
 * Keyboard input source.
 *   A/D or ←/→  move          Space/W/↑  jump (hold = higher)
 *   S/↓         ground pound  E/Shift    use item
 *   Q           air brake     R          restart
 *   1/2/3       choose perk
 * Uses KeyboardEvent.code so bindings follow physical key positions.
 */
import { InputSource } from './input.js';

const KEY_BINDINGS = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'jump',
  KeyW: 'jump',
  ArrowUp: 'jump',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyE: 'item',
  ShiftLeft: 'item',
  ShiftRight: 'item',
  KeyQ: 'brake',
  KeyR: 'restart',
  Digit1: 'perk1',
  Digit2: 'perk2',
  Digit3: 'perk3',
};

export class KeyboardSource extends InputSource {
  constructor(target = window) {
    super();
    target.addEventListener('keydown', (e) => this.onKey(e, true));
    target.addEventListener('keyup', (e) => this.onKey(e, false));
    // Losing focus would otherwise leave keys stuck down.
    window.addEventListener('blur', () => this.releaseAll());
  }

  onKey(e, down) {
    if (isTypingTarget(e.target)) return;
    const action = KEY_BINDINGS[e.code];
    if (!action) return;
    e.preventDefault(); // no page scrolling on arrows/space
    if (down) {
      if (e.repeat) return;
      this.press(action, e.code);
    } else {
      this.release(action, e.code);
    }
  }
}

function isTypingTarget(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}
