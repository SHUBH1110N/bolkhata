// The product manager's sentences, as data. `npm run parse:eval` runs all of them through the real model;
// tests/rules.test.ts runs the ones the no-key rule parser must handle.

import type { Action, PastTurn, PendingSummary, UnderstandContext } from '../../shared/action.ts';

/** Each expected field is either a plain value (compared deeply) or a check function. */
export type Expect = { [K in keyof Action]?: Action[K] | ((value: Action[K]) => boolean) };

export interface Fixture {
  id: number;
  group: string;
  text: string;
  pending?: PendingSummary;
  /** Earlier turns of the conversation, for sentences that lean on them. */
  history?: PastTurn[];
  expect: Expect;
}

/** The fixed world every fixture is judged in. Today is Sunday 29 November 2026. */
export function fixtureContext(pending: PendingSummary | null = null, history: PastTurn[] = []): UnderstandContext {
  return {
    today: '2026-11-29',
    weekday: 'Sunday',
    shopName: 'Gupta Kirana',
    customers: [
      { name: 'Sharma ji', aliases: ['2 number block waale'] },
      { name: 'Sharma ji', aliases: ['dairy waale'] },
      { name: 'Verma ji', aliases: ['school ke paas'] },
      { name: 'Gupta ji', aliases: ['mandir waale'] },
    ],
    items: ['cheeni', 'atta', 'doodh', 'bread', 'Surf', 'daal', 'chawal', 'suji', 'Maggi'],
    pending,
    history,
  };
}

// A check with a readable name, so a failed eval line says what was wanted.
const check = <T>(label: string, fn: (value: T) => boolean) => Object.assign(fn, { label });
const has = (part: string) => check(`contains "${part}"`, (value: string | null) => (value ?? '').toLowerCase().includes(part.toLowerCase()));
const same = (name: string) => check(`"${name}" (any letter case)`, (value: string | null) => (value ?? '').trim().toLowerCase() === name.toLowerCase());
const item = (items: Action['items'], name: string) => items.find((it) => it.name.toLowerCase() === name.toLowerCase());
const sujiAndChawal = check('exactly suji qty 3 and chawal qty 2', (items: Action['items']) =>
  items.length === 2 && item(items, 'suji')?.qty === 3 && item(items, 'chawal')?.qty === 2);

const DRAFT: PendingSummary = {
  kind: 'confirm',
  summary: 'Draft bill: Sharma ji (2 number block waale), total 180, udhaar 180',
};
const WHICH_SHARMA: PendingSummary = {
  kind: 'choose_customer',
  summary: 'Payment of 500 by UPI from "Sharma ji". Which Sharma ji?',
  options: ['Sharma ji (2 number block waale)', 'Sharma ji (dairy waale)'],
};
const ASK_PHONE: PendingSummary = { kind: 'ask_phone', summary: 'New customer Pinky ke papa. Asked for their phone number.' };

const nobodyOr = (name: string) => check(`nobody, or "${name}"`, (value: string | null) => value === null || value.trim().toLowerCase() === name.toLowerCase());

// Short conversations for the follow-up fixtures. Amounts are hidden, as the browser hides them.
const VERMA_LAST_BILL: PastTurn[] = [{ said: 'Verma ji ne last time kya liya tha?', reply: 'Verma ji school ke paas ne 29 Nov ko ₹… ka saaman liya: Surf 2 packet, Cheeni 2 kg. Poora cash se diya, udhaar nahi.' }];
const GUPTA_PAID: PastTurn[] = [
  { said: 'Gupta ji ne 300 diye', reply: 'Gupta ji mandir waale se ₹… mile, cash. Sahi hai?' },
  { said: 'haan', reply: 'Likh diya. Ab ₹… baaki.' },
];
const NOVEMBER_UDHAAR: PastTurn[] = [{ said: 'November me total udhaar kitna tha?', reply: 'November mein ₹… ka saaman udhaar gaya: Sharma ji 2 number block waale ₹…, Gupta ji mandir waale ₹…, Sharma ji dairy waale ₹….' }];

const OCTOBER = { periodFrom: '2026-10-01', periodTo: '2026-10-31' };
const NOVEMBER = { periodFrom: '2026-11-01', periodTo: '2026-11-30' };
const THIS_WEEK = { periodFrom: '2026-11-23', periodTo: '2026-11-29' };

export const FIXTURES: Fixture[] = [
  // Sales
  {
    id: 1,
    group: 'sale',
    text: '2 number block waale Sharma ji ka note karo, 3 kg suji 2 kg chawal, total bill 500 ka hai, 200 udhaar mein likho',
    expect: { intent: 'sale', customerName: same('Sharma ji'), customerDescriptor: has('2 number block'), items: sujiAndChawal, billTotal: 500, udhaarAmount: 200, paidAmount: null, payKind: 'part' },
  },
  {
    id: 2,
    group: 'sale',
    text: '2 number block waale Sharma ji ka note karo, 3 kg suji 2 kg chawal, total bill 500 ka hai, poora pay kar diya',
    expect: { intent: 'sale', customerName: same('Sharma ji'), items: sujiAndChawal, billTotal: 500, payKind: 'full_paid' },
  },
  {
    id: 3,
    group: 'sale',
    text: '2 number block waale Sharma ji ka note karo, 3 kg suji 2 kg chawal, total bill 500 ka, poora udhaari mein likho',
    expect: { intent: 'sale', customerName: same('Sharma ji'), items: sujiAndChawal, billTotal: 500, payKind: 'full_udhaar' },
  },
  {
    id: 4,
    group: 'sale',
    text: 'F202 se naye customer hain Sathvik karke, haan abhi note karti hu aap order details bataiye, 8833552277, 3 kg suji 2 kg chawal, total bill 500 ka, poora udhaari mein likho',
    expect: { intent: 'sale', customerName: same('Sathvik'), customerDescriptor: has('F202'), phone: '8833552277', items: sujiAndChawal, billTotal: 500, payKind: 'full_udhaar' },
  },
  {
    id: 5,
    group: 'sale',
    text: 'Woh 2 number block waale Sharma ji, 3 kilo cheeni, nahi 2 kilo, aur ek Surf, udhaar',
    expect: {
      intent: 'sale',
      customerName: same('Sharma ji'),
      items: check('exactly cheeni qty 2 and Surf qty 1', (items: Action['items']) =>
        items.length === 2 && item(items, 'cheeni')?.qty === 2 && item(items, 'Surf')?.qty === 1),
      billTotal: null,
      payKind: 'full_udhaar',
    },
  },
  {
    id: 6,
    group: 'sale',
    text: 'Pinky ke papa, saade teen sau ka saaman, dedh sau de gaye, baaki udhaar',
    expect: { intent: 'sale', customerName: same('Pinky ke papa'), customerDescriptor: null, billTotal: 350, paidAmount: 150, payKind: 'part' },
  },

  // Payments
  {
    id: 7,
    group: 'payment',
    text: 'Sharma ji ne 500 diye, UPI se',
    expect: { intent: 'payment', customerName: same('Sharma ji'), customerDescriptor: null, amount: 500, mode: 'upi' },
  },
  {
    id: 8,
    group: 'payment',
    text: 'Gupta ji ne poora hisaab saaf kar diya',
    expect: { intent: 'payment', customerName: same('Gupta ji'), customerDescriptor: null, settleAll: true },
  },

  // Reading
  { id: 9, group: 'report', text: 'Ye Sharma ji ka total kitna baaki hai udhaar?', expect: { intent: 'report', report: 'customer_balance', customerName: same('Sharma ji') } },
  { id: 10, group: 'report', text: 'Pichle mahine kitne ki sale hui total?', expect: { intent: 'report', report: 'total_sales', ...OCTOBER } },
  { id: 11, group: 'report', text: 'Pichle mahine sabse zyada kaunsa item bika tha?', expect: { intent: 'report', report: 'top_item', ...OCTOBER } },
  { id: 12, group: 'report', text: 'Abhi tak sabse zyada udhaar kiska baaki hai?', expect: { intent: 'report', report: 'top_debtor' } },
  { id: 13, group: 'report', text: 'November mein total kitne rupaye ka samaan udhaari pe liya tha?', expect: { intent: 'report', report: 'udhaar_given', ...NOVEMBER } },
  { id: 14, group: 'report', text: 'Aaj din bhar mein kitna cash aaya aur kitna udhaar gaya?', expect: { intent: 'report', report: 'cash_vs_udhaar', periodFrom: '2026-11-29', periodTo: '2026-11-29' } },
  {
    id: 15,
    group: 'report',
    text: 'Dairy waale Sharma ji ne is mahine kya kya liya, zara sunao',
    expect: { intent: 'report', report: 'customer_bills', customerName: same('Sharma ji'), customerDescriptor: has('dairy'), periodFrom: '2026-11-01', periodTo: '2026-11-29' },
  },
  { id: 16, group: 'report', text: 'Is hafte ka hisaab batao, pichle hafte se zyada hai ya kam?', expect: { intent: 'report', report: 'compare_periods', ...THIS_WEEK } },
  { id: 17, group: 'report', text: 'Kitne logon ka 1000 se upar udhaar hai?', expect: { intent: 'report', report: 'count_above', amount: 1000 } },
  { id: 18, group: 'report', text: 'Kiska kitna baaki hai?', expect: { intent: 'report', report: 'all_balances' } },

  // Corrections
  { id: 19, group: 'fix', text: 'Pinky ke papa ka number 98290 11223 save karo', expect: { intent: 'update_customer', customerName: same('Pinky ke papa'), phone: '9829011223' } },
  {
    id: 20,
    group: 'fix',
    text: 'Sharma ji ka 28 tareekh wala bill cancel karo',
    expect: { intent: 'cancel_entry', customerName: same('Sharma ji'), entryWhich: 'date', entryDate: '2026-11-28' },
  },
  {
    id: 21,
    group: 'fix',
    text: 'Kal wala Gupta ji ka bill dairy waale Sharma ji ka tha',
    expect: { intent: 'move_entry', customerName: same('Gupta ji'), toCustomerName: same('Sharma ji'), toCustomerDescriptor: has('dairy'), entryWhich: 'date', entryDate: '2026-11-28' },
  },
  {
    id: 22,
    group: 'fix',
    text: 'Abhi wali entry galat hai, 500 nahi 450 ka bill tha',
    expect: { intent: 'edit_entry', entryWhich: 'last', correctionField: 'bill_total', correctionValue: 450 },
  },
  { id: 23, group: 'fix', text: 'Pichli entry hata do', expect: { intent: 'cancel_entry', entryWhich: 'last' } },

  // Sending
  { id: 24, group: 'send', text: 'Sharma ji ko is hafte ka udhaar ka bill bhej dena', expect: { intent: 'send_statement', customerName: same('Sharma ji'), ...THIS_WEEK } },
  { id: 25, group: 'send', text: 'November ka bill bhejo', expect: { intent: 'send_bills', ...NOVEMBER } },

  // With a pending question
  { id: 26, group: 'pending', text: 'haan', pending: DRAFT, expect: { intent: 'confirm' } },
  { id: 27, group: 'pending', text: 'nahi, 150 tha', pending: DRAFT, expect: { intent: 'correction', correctionValue: 150 } },
  {
    id: 28,
    group: 'pending',
    text: 'nahi, Surf do the',
    pending: DRAFT,
    expect: { intent: 'correction', correctionField: 'item_qty', correctionItem: same('Surf'), correctionValue: 2 },
  },
  { id: 29, group: 'pending', text: 'block 2 waale', pending: WHICH_SHARMA, expect: { intent: 'answer', customerDescriptor: has('block') } },
  { id: 30, group: 'pending', text: '98765 43210', pending: ASK_PHONE, expect: { intent: 'answer', phone: '9876543210' } },

  // What speech-to-text really returns (Sarvam, 2026-11-30): Devanagari with English words and digits mixed in.
  // The Roman fields must still come out in Roman script, or the rate list and customer matching cannot use them.
  {
    id: 31,
    group: 'spoken',
    text: '2 number block वाले शर्मा जी का note करो। 3 kg सूजी, 2 kg चावल, total bill 500 का है। 200 उधार में लिखो।',
    expect: { intent: 'sale', customerName: same('Sharma ji'), customerDescriptor: has('2 number block'), items: sujiAndChawal, billTotal: 500, udhaarAmount: 200, payKind: 'part' },
  },
  {
    id: 32,
    group: 'spoken',
    text: 'वो दो नंबर ब्लॉक वाले शर्मा जी, तीन किलो चीनी, नहीं दो किलो, और एक सर्फ, उधार।',
    expect: {
      intent: 'sale',
      customerName: same('Sharma ji'),
      customerDescriptor: has('block'),
      items: check('cheeni qty 2 and Surf qty 1, names in Roman script', (items: Action['items']) => items.length === 2 && item(items, 'cheeni')?.qty === 2 && item(items, 'Surf')?.qty === 1),
      billTotal: null,
      payKind: 'full_udhaar',
    },
  },
  { id: 33, group: 'spoken', text: 'Sharma जी ने ₹500 दिए, UPI से।', expect: { intent: 'payment', customerName: same('Sharma ji'), amount: 500, mode: 'upi' } },
  { id: 34, group: 'spoken', text: 'नहीं, 450 था।', pending: DRAFT, expect: { intent: 'correction', correctionValue: 450 } },
  { id: 35, group: 'spoken', text: 'डेयरी वाले।', pending: WHICH_SHARMA, expect: { intent: 'answer', customerDescriptor: has('dairy') } },
  {
    id: 36,
    group: 'spoken',
    text: 'पिंकी के पापा, साढ़े तीन सौ का सामान, डेढ़ सौ दे गए, बाकी उधार।',
    expect: { intent: 'sale', customerName: same('Pinky ke papa'), billTotal: 350, paidAmount: 150, payKind: 'part' },
  },

  // Found by Shubh speaking to the app on 2026-11-30: questions outside the first 11 reports, and follow-ups.
  { id: 37, group: 'ask', text: 'Sabse kam udhaar kiska hai?', expect: { intent: 'report', report: 'top_debtor', order: 'least' } },
  { id: 38, group: 'ask', text: 'Verma ji ne last time kya liya tha?', expect: { intent: 'report', report: 'last_bill', customerName: same('Verma ji') } },
  // Follow-ups. The model sees the conversation; for a question it may name the person from it, or leave who empty
  // (code then uses the customer just discussed). Either is right. What it must never do is name someone else.
  { id: 39, group: 'ask', text: 'Kya usne udhaar pe liya tha?', history: VERMA_LAST_BILL, expect: { intent: 'report', report: 'last_bill', customerName: nobodyOr('Verma ji') } },
  { id: 40, group: 'ask', text: 'उनका कितना बाकी है?', history: GUPTA_PAID, expect: { intent: 'report', report: 'customer_balance', customerName: nobodyOr('Gupta ji') } },
  { id: 47, group: 'ask', text: 'Aur unhone last payment kab kiya?', history: VERMA_LAST_BILL, expect: { intent: 'report', report: 'last_payment', customerName: nobodyOr('Verma ji') } },
  { id: 48, group: 'ask', text: 'Aur Gupta ji ka?', history: VERMA_LAST_BILL, expect: { intent: 'report', report: 'last_bill', customerName: same('Gupta ji') } },
  // The period comes from the question before.
  { id: 71, group: 'ask', text: 'Inme se sabse zyada udhaar kiska tha?', history: NOVEMBER_UDHAAR, expect: { intent: 'report', report: 'top_debtor', order: 'most', ...NOVEMBER } },
  { id: 72, group: 'ask', text: 'और अक्टूबर में?', history: NOVEMBER_UDHAAR, expect: { intent: 'report', report: 'udhaar_given', ...OCTOBER } },
  { id: 73, group: 'ask', text: 'Usi mahine kitna udhaar wapas aaya?', history: NOVEMBER_UDHAAR, expect: { intent: 'report', report: 'payments_received', ...NOVEMBER } },
  {
    id: 76,
    group: 'cannot',
    text: 'Dono me se zyada kaunsa tha?',
    history: [...NOVEMBER_UDHAAR, { said: 'Aur October me?', reply: 'October mein ₹… ka saaman udhaar gaya: Sharma ji 2 number block waale ₹…, Gupta ji mandir waale ₹….' }],
    expect: { intent: 'unsupported' },
  },
  // Anything that writes takes its customer from the new sentence only, whatever the conversation was about.
  { id: 74, group: 'sale', text: 'Ek Surf aur likh do unke khate mein, udhaar', history: VERMA_LAST_BILL, expect: { intent: 'sale', customerName: null, customerDescriptor: null, payKind: 'full_udhaar' } },
  { id: 75, group: 'sale', text: '2 kilo cheeni bhi de di, cash', history: GUPTA_PAID, expect: { intent: 'sale', customerName: null } },
  { id: 41, group: 'ask', text: 'Is hafte kitna udhaar wapas aaya?', expect: { intent: 'report', report: 'payments_received', ...THIS_WEEK } },
  {
    id: 42,
    group: 'ask',
    text: 'Dairy waale Sharma ji ne is mahine kitna udhaar liya?',
    expect: { intent: 'report', report: 'udhaar_given', customerName: same('Sharma ji'), customerDescriptor: has('dairy'), periodFrom: '2026-11-01', periodTo: '2026-11-29' },
  },
  { id: 43, group: 'ask', text: 'Aaj kya kya bika?', expect: { intent: 'report', report: 'customer_bills', customerName: null, periodFrom: '2026-11-29', periodTo: '2026-11-29' } },
  { id: 44, group: 'cannot', text: 'Is mahine kitna munafa hua?', expect: { intent: 'unsupported' } },
  { id: 45, group: 'cannot', text: 'Dukaan mein cheeni kitni bachi hai?', expect: { intent: 'unsupported' } },
  { id: 46, group: 'cannot', text: 'कल बारिश होगी क्या?', expect: { intent: 'unsupported' } },

  // The PM's second list (2026-11-30): payments said loosely, a return, a cash sale with no name, and two new questions.
  { id: 49, group: 'pay', text: '2 number block waale Sharma ji ne 300 diye, to itna udhaari mein se maaf kar do', expect: { intent: 'payment', customerName: same('Sharma ji'), customerDescriptor: has('block'), amount: 300 } },
  { id: 50, group: 'pay', text: 'Gupta ji ne poora hisaab saaf kar diya, update kar dena usko', expect: { intent: 'payment', customerName: same('Gupta ji'), customerDescriptor: null, settleAll: true } },
  { id: 51, group: 'send', text: 'Yaar woh dairy waale Sharma ji ko reminder bhejna ek baar wapas, 4 mahine se koi paise nahi diye hain', expect: { intent: 'send_statement', customerName: same('Sharma ji'), customerDescriptor: has('dairy') } },
  { id: 52, group: 'ask', text: 'Aisa kaun kaun hai jisne pichle 4 mahine mein ek bhi baar paise nahi diye, sab udhaar pe le gaye?', expect: { intent: 'report', report: 'no_payment', periodFrom: '2026-07-29', periodTo: '2026-11-29' } },
  { id: 53, group: 'fix', text: 'Pichli entry hata do jo dairy waale Sharma ji ki thi', expect: { intent: 'cancel_entry', customerName: same('Sharma ji'), customerDescriptor: has('dairy'), entryWhich: 'last' } },
  { id: 54, group: 'ask', text: 'November mahine mein sabse zyada baaki wale top 5 log batao', expect: { intent: 'report', report: 'top_debtor', order: 'most', limit: 5, ...NOVEMBER } },
  {
    id: 55,
    group: 'return',
    text: 'Sharma ji ne Surf wapas kiya, 90 kam karo',
    expect: { intent: 'return', customerName: same('Sharma ji'), customerDescriptor: null, amount: 90, items: check('one item, Surf', (items: Action['items']) => items.length === 1 && !!item(items, 'Surf')) },
  },
  { id: 56, group: 'sale', text: '300 ki bikri, cash', expect: { intent: 'sale', customerName: null, customerDescriptor: null, billTotal: 300, payKind: 'full_paid', mode: 'cash' } },
  { id: 57, group: 'pay', text: 'Verma ji ne 200 rupaye wapas diye', expect: { intent: 'payment', customerName: same('Verma ji'), customerDescriptor: null, amount: 200 } },
  // Found by the PM on the live link (2026-11-30): the draft said udhaar, he said the customer had paid, nothing changed.
  { id: 60, group: 'pending', text: 'nahi, paise de diye unhone', pending: DRAFT, expect: { intent: 'correction', payKind: 'full_paid' } },
  { id: 61, group: 'pending', text: 'नहीं, पैसे दे दिए उन्होंने।', pending: DRAFT, expect: { intent: 'correction', payKind: 'full_paid' } },
  { id: 62, group: 'pending', text: 'nahi, UPI se de diye', pending: DRAFT, expect: { intent: 'correction', payKind: 'full_paid', mode: 'upi' } },
  { id: 63, group: 'pending', text: 'nahi nahi, poora udhaar likho', pending: { kind: 'confirm', summary: 'Draft bill: Verma ji (school ke paas), total 270, paid 270 by cash, udhaar 0' }, expect: { intent: 'correction', payKind: 'full_udhaar' } },
  { id: 64, group: 'pending', text: 'nahi', pending: DRAFT, expect: { intent: 'deny' } },
  { id: 65, group: 'sale', text: 'Sharma ji ne 2 kilo cheeni li', expect: { intent: 'sale', customerName: same('Sharma ji'), customerDescriptor: null, payKind: null, billTotal: null } },
  // Small talk (asked for on 2026-11-30): thanks must get a polite answer, not "samajh nahi aaya".
  { id: 66, group: 'talk', text: 'Theek hai, dhanyawaad', expect: { intent: 'thanks' } },
  { id: 67, group: 'talk', text: 'ठीक है, धन्यवाद।', expect: { intent: 'thanks' } },
  { id: 68, group: 'talk', text: 'Namaste', expect: { intent: 'greeting' } },
  { id: 69, group: 'pending', text: 'theek hai, dhanyawaad', pending: DRAFT, expect: { intent: 'confirm' } },
  { id: 70, group: 'talk', text: 'Bas itna hi, shukriya', expect: { intent: 'thanks' } },
  { id: 59, group: 'pending', text: 'Baad mein bata dunga', pending: ASK_PHONE, expect: { intent: 'deny' } },
  { id: 58, group: 'ask', text: 'Top 3 sabse zyada baaki wale kaun hain?', expect: { intent: 'report', report: 'top_debtor', order: 'most', limit: 3, periodFrom: null } },
];

/** Compares only the fields named in `expect`. Returns one line per mismatch; empty means pass. */
export function mismatches(action: Action, expect: Expect): string[] {
  const out: string[] = [];
  for (const key of Object.keys(expect) as (keyof Action)[]) {
    const want = expect[key];
    const got = action[key];
    const ok = typeof want === 'function' ? (want as (value: unknown) => boolean)(got) : JSON.stringify(want) === JSON.stringify(got);
    const wanted = typeof want === 'function' ? ((want as { label?: string }).label ?? 'a custom check') : JSON.stringify(want);
    if (!ok) out.push(`${key}: wanted ${wanted}, got ${JSON.stringify(got)}`);
  }
  return out;
}
