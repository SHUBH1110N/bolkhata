// One OpenAI call per sentence: transcript + context in, an Action out (Structured Outputs, strict JSON schema).

import { z } from 'zod';
import { CORRECTION_FIELDS, INTENTS, REPORTS, SCREENS, emptyAction, type Action, type UnderstandContext } from '../shared/action.ts';
import { ACTION_JSON_SCHEMA, SYSTEM_PROMPT, buildUserMessage, dateTable } from './prompt.ts';
import { hasDevanagari, toRoman } from '../shared/translit.ts';
import { fetchUpstream, safeDetail, UpstreamError } from './upstream.ts';

// Checked against https://developers.openai.com/api/docs/guides/structured-outputs on 2026-11-29.
const OPENAI_URL = 'https://api.openai.com/v1/responses';
const DEFAULT_MODEL = 'gpt-4.1-mini';
const LLM_TIMEOUT_MS = 15_000;
// The same sentence should always give the same action.
const TEMPERATURE = 0;
// A long bill with 15 items is about 900 tokens of JSON.
const MAX_OUTPUT_TOKENS = 1500;
const PROMPT_CACHE_KEY = 'bolkhata-action-v10';
const REASONING_MODEL = /^gpt-[5-9]/;

const text = z.string().nullable();
const num = z.number().finite().nullable();

const group = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape).nullable();

/** The grouped shape the model replies in (see ACTION_JSON_SCHEMA). The model is held to the JSON schema already; this is the second lock. */
const wireSchema = z.strictObject({
  intent: z.enum(INTENTS),
  who: group({ customerName: text, customerNameHi: text, customerDescriptor: text, customerDescriptorHi: text }),
  moveTo: group({ toCustomerName: text, toCustomerDescriptor: text }),
  phone: text,
  sale: group({
    items: z.array(z.strictObject({ name: z.string(), nameHi: z.string(), qty: num, unit: text, price: num })),
    billTotal: num,
    paidAmount: num,
    udhaarAmount: num,
    payKind: z.enum(['full_paid', 'full_udhaar', 'part']).nullable(),
  }),
  mode: z.enum(['cash', 'upi']).nullable(),
  amount: num,
  settleAll: z.boolean(),
  report: z.enum(REPORTS).nullable(),
  order: z.enum(['most', 'least']).nullable(),
  limit: z.number().nullable(),
  period: group({ periodFrom: text, periodTo: text }),
  entry: group({ entryWhich: z.enum(['last', 'date']).nullable(), entryDate: text }),
  fix: group({ correctionField: z.enum(CORRECTION_FIELDS).nullable(), correctionItem: text, correctionValue: num }),
  screen: z.enum(SCREENS).nullable(),
});

/** Groups back into the flat `Action` the browser uses. A null group leaves the blank defaults in place. */
function flatten(w: z.infer<typeof wireSchema>): Action {
  const { who, moveTo, sale, period, entry, fix, ...top } = w;
  return { ...emptyAction(w.intent), ...top, ...(who ?? {}), ...(moveTo ?? {}), ...(sale ?? {}), ...(period ?? {}), ...(entry ?? {}), ...(fix ?? {}) };
}

const blank = (s: string | null) => (s && s.trim() ? s.trim() : null);
const rupees = (n: number | null) => (n === null || n < 0 ? null : Math.round(n));
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);

// "Usne", "unka" are not names. The model sometimes writes one as the customer's name ("Unhone naye customer hain").
const PRONOUNS = new Set(['usne', 'usko', 'uska', 'uski', 'uske', 'use', 'unhone', 'unhon', 'unka', 'unki', 'unke', 'unko', 'unhe', 'unhen', 'unne', 'inne', 'inse', 'unse', 'inpe', 'unpe', 'inko', 'inhe', 'inka', 'inki', 'inke', 'inhone', 'isne', 'iska', 'woh', 'wo', 'voh', 'vo', 'ye', 'yeh', 'wahi', 'vahi', 'unhin', 'ji',
  'उसने', 'उसको', 'उसका', 'उसकी', 'उसके', 'उसे', 'उन्होंने', 'उन्होने', 'उनने', 'इनने', 'इनसे', 'उनसे', 'इनको', 'इन्हें', 'उनका', 'उनकी', 'उनके', 'उनको', 'उन्हें', 'इनका', 'इनकी', 'इनके', 'इन्होंने', 'इसने', 'इसका', 'वो', 'वह', 'ये', 'यह', 'वही', 'जी']);
const isPronoun = (name: string | null): boolean => {
  const words = (name ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => PRONOUNS.has(w));
};

/** Roman fields must be Roman. A name left in Devanagari is transliterated, and kept as the Hindi copy if there is none. */
const roman = (s: string | null): string | null => (s && hasDevanagari(s) ? toRoman(s) || null : s);
const UNITS = new Set(['kg', 'kilo', 'gram', 'litre', 'liter', 'packet', 'piece', 'pc', 'darjan', 'dozen']);

/** Tidy what the model wrote, without adding anything: trims, digits-only phone, whole rupees, real dates. */
export function cleanAction(a: Action): Action {
  let phone = a.phone ? a.phone.replace(/\D/g, '') : null;
  // "+91 98290 11223" and "098290 11223" are the same 10-digit number.
  if (phone && phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
  if (phone && phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
  // A pronoun is not a customer.
  const named = !isPronoun(blank(a.customerName));
  const nameRaw = named ? blank(a.customerName) : null;
  let descriptorRaw = blank(a.customerDescriptor);
  // "Suresh ji ko 2 Maggi diye": the model once wrote "2 Maggi" as the describing words, and the "2" then matched
  // "2 number block waale". Words that are only this sentence's items and quantities do not describe a person.
  const itemWords = new Set(a.items.flatMap((it) => `${toRoman(it.name)} ${it.nameHi}`.toLowerCase().split(/\s+/)).filter(Boolean));
  if (descriptorRaw && itemWords.size > 0) {
    const words = toRoman(descriptorRaw).toLowerCase().split(/[^a-z0-9\u0900-\u097f]+/).filter(Boolean);
    if (words.length > 0 && words.every((w) => /^\d+(\.\d+)?$/.test(w) || UNITS.has(w) || itemWords.has(w))) descriptorRaw = null;
  }
  return {
    ...a,
    customerName: roman(nameRaw),
    customerNameHi: named ? (blank(a.customerNameHi) ?? (hasDevanagari(nameRaw) ? nameRaw : null)) : null,
    customerDescriptor: roman(descriptorRaw),
    customerDescriptorHi: descriptorRaw ? (blank(a.customerDescriptorHi) ?? (hasDevanagari(descriptorRaw) ? descriptorRaw : null)) : null,
    toCustomerName: roman(blank(a.toCustomerName)),
    toCustomerDescriptor: roman(blank(a.toCustomerDescriptor)),
    phone: phone || null,
    items: a.items
      .filter((it) => it.name.trim())
      .map((it) => ({
        name: roman(it.name.trim()) ?? it.name.trim(),
        nameHi: it.nameHi.trim() || it.name.trim(),
        qty: it.qty !== null && it.qty > 0 ? it.qty : null,
        unit: blank(it.unit),
        price: rupees(it.price),
      })),
    billTotal: rupees(a.billTotal),
    paidAmount: rupees(a.paidAmount),
    udhaarAmount: rupees(a.udhaarAmount),
    amount: rupees(a.amount),
    limit: a.limit !== null && a.limit >= 1 ? Math.round(a.limit) : null,
    periodFrom: isoDate(a.periodFrom),
    periodTo: isoDate(a.periodTo),
    entryDate: isoDate(a.entryDate),
    correctionItem: roman(blank(a.correctionItem)),
    correctionValue: a.correctionValue !== null && a.correctionValue < 0 ? null : a.correctionValue,
  };
}

// ---- Describing words must have been SAID ----------------------------------------------------------------------
// The model sometimes copies a customer's describing words from the list: "Sharma ji ne 500 diye" came back with
// "2 number block waale" (seen 2026-11-30). With two Sharma jis that silently picks one and the payment lands on the
// wrong khata. So code checks: a descriptor none of whose words are in the sentence is dropped, and the app asks.
// It errs towards dropping: the cost of a wrong drop is one extra question, the cost of a wrong keep is wrong money.

const FILLER = new Set(['ji', 'jee', 'waale', 'wale', 'wala', 'wali', 'vale', 'vaale', 'ke', 'ka', 'ki', 'ko', 'se', 'ne', 'number', 'no', 'the', 'woh', 'wo', 'ye', 'yeh', 'paas']);
const FILLER_HI = new Set(['जी', 'वाले', 'वाला', 'वाली', 'के', 'का', 'की', 'को', 'से', 'ने', 'नंबर', 'वो', 'ये', 'यह', 'पास', 'एक', 'दो', 'तीन', 'चार', 'पांच', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस']);

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(up + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = up;
    }
  }
  return row[b.length]!;
}
const alike = (a: string, b: string) => 1 - editDistance(a, b) / Math.max(a.length, b.length, 1) >= 0.6;

/** Spelling out of the way, so "dairy" and "deyri", "block" and "blok", "school" and "skul" compare as the same sound. */
const sound = (w: string): string =>
  w
    .replace(/y/g, 'i')
    .replace(/ai|ei|ae/g, 'e')
    .replace(/w/g, 'v')
    .replace(/ck|c|q/g, 'k')
    .replace(/kh/g, 'k')
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1');

/** True when at least one meaningful word of the descriptor is in the sentence (Roman or Devanagari). Exported for tests. */
export function wasSaid(descriptor: string, descriptorHi: string | null, transcript: string): boolean {
  const heard = transcript.toLowerCase();
  const squashed = heard.replace(/[^a-z0-9\u0900-\u097f]/g, ''); // "F 202" and "F202" are the same
  const roman = descriptor.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w));
  const words = roman.filter((w) => !/^\d+$/.test(w));
  if (words.some((w) => squashed.includes(w))) return true;
  // The sentence is in Hindi script and the descriptor in Roman ("mandir ke paas waale" for "मंदिर के पास वाले"):
  // compare against the sentence written out in Roman letters, allowing for spelling ("dairy" / "deyri").
  const heardRoman = toRoman(heard).split(/[^a-z0-9]+/).filter(Boolean).map(sound);
  if (words.map(sound).some((w) => heardRoman.some((h) => w === h || (w.length >= 4 && alike(w, h))))) return true;
  const heardHi = heard.split(/[^\u0900-\u097f]+/).filter(Boolean);
  const hi = (descriptorHi ?? '').split(/[^\u0900-\u097f]+/).filter((w) => w.length >= 2 && !FILLER_HI.has(w));
  if (hi.some((w) => heardHi.some((h) => alike(w, h)))) return true; // speech-to-text and the model may spell Hindi a little differently
  // Only a number to go on ("2 number waale"): the number itself must be there.
  if (words.length === 0 && hi.length === 0) return roman.some((d) => squashed.includes(d));
  return false;
}

// Requests that only read. For these a customer may also come from the conversation ("inka", "jo sabse kam tha uska").
// Everything else writes to the ledger, and there the customer must be in the sentence itself.
const READS = new Set<Action['intent']>(['report', 'show_khata', 'send_statement']);

/**
 * Decides whether the customer the model wrote may stand.
 * - Said in the sentence: yes.
 * - A describing phrase that is not in the sentence, next to a name that is: the phrase goes, and the app asks which one.
 * - A name that is not in the sentence: for a question it may come from the conversation, if that person really is
 *   in it. For anything that writes, it goes. (A brand-new name that is in neither place is left alone: it is a name
 *   this check failed to recognise in the sentence, not one the model borrowed.)
 */
export function keepOnlySaid(a: Action, transcript: string, context?: Pick<UnderstandContext, 'history' | 'customers'>): Action {
  if (!a.customerName && !a.customerDescriptor) return a;
  const nameSaid = !a.customerName || wasSaid(a.customerName, a.customerNameHi, transcript);
  const descriptorSaid = !a.customerDescriptor || wasSaid(a.customerDescriptor, a.customerDescriptorHi, transcript);
  if (nameSaid && descriptorSaid) return a;
  const none = { customerName: null, customerNameHi: null, customerDescriptor: null, customerDescriptorHi: null };
  if (nameSaid) {
    // Only a descriptor, nowhere in the sentence ("unka" answered with "dairy waale"): for a question, the conversation may supply it.
    const spoken = (context?.history ?? []).map((h) => `${h.said} ${h.reply}`).join(' ');
    if (!a.customerName && READS.has(a.intent) && wasSaid(a.customerDescriptor!, a.customerDescriptorHi, spoken)) return a;
    console.warn('understand: dropped a customer descriptor that was not in the sentence');
    return a.customerName ? { ...a, customerDescriptor: null, customerDescriptorHi: null } : { ...a, ...none };
  }
  // "Dairy waale." in reply to "Kaunse Sharma ji?": the model adds the name from the question. The describing words
  // were said and are enough to find the customer, so they stay; only the borrowed name goes.
  if (a.customerDescriptor && descriptorSaid && !READS.has(a.intent)) return { ...a, customerName: null, customerNameHi: null };
  const spoken = (context?.history ?? []).map((h) => `${h.said} ${h.reply}`).join(' ');
  const inConversation = wasSaid(a.customerName!, a.customerNameHi, spoken) && (!a.customerDescriptor || descriptorSaid || wasSaid(a.customerDescriptor, a.customerDescriptorHi, spoken));
  if (READS.has(a.intent) && inConversation) return a;
  const known = wasSaid(a.customerName!, a.customerNameHi, `${spoken} ${(context?.customers ?? []).map((c) => c.name).join(' ')}`);
  if (!known) return descriptorSaid ? a : { ...a, customerDescriptor: null, customerDescriptorHi: null };
  console.warn('understand: dropped a customer name that was not in the sentence');
  return { ...a, ...none };
}

// ---- Three more places where plain code is surer than the model ------------------------------------------------
// All three were seen going wrong on 2026-11-30 when whole conversations were replayed: the same sentence read
// right on one run and wrong on the next. The words that decide them are simple and fixed, so code reads them.

// A Devanagari word on its own, not inside a longer word ("कल" must not match inside "निकल").
const dv = (w: string) => `(?<![\\u0900-\\u097F])(?:${w})(?![\\u0900-\\u097F])`;
type Table = ReturnType<typeof dateTable>;
const PERIOD_WORDS: { re: RegExp; range: (t: Table) => [string, string] }[] = [
  { re: new RegExp(`\\baaj\\b|${dv('आज')}`, 'i'), range: (t) => [t.today, t.today] },
  { re: new RegExp(`\\bkal\\b|${dv('कल')}`, 'i'), range: (t) => [t.yesterday, t.yesterday] },
  { re: new RegExp(`\\bparson?\\b|${dv('परसों')}`, 'i'), range: (t) => [t.dayBefore, t.dayBefore] },
  { re: new RegExp(`\\b(is|iss)\\s+(hafte|hafta|week)\\b|${dv('इस')}\\s+(हफ्ते|हफ़्ते|हफ्ता|सप्ताह|week)`, 'i'), range: (t) => t.thisWeek },
  { re: new RegExp(`\\b(pichh?le|last)\\s+(hafte|hafta|week)\\b|${dv('पिछले')}\\s+(हफ्ते|हफ़्ते|हफ्ता|सप्ताह|week)`, 'i'), range: (t) => t.lastWeek },
  { re: new RegExp(`\\b(is|iss)\\s+(mahine|maheene|month)\\b|${dv('इस')}\\s+(महीने|month)`, 'i'), range: (t) => t.thisMonth },
  { re: new RegExp(`\\b(pichh?le|last)\\s+(mahine|maheene|month)\\b|${dv('पिछले')}\\s+(महीने|month)`, 'i'), range: (t) => t.lastMonth },
];
// Only the questions where the period is the whole point. For "sabse zyada udhaar kiska hai" a stray "aaj" is filler.
const PERIOD_REPORTS = new Set(['total_sales', 'udhaar_given', 'cash_vs_udhaar', 'payments_received', 'top_item', 'customer_bills']);

/** Exported for the tests. */
export function afterModel(a: Action, transcript: string, today: string): Action {
  let out = a;
  // 1. "Aaj kitni bikri hui?" once came back as the whole month. One clear period word decides the period.
  if (out.intent === 'report' && out.report && PERIOD_REPORTS.has(out.report) && !/\btak\b|तक/i.test(transcript)) {
    const said = PERIOD_WORDS.filter((p) => p.re.test(transcript));
    if (said.length === 1) {
      const [from, to] = said[0]!.range(dateTable(today));
      if (out.periodFrom !== from || out.periodTo !== to) {
        console.warn('understand: corrected the period of a question from the words said');
        out = { ...out, periodFrom: from, periodTo: to };
      }
    }
  }
  // 2. "Pichli entry" is the last entry, not one on a date.
  if ((out.intent === 'cancel_entry' || out.intent === 'edit_entry' || out.intent === 'move_entry') && out.entryWhich !== 'last') {
    const last = new RegExp(`\\b(pichh?l[ia]|abhi\\s+wal[ia]|last)\\b|${dv('पिछली|पिछला|अभी')}`, 'i').test(transcript);
    const dated = new RegExp(`\\b(tareekh|tarikh|kal|parson?|somwar|mangalwar|budhwar|guruwar|shukrawar|shaniwar|raviwar|itwar)\\b|${dv('तारीख|कल|परसों|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार|रविवार|इतवार')}`, 'i').test(transcript);
    if (last && !dated) out = { ...out, entryWhich: 'last', entryDate: null };
  }
  // 3. Phone digits. "98290 11223" once came back as 11 digits. When the sentence has one clear 10-digit number
  //    written in digits, that is the number, whatever the model typed.
  const phones = [...transcript.matchAll(/(?<!\d)(?:\+?91[\s-]?|0)?((?:\d[\s-]?){9}\d)(?!\d)/g)].map((m) => m[1]!.replace(/\D/g, ''));
  if (phones.length === 1 && (out.phone !== null || out.intent === 'answer' || out.intent === 'update_customer' || out.intent === 'new_customer') && out.phone !== phones[0]) {
    console.warn('understand: took the phone number from the digits in the sentence');
    out = { ...out, phone: phones[0]! };
  }
  // 4. "Aur cash kitna aaya?" once came back as "udhaar paid back". Cash or UPI coming in, with no word about
  //    udhaar being returned, is the cash question.
  if (out.intent === 'report' && out.report === 'payments_received' && /\b(cash|nakad|upi|online)\b|कैश|नकद/i.test(transcript) && !/\b(wapas|vapas|lauta\w*)\b|वापस|लौटा/i.test(transcript)) {
    out = { ...out, report: 'cash_vs_udhaar' };
  }
  // 5. "Bahi khata kholo" once came back as noise.
  if (out.intent === 'unclear' && new RegExp(`\\bbah[ie]\\b|${dv('बही')}`, 'i').test(transcript)) {
    out = { ...emptyAction('navigate'), screen: 'bahi' };
  }
  return out;
}

export function hasLlm(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

export interface LlmResult {
  /** The model's action, or an `unclear` one when the call failed. */
  action: Action;
  /** false = the call or its output failed; the caller may try the rule parser instead. */
  ok: boolean;
  /** Why it failed, for the server log and the eval script. Never has a key in it. */
  error?: string;
}

interface ResponsesReply {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
}

function outputText(reply: ResponsesReply): string {
  if (reply.status && reply.status !== 'completed') {
    throw new Error(`response status ${reply.status} (${reply.incomplete_details?.reason ?? 'no reason'})`);
  }
  for (const item of reply.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type === 'refusal') throw new Error('the model refused');
      if (part.type === 'output_text' && typeof part.text === 'string') return part.text;
    }
  }
  throw new Error('reply had no text');
}

async function callOpenAi(key: string, model: string, userMessage: string, withTemperature: boolean): Promise<Response> {
  return fetchUpstream(
    'the language model',
    OPENAI_URL,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMessage },
        ],
        text: { format: { type: 'json_schema', name: 'bolkhata_action', strict: true, schema: ACTION_JSON_SCHEMA } },
        // gpt-5 and later think before answering unless told not to; thinking is slow and this is plain extraction.
        // They also reject `temperature`. Older models (gpt-4.1) take temperature and have no reasoning setting.
        ...(REASONING_MODEL.test(model) ? { reasoning: { effort: 'none' } } : withTemperature ? { temperature: TEMPERATURE } : {}),
        max_output_tokens: MAX_OUTPUT_TOKENS,
        store: false, // shop data: do not keep it on OpenAI's side
        // Without a key the 5,800-token system prompt was re-read on every call (cached_tokens: 0). With it, the
        // second call onward reuses the cached prompt: first token in ~0.4 s, not ~1.1 s (measured 2026-11-30).
        prompt_cache_key: PROMPT_CACHE_KEY,
      }),
    },
    LLM_TIMEOUT_MS,
  );
}

/** Never throws. On any failure the action is `unclear` and `ok` is false. */
export async function parseWithLlm(transcript: string, context: UnderstandContext): Promise<LlmResult> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) return { action: emptyAction(), ok: false, error: 'no OPENAI_API_KEY' };
  const model = process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
  const userMessage = buildUserMessage(transcript, context);

  try {
    let res: Response;
    try {
      res = await callOpenAi(key, model, userMessage, true);
    } catch (err) {
      // Reasoning models (for example the gpt-5 family) reject `temperature`. Try once more without it.
      const temperatureRejected = err instanceof UpstreamError && /HTTP 400/.test(err.detail) && /temperature/i.test(err.detail);
      if (!temperatureRejected) throw err;
      res = await callOpenAi(key, model, userMessage, false);
    }
    const raw: unknown = JSON.parse(outputText((await res.json()) as ResponsesReply));
    const parsed = wireSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`action did not match the schema: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
    return { action: afterModel(keepOnlySaid(cleanAction(flatten(parsed.data)), transcript, context), transcript, context.today), ok: true };
  } catch (err) {
    const detail = err instanceof UpstreamError ? err.detail : err instanceof Error ? err.message : String(err);
    return { action: emptyAction(), ok: false, error: safeDetail(detail) };
  }
}
