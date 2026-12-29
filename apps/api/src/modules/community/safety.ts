/**
 * What may not be written where children read. Contact details are refused so that nobody is drawn away to a place
 * without moderation. It cannot catch everything: reports, blocking and admins are there for the rest.
 */
export type Verdict = { readonly ok: true } | { readonly ok: false; readonly message: string } | { readonly ok: 'hold' };

const refuse = (message: string): Verdict => ({ ok: false, message });

/** Letters that look alike, invisible characters and wide digits are undone first, so they do not slip past. */
const plain = (text: string): string => text.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/[’‘`]/g, "'");

// A full stop without a space after it ("force.Net") is not a link, so words like that need a slash.
// Nigerian mobile numbers, however they are spaced, and any number written with a country code.
const PHONE = /(?<![\d.])(?:(?:\+|00)?234[\s().-]*0?|0)[\s()-]*[789](?:[\s().-]*\d){9}(?!\d)|(?<![\d\w])\+\d(?:[\s().-]*\d){9,13}(?!\d)/;
const EMAIL = /[\w.+-]+\s*(?:@|\(at\)|\[at\])\s*[\w-]+\s*(?:\.|\(dot\)|\[dot\])\s*[a-z]{2,}/i;
const LINK = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:(?:com|org|ng|gg|ly|io|xyz)\b|(?:me|net|co|link|app|live|tv|info|site|online)\/)/i;
const HANDLE = /(?:^|[\s(:])@[a-z_][\w.]{2,}/i;
const APPS = 'whats\\s?app|watsapp|telegram|snap\\s?chat|snap|instagram|insta|ig|facebook|fb|tik\\s?tok|discord|messenger|twitter';
const MEET = new RegExp(
  [
    `\\b(?:add|dm|text|call|message|chat|follow|inbox|find|reach)\\s+(?:with\\s+)?(?:me|us)\\b.{0,25}\\b(?:${APPS}|dm|phone)\\b`,
    `\\b(?:my|your|ur)\\s+(?:${APPS}|phone\\s+number|home\\s+address)\\b`,
    `\\b(?:send|give)\\s+(?:me\\s+)?(?:your|ur)\\s+(?:number|phone|pic|picture|photo|address)`,
    `\\b(?:dm|inbox)\\s+me\\b`,
    `\\bmeet\\s+me\\s+(?:at|in|after|behind|outside|alone)\\b`,
  ].join('|'),
  'i',
);
/** Insults, slurs and sexual words. Whole words only, so that biology and place names are safe. */
const ABUSE = /\b(?:f+u+c+k\w*|mother\s?fuck\w*|sh[i1]t+(?:ty|head)?|bullsh[i1]t|b[i1]tch(?:es)?|bastards?|a+ss?holes?|c[u]nts?|wh[o0]res?|sluts?|n[i1]gg(?:a|er)s?|f[a]gg?ots?|dickheads?|porn\w*|nudes?|sexting|blow\s?jobs?|horny|ashawo|olosho|kys)\b/i;
/** Someone who may be in danger. Kept away from the public page and shown to an admin at once. */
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

export function check(...texts: readonly string[]): Verdict {
  let hold = false;
  for (const raw of texts) {
    const text = plain(raw);
    // A cry for help is never answered with "you broke a rule".
    if (DANGER.test(text)) hold = true;
  }
  if (hold) return { ok: 'hold' };
  for (const raw of texts) {
    const text = plain(raw);
    if (PHONE.test(text)) return refuse('Take out the phone number. For everyone’s safety, contact details are not allowed here.');
    if (EMAIL.test(text)) return refuse('Take out the e-mail address. For everyone’s safety, contact details are not allowed here.');
    if (LINK.test(text)) return refuse('Take out the link. Links are not allowed here: write the idea in your own words.');
    if (HANDLE.test(text) || MEET.test(text)) return refuse('Take out the social media name or the invitation. For everyone’s safety, keep the conversation on this page.');
    if (ABUSE.test(text)) return refuse('Take out the rude words. Be kind: younger students read this too.');
  }
  return { ok: true };
}
