/**
 * The word filter, the same rule as the party chat's (server/partyRoom.mjs)
 * and the online levels database's (supabase/schema.sql): CHAT_FILTER_WORDS
 * as whole words, with common endings ("dickens" is fine, "fucking" isn't).
 */
import { CONFIG as C } from '../config.js';

const ENDINGS = '(?:s|es|ed|er|ers|ing|y)?';

function pattern() {
  const words = C.party.CHAT_FILTER_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`\\b(?:${words.join('|')})${ENDINGS}\\b`, 'gi');
}

/** Does the text contain a filtered word? */
export function hasBadWord(text) {
  return pattern().test(String(text ?? ''));
}
