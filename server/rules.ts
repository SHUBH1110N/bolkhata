// A small rule-based parser. Two jobs:
//  1. The yes/no shortcut: when the app asked "Sahi hai?" and the reply is only a yes-word or a no-word, answer
//     at once without paying for (or waiting on) the model.
//  2. The safety net when there is no OpenAI key or the model call failed: a few Roman-script demo sentences.
// It is deliberately small. Anything it is not sure about is `unclear`.

import { emptyAction, type Action, type PendingSummary } from '../shared/action.ts';
import { dateTable, todayInIst } from './prompt.ts';

/** Lower case, no punctuation, single spaces. Devanagari spelling variants are folded: हाँ = हां, ग़लत = गलत. */
export function normalize(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/ँ/g, 'ं') // chandrabindu -> anusvara
    .replace(/़/g, '') // nukta
    .replace(/[.,!?;:'"`\-…।॥]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const YES = [
  'haan', 'han', 'ha', 'haa', 'ji', 'yes', 'ok', 'okay', 'theek hai', 'thik hai', 'theek', 'sahi hai', 'sahi',
  'bilkul', 'likh do', 'likh lo', 'kar do', 'jod do',
  'हाँ', 'हा', 'जी', 'ठीक है', 'ठीक', 'सही है', 'सही', 'ओके', 'बिल्कुल', 'लिख दो', 'लिख लो', 'कर दो', 'जोड़ दो',
];
const NO = [
  'nahi', 'nahin', 'nai', 'na', 'no', 'galat hai', 'galat', 'cancel karo', 'cancel kar do', 'cancel', 'ruko',
  'mat likho', 'mat jodo', 'rehne do',
  'नहीं', 'नही', 'ना', 'गलत है', 'गलत', 'कैंसिल करो', 'कैंसिल कर दो', 'कैंसिल', 'कैंसल', 'cancel करो', 'cancel कर दो',
  'रुको', 'मत लिखो', 'मत जोड़ो', 'रहने दो',
];

// The WHOLE reply must be made of these phrases ("haan haan theek hai"), so "nahi, 450 tha" does not match.
const onlyPhrases = (phrases: string[]) => new RegExp(`^(?:(?:${phrases.map(normalize).join('|')})(?: |$))+$`);
const YES_ONLY = onlyPhrases(YES);
const NO_ONLY = onlyPhrases(NO);

/** 'confirm' / 'deny' when the whole text is just a yes or a no, otherwise null. */
export function yesNo(text: string): 'confirm' | 'deny' | null {
  const t = normalize(text);
  if (!t) return null;
  if (YES_ONLY.test(t)) return 'confirm';
  if (NO_ONLY.test(t)) return 'deny';
  return null;
}

/** The shortcut before the model: only for the two questions whose answer is a plain yes or no. */
export function fastYesNo(text: string, pending: PendingSummary | null): Action | null {
  if (pending?.kind !== 'confirm' && pending?.kind !== 'new_customer') return null;
  const answer = yesNo(text);
  return answer ? emptyAction(answer) : null;
}

/** "Woh 2 number block waale Sharma ji" -> name "Sharma ji", descriptor "2 number block waale". */
function splitWho(raw: string): { name: string | null; descriptor: string | null } {
  const who = raw.replace(/^(?:woh|wo|ye|yeh)\s+/i, '').trim();
  if (!who || who.split(' ').length > 8) return { name: null, descriptor: null };
  const m = who.match(/^(.*\bw(?:aa|a)l[eia])\s+(.+)$/i);
  return m ? { name: m[2] ?? null, descriptor: m[1] ?? null } : { name: who, descriptor: null };
}

function withWho(action: Action, raw: string): Action | null {
  const { name, descriptor } = splitWho(raw);
  if (!name) return null;
  return { ...action, customerName: name, customerDescriptor: descriptor };
}

const toNumber = (s: string | undefined) => (s ? Number(s.replace(/,/g, '')) : null);

function modeOf(s: string): Action['mode'] {
  if (/\b(?:upi|phonepe|phone pe|gpay|google pay|paytm|online|qr)\b/i.test(s)) return 'upi';
  if (/\b(?:cash|nakad)\b/i.test(s)) return 'cash';
  return null;
}

const UNITS: Record<string, string> = { kg: 'kg', kilo: 'kg', litre: 'litre', liter: 'litre', packet: 'packet', piece: 'piece', pc: 'piece' };
const NOT_AN_ITEM = new Set(['aur', 'ka', 'ki', 'ke', 'total', 'bill', 'udhaar']);

function itemsOf(s: string): Action['items'] {
  const items: Action['items'] = [];
  for (const m of s.matchAll(/(\d+(?:\.\d+)?) ?(kg|kilo|litre|liter|packet|piece|pc)s? ([a-z]+)/gi)) {
    const name = m[3] ?? '';
    if (NOT_AN_ITEM.has(name.toLowerCase())) continue;
    // The rules cannot write Devanagari, so nameHi is the same Roman word.
    items.push({ name, nameHi: name, qty: Number(m[1]), unit: UNITS[(m[2] ?? '').toLowerCase()] ?? null, price: null });
  }
  return items;
}

/** The period a typed question names, from the same date table the model is given. null = none said. */
function periodOf(s: string, today: string): [string, string] | null {
  const t = dateTable(today);
  for (const [name, range] of Object.entries(t.months)) {
    if (new RegExp(`\\b${name}\\b|\\b${name.slice(0, 3)}\\b`, 'i').test(s)) return range;
  }
  if (/\b(?:pichh?le|last) (?:mahine|maheene|month)\b/i.test(s)) return t.lastMonth;
  if (/\b(?:is|iss) (?:mahine|maheene|month)\b/i.test(s)) return t.thisMonth;
  if (/\b(?:pichh?le|last) (?:hafte|hafta|week)\b/i.test(s)) return t.lastWeek;
  if (/\b(?:is|iss) (?:hafte|hafta|week)\b/i.test(s)) return t.thisWeek;
  if (/\baaj\b/i.test(s)) return [t.today, t.today];
  if (/\bkal\b/i.test(s)) return [t.yesterday, t.yesterday];
  return null;
}

/**
 * The common questions, for when there is no model key (the app is then in demo mode). The wording must be close to
 * these patterns; anything else is left as "not understood". Who "inka" is and which month "inme se" means are worked
 * out by the browser, exactly as they are with the model.
 */
function questionOf(s: string, today: string): Action | null {
  const period = periodOf(s, today);
  const report = (name: Action['report'], extra: Partial<Action> = {}): Action => ({ ...emptyAction('report'), report: name, periodFrom: period?.[0] ?? null, periodTo: period?.[1] ?? null, ...extra });
  const most = /\bsabse (?:zyada|jyada|zyaada)\b/i.test(s);
  const least = /\bsabse kam\b/i.test(s);
  if ((most || least) && /\bbik[aei]\b/i.test(s)) return report('top_item', { order: least ? 'least' : 'most' });
  if ((most || least) && /\b(?:udhaari?|baaki)\b/i.test(s)) return report('top_debtor', { order: least ? 'least' : 'most' });
  if (/\bcash\b.*\budhaari?\b|\bkitna cash\b/i.test(s)) return report('cash_vs_udhaar');
  if (/\b(?:wapas|vapas) aaya\b|\bkitni payment\b/i.test(s)) return report('payments_received');
  if (/\bkitn[aei] (?:ki |ka )?(?:sale|bikri)\b|\b(?:sale|bikri) kitn[aei]\b/i.test(s)) return report('total_sales');
  if (/\budhaari? kitna\b|\bkitn[aei] (?:ka |ki |rupaye ka )?(?:saaman |samaan )?udhaari?\b/i.test(s)) return report('udhaar_given');
  return null;
}

/** The no-model parser. Roman script only. */
export function parseWithRules(text: string, pending: PendingSummary | null, today: string = todayInIst()): Action {
  // A bare yes/no only means something when the app has asked a question.
  const answer = yesNo(text);
  if (answer) return pending ? emptyAction(answer) : emptyAction();

  const s = text.replace(/[.?!।]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || /[^\x20-\x7e]/.test(s)) return emptyAction();

  if (/\b(?:pichh?li|abhi wali|last|aakhri) entry\b.*\b(?:hata|cancel|delete|mita)/i.test(s)) {
    return { ...emptyAction('cancel_entry'), entryWhich: 'last' };
  }

  if (/\bkis\s?ka kitna (?:baaki|udhaar)/i.test(s)) return { ...emptyAction('report'), report: 'all_balances' };

  const balance = s.match(/^(.+?) k[aie] (?:total |kul )?kitna (?:baaki|udhaar)/i);
  if (balance) return withWho({ ...emptyAction('report'), report: 'customer_balance' }, balance[1] ?? '') ?? emptyAction();

  if (/\b(?:dhanyawaa?d|dhanyavaa?d|shukriya|thank you|thanks)\b/i.test(s) && !pending) return emptyAction('thanks');
  if (/^(?:namaste|namaskar|hello|hi|ram ram)\b/i.test(s) && !pending) return emptyAction('greeting');
  const question = questionOf(s, today);
  if (question) return question;

  const settled = s.match(/^(.+?) ne (?:poora|pura|sara|saara) (?:hisaab|hisab|udhaar|paisa) (?:saaf|clear|chukta|de)/i);
  if (settled) return withWho({ ...emptyAction('payment'), settleAll: true, mode: modeOf(s) }, settled[1] ?? '') ?? emptyAction();

  const paid = s.match(/^(.+?) ne (\d[\d,]*) ?(?:rs|rupaye|rupay|rupees)? ?(?:diye|diya|de diye|de diya|jama|wapas|lautaye|bheje)\b/i);
  if (paid) return withWho({ ...emptyAction('payment'), amount: toNumber(paid[2]), mode: modeOf(s) }, paid[1] ?? '') ?? emptyAction();

  // Everything below is a sale. Questions and fixes to saved entries are left to the model.
  if (/\b(?:entry|cancel|hata\w*|galat|kitn[aei]|kaun\w*|kab|bhej\w*)\b/i.test(s)) return emptyAction();

  const items = itemsOf(s);
  const total = s.match(/\b(?:total|bill)\D{0,12}?(\d[\d,]*)|(\d[\d,]*) (?:rupaye )?k[aie] (?:saaman|samaan|saman|bill|total|hai)\b/i);
  if (!total && items.length === 0) return emptyAction();

  const paidNow = s.match(/(\d[\d,]*) (?:rupaye )?(?:diye|diya|de diye|de gaye|de diya|cash|jama|paid)\b/i);
  const onUdhaar = s.match(/(\d[\d,]*) (?:rupaye )?(?:udhaari?|baaki|baad mein|kal denge)\b/i);
  let payKind: Action['payKind'] = null;
  if (paidNow || onUdhaar) payKind = 'part';
  else if (/\b(?:poora|pura|poore|sab) (?:pay|paid|payment|paise|cash|de di)/i.test(s)) payKind = 'full_paid';
  else if (/\budhaari?\b/i.test(s)) payKind = 'full_udhaar';

  const who = s.split(/,| ka note| ka bill| ka likh| ke khate| ko /i)[0] ?? '';
  return (
    withWho(
      {
        ...emptyAction('sale'),
        items,
        billTotal: toNumber(total?.[1] ?? total?.[2]),
        paidAmount: toNumber(paidNow?.[1]),
        udhaarAmount: toNumber(onUdhaar?.[1]),
        payKind,
        mode: modeOf(s),
      },
      who,
    ) ?? emptyAction()
  );
}
