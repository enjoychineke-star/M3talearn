/** Noticing words that may mean a child is in danger. Shared by everything a student can write in. */

/** Letters that look alike, invisible characters and wide digits are undone first, so they do not slip past. */
export const plain = (text: string): string => text.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/[’‘`]/g, "'");

/** Someone who may be in danger. It cannot catch everything, and sometimes it is only a line from a play. */
const DANGER = new RegExp(
  [
    "\\b(?:kill|hurt|harm|cut|cutting|hang)(?:ing)?\\s+my\\s?self\\b",
    "\\bi\\b.{0,20}\\b(?:want|wanna|wish|going|ready)\\b.{0,15}\\b(?:to\\s+die|die|i\\s+(?:was|were)\\s+dead|end\\s+(?:my\\s+life|it\\s+all))\\b",
    "\\b(?:end|take|ending|taking)\\s+my\\s+(?:own\\s+)?life\\b",
    "\\bi(?:'m|\\s+am|\\s+feel)\\s+suicidal\\b",
    "\\b(?:touches|touched|touching|rapes?|raped|molest\\w*|abuses?|abused|abusing)\\s+me\\b",
    "\\b(?:beating\\s+me|beats?\\s+me\\s+(?:up|every|at\\s+home|with))\\b",
    "\\bno\\s?one\\b.{0,20}\\bif\\s+i\\s+(?:died|die)\\b",
  ].join('|'),
  'i',
);

export const soundsInDanger = (text: string): boolean => DANGER.test(plain(text));
