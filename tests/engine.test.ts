// The whole "understood sentence → draft → haan → saved" path, with no microphone, model or browser.
// Each test hands the engine the Action the server would return for a sentence from the PM's list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Action, emptyAction } from '../shared/action.ts';
import { allBalances, applyOps, balancePaise, lastEntry, summary, topItems } from '../src/ledger/ledger.ts';
import { matchCustomer } from '../src/ledger/match.ts';
import { seedLedger } from '../src/ledger/seed.ts';
import type { Ledger } from '../src/ledger/types.ts';
import { hindiNumber } from '../src/ledger/hindi.ts';
import { type Pending, type StepResult, choose, step } from '../src/voice/engine.ts';

const TODAY = '2026-11-29';
const NOW = Date.parse('2026-11-29T12:00:00+05:30');
const BLOCK = 'c-sharma-block';
const DAIRY = 'c-sharma-dairy';
const GUPTA = 'c-gupta';

const act = (intent: Action['intent'], fields: Partial<Action> = {}): Action => ({ ...emptyAction(intent), ...fields });
const rs = (l: Ledger, id: string): number => balancePaise(l, id) / 100;

/** A tiny conversation: keeps the ledger and the open question between sentences, like the app's store does. */
function shop() {
  let ledger = seedLedger(TODAY, NOW);
  let pending: Pending | null = null;
  let tick = 0;
  const take = (r: StepResult): StepResult => {
    ledger = applyOps(ledger, r.ops);
    pending = r.pending;
    return r;
  };
  return {
    say: (a: Action) => take(step(ledger, pending, a, { today: TODAY, now: NOW + ++tick, transcript: null })),
    pick: (customerId: string) => take(choose(ledger, pending!, customerId, { today: TODAY, now: NOW + ++tick, transcript: null })),
    get ledger() {
      return ledger;
    },
    get pending() {
      return pending;
    },
  };
}

const blockSharma = { customerName: 'Sharma ji', customerDescriptor: '2 number block waale' };
const sujiChawal = [
  { name: 'suji', nameHi: 'सूजी', qty: 3, unit: 'kg', price: null },
  { name: 'chawal', nameHi: 'चावल', qty: 2, unit: 'kg', price: null },
];

test('seed balances match the design', () => {
  const l = seedLedger(TODAY, NOW);
  assert.equal(rs(l, BLOCK), 1060);
  assert.equal(rs(l, DAIRY), 300);
  assert.equal(rs(l, GUPTA), 850);
  assert.equal(rs(l, 'c-verma'), 0);
  const s = summary(l, { from: '2026-11-01', to: TODAY });
  assert.deepEqual([s.sales, s.salesPaise / 100, s.paidUpfrontPaise / 100, s.udhaarPaise / 100, s.recoveredPaise / 100], [8, 3230, 520, 2710, 500]);
});

test('submitted flows A to C: 1,060 → 1,240 → 740', () => {
  const s = shop();
  // A. "Woh 2 number block waale Sharma ji, 3 kilo cheeni, nahi 2 kilo, aur ek Surf, udhaar."
  const a = s.say(
    act('sale', {
      ...blockSharma,
      payKind: 'full_udhaar',
      items: [
        { name: 'cheeni', nameHi: 'चीनी', qty: 2, unit: 'kg', price: null },
        { name: 'Surf', nameHi: 'Surf', qty: 1, unit: null, price: null },
      ],
    }),
  );
  assert.equal(a.pending?.kind, 'confirm');
  assert.match(a.reply.text, /₹180 udhaar\. Sahi hai\?/);
  assert.equal(rs(s.ledger, BLOCK), 1060, 'nothing is saved before haan');
  // B. "Haan"
  const b = s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1240);
  assert.match(b.reply.text, /Likh diya\. Sharma ji ka kul baaki ₹1,240/);
  assert.ok(b.savedEntryId);
  // C. "Sharma ji ne 500 diye, UPI se" → which Sharma ji? → "Block 2 waale" → "Haan"
  const c1 = s.say(act('payment', { customerName: 'Sharma ji', amount: 500, mode: 'upi' }));
  assert.equal(c1.pending?.kind, 'choose_customer');
  assert.match(c1.reply.text, /Kaunse Sharma ji\? 2 number block waale ya dairy waale\?/);
  const c2 = s.say(act('answer', { customerDescriptor: 'block 2 waale' }));
  assert.match(c2.reply.text, /se ₹500 mile, UPI\. Sahi hai\?/);
  const c3 = s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 740);
  assert.match(c3.reply.text, /Ab ₹740 baaki/);
});

test('PM sale 1: total 500, 200 udhaar mein likho → 300 paid, 200 udhaar', () => {
  const s = shop();
  const r = s.say(act('sale', { ...blockSharma, items: sujiChawal, billTotal: 500, udhaarAmount: 200, payKind: 'part' }));
  assert.match(r.reply.text, /₹500 ka bill, ₹300 mile, ₹200 udhaar/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1260);
  const e = lastEntry(s.ledger)!;
  assert.deepEqual([e.totalPaise, e.paidPaise, e.items.length], [50000, 30000, 2]);
});

test('PM sale 2 and 3: poora pay, poora udhaar', () => {
  const s = shop();
  s.say(act('sale', { ...blockSharma, items: sujiChawal, billTotal: 500, payKind: 'full_paid' }));
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1060, 'a fully paid bill does not change the balance');
  s.say(act('sale', { ...blockSharma, items: sujiChawal, billTotal: 500, payKind: 'full_udhaar' }));
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1560);
});

test('PM sale 4: a new customer is added only after haan, then the bill is read back', () => {
  const s = shop();
  const q = s.say(act('sale', { customerName: 'Sathvik', customerNameHi: 'सात्विक', customerDescriptor: 'F202', phone: '8833552277', items: sujiChawal, billTotal: 500, payKind: 'full_udhaar' }));
  assert.equal(q.pending?.kind, 'new_customer');
  assert.match(q.reply.text, /Sathvik \(F202\) naye customer hain\. Jod doon\?/);
  assert.equal(s.ledger.customers.length, 4);
  const draft = s.say(act('confirm'));
  assert.equal(s.ledger.customers.length, 5);
  assert.equal(draft.pending?.kind, 'confirm');
  s.say(act('confirm'));
  const sathvik = s.ledger.customers.find((c) => c.name === 'Sathvik')!;
  assert.equal(sathvik.phone, '8833552277');
  assert.deepEqual(sathvik.aliases, ['F202']);
  assert.equal(rs(s.ledger, sathvik.id), 500);
});

test('corrections while confirming change only that field', () => {
  const s = shop();
  s.say(
    act('sale', {
      ...blockSharma,
      payKind: 'full_udhaar',
      items: [
        { name: 'cheeni', nameHi: 'चीनी', qty: 2, unit: 'kg', price: null },
        { name: 'Surf', nameHi: 'Surf', qty: 1, unit: null, price: null },
      ],
    }),
  );
  const twoSurf = s.say(act('correction', { correctionField: 'item_qty', correctionItem: 'Surf', correctionValue: 2 }));
  assert.match(twoSurf.reply.text, /₹270 udhaar/);
  const cheaper = s.say(act('correction', { correctionValue: 250 }));
  assert.match(cheaper.reply.text, /₹250 udhaar/);
  assert.equal(rs(s.ledger, BLOCK), 1060);
  const no = s.say(act('deny'));
  assert.match(no.reply.text, /hata diya/);
  assert.equal(s.pending, null);
  assert.equal(rs(s.ledger, BLOCK), 1060);
});

test('an unclear reply never saves the draft', () => {
  const s = shop();
  s.say(act('payment', { ...blockSharma, amount: 500 }));
  const r = s.say(act('unclear'));
  assert.equal(r.reply.text, 'Haan ya nahi?');
  assert.equal(s.pending?.kind, 'confirm');
  assert.equal(rs(s.ledger, BLOCK), 1060);
});

test('PM corrections: fix the last bill, cancel by date, move a bill, save a phone number', () => {
  const s = shop();
  s.say(act('sale', { ...blockSharma, billTotal: 500, payKind: 'full_udhaar' }));
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1560);

  // "Abhi wali entry galat hai, 500 nahi 450 ka bill tha"
  const fix = s.say(act('edit_entry', { entryWhich: 'last', correctionField: 'bill_total', correctionValue: 450 }));
  assert.match(fix.reply.text, /₹500 ka bill ₹450 kar doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1510);
  assert.equal(lastEntry(s.ledger)!.history.length, 1, 'the old version is kept');

  // "Sharma ji ka 28 tareekh wala bill cancel karo" → which Sharma ji? → tap the chip
  const which = s.say(act('cancel_entry', { customerName: 'Sharma ji', entryWhich: 'date', entryDate: '2026-11-28' }));
  assert.equal(which.pending?.kind, 'choose_customer');
  const del = s.pick(BLOCK);
  assert.match(del.reply.text, /28 Nov ka ₹180 ka bill hata doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1330);
  assert.equal(s.ledger.entries.filter((e) => e.status === 'deleted').length, 1, 'deleted entries are kept, not erased');

  // "Aaj wala Gupta ji ka bill dairy waale Sharma ji ka tha"
  const move = s.say(act('move_entry', { customerName: 'Gupta ji', toCustomerName: 'Sharma ji', toCustomerDescriptor: 'dairy waale', entryWhich: 'date', entryDate: TODAY }));
  assert.match(move.reply.text, /Sharma ji dairy waale ke khate mein daal doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, GUPTA), 760);
  assert.equal(rs(s.ledger, DAIRY), 390);

  // "Pinky ke papa ka number 98290 11223 save karo": nobody by that name yet
  const pinky = s.say(act('update_customer', { customerName: 'Pinky ke papa', phone: '9829011223' }));
  assert.equal(pinky.pending?.kind, 'new_customer');
  s.say(act('confirm'));
  s.say(act('confirm'));
  assert.equal(s.ledger.customers.find((c) => c.name === 'Pinky ke papa')?.phone, '9829011223');
});

test('"nahi, 450 tha" on an open draft corrects the draft, not an older saved entry', () => {
  const s = shop();
  s.say(act('sale', { ...blockSharma, billTotal: 500, payKind: 'full_udhaar' }));
  const r = s.say(act('edit_entry', { entryWhich: 'last', correctionField: 'bill_total', correctionValue: 450 }));
  assert.match(r.reply.text, /₹450 udhaar\. Sahi hai\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1510);
});

test('PM questions', () => {
  const s = shop();
  const period = (from: string, to: string) => ({ periodFrom: from, periodTo: to });

  assert.match(s.say(act('report', { report: 'all_balances' })).reply.text, /Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300/);
  assert.match(s.say(act('report', { report: 'top_debtor' })).reply.text, /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060/);
  assert.match(s.say(act('report', { report: 'count_above', amount: 1000 })).reply.text, /^1 logon ka ₹1,000 se upar/);
  assert.match(s.say(act('report', { report: 'total_sales', ...period('2026-10-01', '2026-10-31') })).reply.text, /October mein ₹1,305 ki sale hui, 4 bill/);
  assert.match(s.say(act('report', { report: 'udhaar_given', ...period('2026-11-01', '2026-11-30') })).reply.text, /November mein ₹2,710 ka saaman udhaar gaya/);
  assert.match(s.say(act('report', { report: 'cash_vs_udhaar', ...period(TODAY, TODAY) })).reply.text, /Aaj ₹475 aaya \(cash ₹315, UPI ₹160\) aur ₹90 udhaar gaya/);
  assert.match(s.say(act('report', { report: 'top_item', ...period('2026-10-01', '2026-10-31') })).reply.text, /October mein sabse zyada Chawal bika, 3 bill mein/);
  assert.match(s.say(act('report', { report: 'compare_periods', ...period('2026-11-23', TODAY) })).reply.text, /₹1,550 ki sale, usse pehle ₹1,680\. ₹130 kam\./);
  assert.match(s.say(act('report', { report: 'customer_bills', customerName: 'Sharma ji', customerDescriptor: 'dairy waale', ...period('2026-11-01', TODAY) })).reply.text, /Sharma ji dairy waale ne November mein 2 baar saaman liya, kul ₹345/);
  assert.match(s.say(act('report', { report: 'last_payment', ...blockSharma })).reply.text, /26 Nov ko ₹500 diye the, UPI se/);

  // "Ye Sharma ji ka total kitna baaki hai?" has to ask which one first.
  const which = s.say(act('report', { report: 'customer_balance', customerName: 'Sharma ji' }));
  assert.equal(which.pending?.kind, 'choose_customer');
  assert.match(s.say(act('answer', { customerDescriptor: 'dairy waale' })).reply.text, /Sharma ji dairy waale ka ₹300 baaki hai/);
});

test('PM sending: this week\'s udhaar bill for one customer, and month-end bills', () => {
  const s = shop();
  const st = s.say(act('send_statement', { ...blockSharma, periodFrom: '2026-11-23', periodTo: TODAY }));
  assert.equal(st.card?.type, 'statement');
  assert.ok(st.card?.type === 'statement' && st.card.text.includes('28 Nov – ₹180 ka bill, poora udhaar\n2 kg cheeni, 1 Surf') && st.card.text.includes('Ab baaki: ₹1,060'));

  const ask = s.say(act('send_bills', { periodFrom: '2026-11-01', periodTo: '2026-11-30' }));
  assert.match(ask.reply.text, /November ke bill 3 logon ko bhejoon\?/);
  const go = s.say(act('confirm'));
  assert.deepEqual(go.view, { screen: 'bills', from: '2026-11-01', to: TODAY });
});

test('customer matching', () => {
  const { customers } = seedLedger(TODAY, NOW);
  const one = (name: string | null, d: string | null) => {
    const m = matchCustomer(customers, name, d);
    return m.kind === 'one' ? m.customer.id : m.kind;
  };
  assert.equal(one('Sharma ji', '2 number block waale'), BLOCK);
  assert.equal(one('sharma', 'block 2'), BLOCK);
  assert.equal(one('Sarma ji', 'do number block wale'), BLOCK, 'a small mishearing and a spoken number still match');
  assert.equal(one('Sharma ji', 'dairy waale'), DAIRY);
  assert.equal(one(null, 'mandir waale'), GUPTA);
  assert.equal(one('Sharma ji', null), 'many');
  assert.equal(one('Verma ji', null), 'c-verma');
  assert.equal(one('Pinky ke papa', null), 'none');
  const close = matchCustomer(customers, 'Barma ji', null);
  assert.ok(close.kind === 'many' && close.unsure, 'a name that only sounds close is asked about, not guessed');
});

test('helpers', () => {
  assert.equal(hindiNumber(1240), 'एक हज़ार दो सौ चालीस');
  assert.equal(hindiNumber(740), 'सात सौ चालीस');
  assert.equal(hindiNumber(105000), 'एक लाख पाँच हज़ार');
  const l = seedLedger(TODAY, NOW);
  assert.equal(allBalances(l)[0]!.customer.id, BLOCK);
  assert.equal(topItems(l, { from: '2026-11-01', to: TODAY })[0]!.name, 'Cheeni');
});

test('questions found by speaking to the app: least udhaar, last bill, one customer\'s totals, everyone\'s bills', () => {
  const s = shop();
  assert.match(s.say(act('report', { report: 'top_debtor', order: 'least' })).reply.text, /Sabse kam Sharma ji dairy waale ka baaki hai: ₹300/);
  assert.match(s.say(act('report', { report: 'top_debtor', order: 'most' })).reply.text, /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060/);
  assert.match(s.say(act('report', { report: 'last_bill', customerName: 'Gupta ji' })).reply.text, /Gupta ji mandir waale ne 29 Nov ko ₹135 ka saaman liya: Cheeni 1 kg, Surf 1 packet\. ₹45 diye, ₹90 udhaar\./);
  assert.match(s.say(act('report', { report: 'last_bill', customerName: 'Verma ji' })).reply.text, /Poora cash se diya, udhaar nahi\./);
  assert.match(s.say(act('report', { report: 'udhaar_given', customerName: 'Sharma ji', customerDescriptor: 'dairy waale', periodFrom: '2026-11-01', periodTo: TODAY })).reply.text, /Sharma ji dairy waale ne November mein ₹300 ka saaman udhaar liya/);
  assert.match(s.say(act('report', { report: 'payments_received', periodFrom: '2026-11-23', periodTo: TODAY })).reply.text, /₹500 udhaar wapas aaya/);
  assert.match(s.say(act('report', { report: 'customer_bills', periodFrom: TODAY, periodTo: TODAY })).reply.text, /Aaj 3 bill bane, kul ₹565/);
});

test('a follow-up with no name is about the customer just discussed, but only for questions', () => {
  const l = seedLedger(TODAY, NOW);
  const ctx = { today: TODAY, now: NOW, transcript: null, focusCustomerId: GUPTA };
  // "Unka kitna baaki hai?" right after talking about Gupta ji
  assert.match(step(l, null, act('report', { report: 'customer_balance' }), ctx).reply.text, /Gupta ji mandir waale ka ₹850 baaki hai/);
  assert.match(step(l, null, act('report', { report: 'last_bill' }), ctx).reply.text, /^Gupta ji mandir waale ne/);
  // A payment must still name its customer: guessing here would write money to a khata.
  const pay = step(l, null, act('payment', { amount: 200 }), ctx);
  assert.equal(pay.pending?.kind, 'ask_customer');
  // With nobody in focus, the question asks who.
  assert.equal(step(l, null, act('report', { report: 'customer_balance' }), { today: TODAY, now: NOW, transcript: null }).pending?.kind, 'ask_customer');
});

test('three different failures get three different messages', () => {
  const l = seedLedger(TODAY, NOW);
  const at = (heard: string | null) => ({ today: TODAY, now: NOW, transcript: null, heard });
  assert.match(step(l, null, act('unclear'), at('')).reply.text, /Awaaz saaf nahi aayi/);
  assert.match(step(l, null, act('unclear'), at('haan ji')).reply.text, /Awaaz saaf nahi aayi/);
  assert.match(step(l, null, act('unclear'), at('woh jo kal wala tha na uska')).reply.text, /Samajh nahi aaya/);
  assert.match(step(l, null, act('unsupported'), at('is mahine kitna munafa hua')).reply.text, /Yeh abhi mujhse nahi hoga/);
});

test('PM second list: a cash sale with no name, a return, who has not paid, top N', () => {
  const s = shop();
  const before = summary(s.ledger, { from: TODAY, to: TODAY });
  const customers = allBalances(s.ledger).length;

  // "300 ki bikri, cash": counts in the day's sales, goes in nobody's khata.
  const cash = s.say(act('sale', { billTotal: 300, payKind: 'full_paid', mode: 'cash' }));
  assert.match(cash.reply.text, /^Cash bikri\. ₹300 ka bill, poora cash se mila\. Sahi hai\?/);
  assert.match(s.say(act('confirm')).reply.text, /Likh diya\. Cash bikri ₹300\./);
  const afterCash = summary(s.ledger, { from: TODAY, to: TODAY });
  assert.equal(afterCash.salesPaise - before.salesPaise, 30000);
  assert.equal(afterCash.cashPaise - before.cashPaise, 30000);
  assert.equal(afterCash.udhaarPaise, before.udhaarPaise);
  assert.equal(allBalances(s.ledger).length, customers); // no new customer appeared
  // Udhaar with no name still asks whose khata.
  assert.equal(s.say(act('sale', { billTotal: 300, payKind: 'full_udhaar' })).pending?.kind, 'ask_customer');
  s.say(act('deny'));

  // "Sharma ji ne Surf wapas kiya, 90 kam karo"
  const surf = [{ name: 'Surf', nameHi: 'Surf', qty: null, unit: null, price: null }];
  const back = s.say(act('return', { ...blockSharma, items: surf, amount: 90 }));
  assert.match(back.reply.text, /Sharma ji 2 number block waale: Surf wapas, ₹90 kam karoon\?/);
  assert.equal(rs(s.ledger, BLOCK), 1060); // nothing saved before "haan"
  assert.match(s.say(act('confirm')).reply.text, /Wapsi likh di\. Sharma ji ka kul baaki ₹970\./);
  assert.equal(rs(s.ledger, BLOCK), 970);
  const afterReturn = summary(s.ledger, { from: TODAY, to: TODAY });
  assert.equal(afterReturn.salesPaise, afterCash.salesPaise - 9000); // a return takes the money off the day's sales
  assert.equal(afterReturn.sales, afterCash.sales); // and is not counted as a sale
  // With no amount said, the rate list prices what came back (Surf is ₹90 a packet).
  const byRate = s.say(act('return', { ...blockSharma, items: [{ ...surf[0]!, qty: 1 }] }));
  assert.match(byRate.reply.text, /₹90 kam karoon\?/);
  s.say(act('deny'));
  assert.equal(rs(s.ledger, BLOCK), 970);
  // A return is not the customer's "last bill".
  assert.doesNotMatch(s.say(act('report', { report: 'last_bill', ...blockSharma })).reply.text, /−/);

  // Who has not paid anything in the last 4 months, and in the last week.
  const l = seedLedger(TODAY, NOW);
  const ask = (a: Action) => step(l, null, a, { today: TODAY, now: NOW, transcript: null }).reply.text;
  assert.match(ask(act('report', { report: 'no_payment', periodFrom: '2026-07-29', periodTo: TODAY })), /sirf Sharma ji dairy waale ne koi payment nahi di\. ₹300 baaki hai\./);
  assert.match(ask(act('report', { report: 'no_payment', periodFrom: '2026-11-23', periodTo: TODAY })), /2 logon ne koi payment nahi di: Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\./);

  // "Top 3" by what is owed today, and "top 5 in November" by udhaar taken in November.
  assert.match(ask(act('report', { report: 'top_debtor', order: 'most', limit: 3 })), /^Sabse zyada baaki: Sharma ji 2 number block waale ₹1,060, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300\.$/);
  assert.match(ask(act('report', { report: 'top_debtor', order: 'most', limit: 5, periodFrom: '2026-11-01', periodTo: '2026-11-30' })), /^November mein sabse zyada udhaar: Sharma ji 2 number block waale ₹/);
  // No count and no period: the old single answer.
  assert.match(ask(act('report', { report: 'top_debtor', order: 'most' })), /Sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060/);
});

test('a new customer with no phone number is asked for one, once, and can skip it', () => {
  const s = shop();
  // Only adding a customer, no number said.
  s.say(act('new_customer', { customerName: 'Rakesh ji', customerNameHi: 'राकेश जी', customerDescriptor: 'mandir ke paas waale' }));
  const added = s.say(act('confirm'));
  assert.match(added.reply.text, /Rakesh ji jud gaye\. Phone number bata dijiye, WhatsApp ke liye\./);
  assert.equal(added.pending?.kind, 'ask_phone');
  // The number is read back and saved only on "haan".
  const read = s.say(act('answer', { phone: '9876501234' }));
  assert.match(read.reply.text, /Rakesh ji mandir ke paas waale ka number 9876501234 save karoon\?/);
  assert.equal(s.ledger.customers.find((c) => c.name === 'Rakesh ji')?.phone, null);
  s.say(act('confirm'));
  assert.equal(s.ledger.customers.find((c) => c.name === 'Rakesh ji')?.phone, '9876501234');

  // A new customer made during a sale: the sale is saved first, then the question. "Baad mein" skips it.
  s.say(act('sale', { customerName: 'Pinky ke papa', billTotal: 350, paidAmount: 150, payKind: 'part' }));
  s.say(act('confirm')); // add the customer
  const saved = s.say(act('confirm')); // save the bill
  assert.match(saved.reply.text, /^Likh diya\. Pinky ke papa ka kul baaki ₹200\. Phone number bata dijiye/);
  assert.equal(saved.pending?.kind, 'ask_phone');
  assert.match(s.say(act('deny')).reply.text, /Theek hai, baad mein\./);
  assert.equal(s.pending, null);
  // Their second entry does not ask again.
  s.say(act('sale', { customerName: 'Pinky ke papa', billTotal: 100, payKind: 'full_udhaar' }));
  const second = s.say(act('confirm'));
  assert.equal(second.pending, null);
  assert.doesNotMatch(second.reply.text, /Phone number/);

  // A new sale spoken instead of a number replaces the question; nothing is lost.
  s.say(act('sale', { customerName: 'Guddu ki mummy', billTotal: 80, payKind: 'full_udhaar' }));
  s.say(act('confirm'));
  assert.equal(s.say(act('confirm')).pending?.kind, 'ask_phone');
  const next = s.say(act('sale', { customerName: 'Verma ji', billTotal: 60, payKind: 'full_udhaar' }));
  assert.equal(next.pending?.kind, 'confirm');

  // A customer who already has a number is never asked (the seed customers all have one).
  const t = shop();
  t.say(act('sale', { ...blockSharma, billTotal: 100, payKind: 'full_udhaar' }));
  assert.equal(t.say(act('confirm')).pending, null);

  // A number said in reply to "Jod doon?" is kept and read back, and still needs the yes.
  const u = shop();
  u.say(act('new_customer', { customerName: 'Mohan ji' }));
  const withNumber = u.say(act('answer', { phone: '9811122233' }));
  assert.match(withNumber.reply.text, /Mohan ji, number 9811122233\. Jod doon\?/);
  assert.equal(u.ledger.customers.length, 4);
  const done = u.say(act('confirm'));
  assert.equal(u.ledger.customers.find((c) => c.name === 'Mohan ji')?.phone, '9811122233');
  assert.equal(done.pending, null); // has a number now, so no question
});

test('"nahi, paise de diye" on an udhaar draft makes it paid (found by the PM on the live link)', () => {
  const cheeni = [{ name: 'cheeni', nameHi: 'चीनी', qty: 2, unit: 'kg', price: null }];
  const start = () => {
    const s = shop();
    // "Sharma ji ne 2 kilo cheeni li": nothing said about paying, so the draft is udhaar.
    assert.match(s.say(act('sale', { ...blockSharma, items: cheeni })).reply.text, /Cheeni 2 kg\. ₹90 udhaar\. Sahi hai\?/);
    return s;
  };
  const paid = /Cheeni 2 kg\. ₹90 ka bill, poora (cash|UPI) se mila\. Sahi hai\?/;

  // The form the model is asked to return.
  let s = start();
  assert.match(s.say(act('correction', { correctionField: 'paid_amount', payKind: 'full_paid' })).reply.text, paid);
  assert.match(s.say(act('confirm')).reply.text, /Likh diya\. Sharma ji ka kul baaki ₹1,060\./); // nothing added to the khata
  assert.equal(rs(s.ledger, BLOCK), 1060);
  assert.equal(lastEntry(s.ledger)?.paidPaise, 9000);

  // The two other forms the model was seen returning for the same words: both must work too.
  s = start();
  assert.match(s.say(act('correction', { correctionField: 'mode', mode: 'cash' })).reply.text, paid);
  s = start();
  assert.match(s.say(act('correction', { settleAll: true, customerName: 'Sharma ji' })).reply.text, paid);
  s = start();
  assert.match(s.say(act('correction', { payKind: 'full_paid', mode: 'upi' })).reply.text, /poora UPI se mila/);
  s = start();
  assert.match(s.say(act('correction', { correctionField: 'paid_amount' })).reply.text, paid); // the field alone, no number
  // Seen on the live link: the model copies the draft's total and items back next to "fully paid".
  s = start();
  assert.match(s.say(act('correction', { correctionField: 'paid_amount', payKind: 'full_paid', billTotal: 90, items: cheeni })).reply.text, paid);
  s = start();
  assert.match(s.say(act('correction', { payKind: 'full_paid', billTotal: 90, items: cheeni })).reply.text, paid);
  // A number still means that number: "nahi, 50 diye the".
  s = start();
  assert.match(s.say(act('correction', { correctionField: 'paid_amount', correctionValue: 50 })).reply.text, /₹50 mile, ₹40 udhaar/);

  // The other way round: a paid draft, "nahi, udhaar likho".
  s = shop();
  s.say(act('sale', { ...blockSharma, items: cheeni, payKind: 'full_paid' }));
  assert.match(s.say(act('correction', { correctionField: 'udhaar_amount', payKind: 'full_udhaar' })).reply.text, /₹90 udhaar\. Sahi hai\?/);

  // On a part-paid draft, a mode correction only changes the mode.
  s = shop();
  s.say(act('sale', { ...blockSharma, billTotal: 500, paidAmount: 200, payKind: 'part' }));
  assert.match(s.say(act('correction', { correctionField: 'mode', mode: 'upi' })).reply.text, /₹200 mile, ₹300 udhaar/);

  // A saved entry: "abhi wali entry mein poora paisa de diya tha".
  s = start();
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1150);
  s.say(act('edit_entry', { entryWhich: 'last', payKind: 'full_paid' }));
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1060);
});

test('thanks and a greeting get a polite answer by the shop\'s name', () => {
  const s = shop();
  assert.equal(s.say(act('thanks')).reply.text, 'Ji, dhanyawaad Gupta ji.');
  assert.equal(s.say(act('thanks')).reply.speak, 'जी, धन्यवाद गुप्ता जी।');
  assert.equal(s.say(act('greeting')).reply.text, 'Namaste Gupta ji. Boliye, kya likhna hai?');
  // With a draft waiting, thanks does not save and does not throw the draft away.
  s.say(act('sale', { ...blockSharma, billTotal: 100, payKind: 'full_udhaar' }));
  const stay = s.say(act('thanks'));
  assert.equal(stay.pending?.kind, 'confirm');
  assert.equal(rs(s.ledger, BLOCK), 1060);
  s.say(act('deny'));
  // After the optional phone question, "dhanyawaad" just ends it.
  s.say(act('new_customer', { customerName: 'Rakesh ji' }));
  assert.equal(s.say(act('confirm')).pending?.kind, 'ask_phone');
  const bye = s.say(act('thanks'));
  assert.equal(bye.reply.text, 'Ji, dhanyawaad Gupta ji.');
  assert.equal(bye.pending, null);
});

test('bugs found by playing whole conversations (2026-11-30)', () => {
  const cheeni = [{ name: 'cheeni', nameHi: 'चीनी', qty: 1, unit: 'kg', price: null }];

  // A new request while a bill waits for "haan": the bill is not saved, and the app says so.
  let s = shop();
  s.say(act('sale', { ...blockSharma, items: cheeni }));
  const next = s.say(act('payment', { customerName: 'Verma ji', amount: 50 }));
  assert.match(next.reply.text, /^Pichla wala save nahi hua\. Verma ji school ke paas se ₹50 mile/);
  assert.equal(rs(s.ledger, BLOCK), 1060);
  // A question asked with nothing waiting has no such notice.
  assert.doesNotMatch(shop().say(act('report', { report: 'all_balances' })).reply.text, /save nahi hua/);

  // "Nahi nahi, dairy waale Sharma ji": the draft moves to the other customer, in either form the model returns.
  for (const intent of ['correction', 'answer'] as const) {
    s = shop();
    s.say(act('sale', { ...blockSharma, items: cheeni }));
    assert.match(s.say(act(intent, { customerName: 'Sharma ji', customerDescriptor: 'dairy waale' })).reply.text, /^Sharma ji dairy waale\. Cheeni 1 kg\. ₹45 udhaar/);
    s.say(act('confirm'));
    assert.equal(rs(s.ledger, BLOCK), 1060);
    assert.equal(rs(s.ledger, DAIRY), 345);
  }

  // "Pehle waale" / "doosre waale" pick by position, in Roman or Hindi script, even when the model returns nothing.
  const pick = (heard: string) => {
    const t = shop();
    t.say(act('payment', { customerName: 'Sharma ji', amount: 200 }));
    return step(t.ledger, t.pending, act('answer'), { today: TODAY, now: NOW, transcript: null, heard }).reply.text;
  };
  assert.match(pick('पहले वाले।'), /Sharma ji 2 number block waale se ₹200 mile/);
  assert.match(pick('doosre waale'), /Sharma ji dairy waale se ₹200 mile/);
  assert.match(pick('2 number block waale'), /Kaunse\?/); // a number is not a position; with no descriptor it asks again

  // "Ye wala bill to dairy waale Sharma ji ka tha": only the right owner is named; the last bill moves.
  s = shop();
  s.say(act('sale', { ...blockSharma, items: cheeni }));
  s.say(act('confirm'));
  assert.match(s.say(act('move_entry', { customerName: 'Sharma ji', customerDescriptor: 'dairy waale' })).reply.text, /Sharma ji dairy waale ke khate mein daal doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1060);
  assert.equal(rs(s.ledger, DAIRY), 345);
  // The same, when the model puts the right owner in the "to" fields.
  s = shop();
  s.say(act('sale', { ...blockSharma, items: cheeni }));
  s.say(act('confirm'));
  assert.match(s.say(act('move_entry', { toCustomerName: 'Sharma ji', toCustomerDescriptor: 'dairy waale', entryWhich: 'last' })).reply.text, /Sharma ji dairy waale ke khate mein daal doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, DAIRY), 345);

  // And when it writes the one name it heard in both places.
  s = shop();
  s.say(act('sale', { ...blockSharma, items: cheeni }));
  s.say(act('confirm'));
  assert.match(s.say(act('move_entry', { customerName: 'Sharma ji', customerDescriptor: 'dairy waale', toCustomerName: 'Sharma ji', toCustomerDescriptor: 'dairy waale', entryWhich: 'last' })).reply.text, /Sharma ji dairy waale ke khate mein daal doon\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, BLOCK), 1060);

  // "Unhone is mahine kitna udhaar liya?" is about the customer just discussed; without the pronoun it is the shop.
  const l = seedLedger(TODAY, NOW);
  const nov = { periodFrom: '2026-11-01', periodTo: TODAY };
  const about = (heard: string) => step(l, null, act('report', { report: 'udhaar_given', ...nov }), { today: TODAY, now: NOW, transcript: null, heard, focusCustomerId: DAIRY }).reply.text;
  assert.match(about('उन्होंने इस महीने कितना उधार लिया?'), /^Sharma ji dairy waale ne November mein ₹300 ka saaman udhaar liya/);
  assert.match(about('unhone is mahine kitna udhaar liya?'), /^Sharma ji dairy waale ne/);
  assert.match(about('इस महीने कितना उधार गया?'), /^November mein ₹\S+ ka saaman udhaar gaya/);
  // The single "who owes the most" answer remembers who it named.
  assert.equal(step(l, null, act('report', { report: 'top_debtor', order: 'most' }), { today: TODAY, now: NOW, transcript: null }).about, BLOCK);

  // "2 maggi" must not match "2 number block waale" on the digit.
  assert.equal(matchCustomer(l.customers, null, '2 maggi').kind, 'none');
  assert.equal(matchCustomer(l.customers, null, 'block 2 waale').kind, 'one');
  assert.equal(matchCustomer(l.customers, null, '2 number waale').kind, 'one');
});

test('a phone number must be exactly ten digits; eleven is asked again, never trimmed', () => {
  const s = shop();
  const eleven = s.say(act('update_customer', { customerName: 'Verma ji', phone: '98290112223' }));
  assert.match(eleven.reply.text, /Poora 10 ank ka number boliye/);
  assert.equal(eleven.pending?.kind, 'ask_phone');
  assert.match(s.say(act('answer', { phone: '9829011223' })).reply.text, /ka number 9829011223 save karoon\?/);
  // The same at "Jod doon?": an 11-digit number is not kept.
  const t = shop();
  t.say(act('new_customer', { customerName: 'Mohan ji' }));
  assert.match(t.say(act('answer', { phone: '98111222333' })).reply.text, /Jod doon\? Haan ya nahi\?/);
});

test('the three demo questions build on each other: November udhaar, "inme se sabse zyada", "inka October mein"', () => {
  const l = seedLedger(TODAY, NOW);
  const NOV = { from: '2026-11-01', to: '2026-11-30' };
  const at = (heard: string, extra: object = {}) => ({ today: TODAY, now: NOW, transcript: null, heard, ...extra });

  // 1. The total, then who took how much.
  const q1 = step(l, null, act('report', { report: 'udhaar_given', periodFrom: NOV.from, periodTo: NOV.to }), at('November me total udhaar kitna tha?'));
  assert.equal(q1.reply.text, 'November mein ₹2,710 ka saaman udhaar gaya: Sharma ji 2 number block waale ₹1,560, Gupta ji mandir waale ₹850, Sharma ji dairy waale ₹300.');

  // 2. "Inme se": the model sends no period. The period of the question before is used, and the person is remembered.
  const q2 = step(l, null, act('report', { report: 'top_debtor', order: 'most' }), at('Inme se sabse zyada udhaar kiska tha?', { lastPeriod: NOV }));
  assert.equal(q2.reply.text, 'November mein sabse zyada udhaar Sharma ji 2 number block waale ne liya: ₹1,560.');
  assert.equal(q2.about, BLOCK);
  // Without "inme se" it is who owes the most today, as before.
  assert.match(step(l, null, act('report', { report: 'top_debtor', order: 'most' }), at('Sabse zyada udhaar kiska hai?', { lastPeriod: NOV })).reply.text, /ka baaki hai: ₹1,060/);

  // 3. "Inka October mein": comes back as a balance question with a period; it means the udhaar taken in October.
  const oct = { periodFrom: '2026-10-01', periodTo: '2026-10-31' };
  for (const report of ['customer_balance', 'udhaar_given'] as const) {
    const q3 = step(l, null, act('report', { report, ...oct }), at('इनका अक्टूबर में कितना उधार था?', { focusCustomerId: BLOCK }));
    assert.equal(q3.reply.text, 'Sharma ji 2 number block waale ne October mein ₹400 ka saaman udhaar liya.');
  }
  // A plain balance question is still a balance, also with a stray "aaj".
  assert.match(step(l, null, act('report', { report: 'customer_balance', ...blockSharma }), at('Sharma ji ka kitna baaki hai?')).reply.text, /ka ₹1,060 baaki hai/);
  assert.match(step(l, null, act('report', { report: 'customer_balance', ...blockSharma, periodFrom: TODAY, periodTo: TODAY }), at('Aaj Sharma ji ka kitna baaki hai?')).reply.text, /ka ₹1,060 baaki hai/);
  // The October udhaar was paid back in October: the balance did not move.
  assert.equal(rs(l, BLOCK), 1060);
});

test('"unke khate mein" on a sale uses the customer just discussed; without those words it never does', () => {
  const l = seedLedger(TODAY, NOW);
  const surf = [{ name: 'Surf', nameHi: 'Surf', qty: 1, unit: null, price: null }];
  const sale = act('sale', { items: surf, payKind: 'full_udhaar' });
  const at = (heard: string) => ({ today: TODAY, now: NOW, transcript: null, heard, focusCustomerId: GUPTA });
  // Points back: the draft is for Gupta ji, and the read-back says so before anything is saved.
  assert.match(step(l, null, sale, at('Ek Surf likh do unke khate mein, udhaar')).reply.text, /^Gupta ji mandir waale\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/);
  assert.match(step(l, null, sale, at('एक Surf और लिख दो उनके खाते में, उधार।')).reply.text, /^Gupta ji mandir waale\./);
  // No pointing words: udhaar asks whose khata, and a paid sale is a counter sale. The customer in focus is not used.
  assert.equal(step(l, null, sale, at('Ek Surf likh do, udhaar')).pending?.kind, 'ask_customer');
  assert.match(step(l, null, act('sale', { items: surf, payKind: 'full_paid', mode: 'cash' }), at('Ek Surf bika, cash')).reply.text, /^Cash bikri\./);
  // A paid sale that points back is that customer's, not a counter sale.
  assert.match(step(l, null, act('sale', { items: surf, payKind: 'full_paid', mode: 'cash' }), at('Unhone ek Surf liya, cash diya')).reply.text, /^Gupta ji mandir waale\. Surf 1 packet\. ₹90 ka bill, poora cash se mila/);
});

test('"usi mahine" and "inme se" use the period of the question just before, whatever the model wrote', () => {
  const l = seedLedger(TODAY, NOW);
  const OCT = { from: '2026-10-01', to: '2026-10-31' };
  // The model went back two questions and wrote November. The last question was about October.
  const r = step(l, null, act('report', { report: 'payments_received', periodFrom: '2026-11-01', periodTo: '2026-11-30' }), { today: TODAY, now: NOW, transcript: null, heard: 'Usi mahine kitna udhaar wapas aaya?', lastPeriod: OCT });
  assert.equal(r.reply.text, 'October mein ₹645 udhaar wapas aaya.');
  const hi = step(l, null, act('report', { report: 'payments_received' }), { today: TODAY, now: NOW, transcript: null, heard: 'उसी महीने कितना उधार वापस आया?', lastPeriod: OCT });
  assert.equal(hi.reply.text, 'October mein ₹645 udhaar wapas aaya.');
  // A period said outright is not touched.
  const own = step(l, null, act('report', { report: 'payments_received', periodFrom: '2026-11-01', periodTo: '2026-11-30' }), { today: TODAY, now: NOW, transcript: null, heard: 'November mein kitna udhaar wapas aaya?', lastPeriod: OCT });
  assert.match(own.reply.text, /^November mein ₹500 udhaar wapas aaya/);
});

test('a request repeated as the reply to the app\'s question is the reply, not a new nameless entry', () => {
  // "Bill kitne ka hai?" -> "dedh sau" comes back as a sale with total 150 and no customer.
  let s = shop();
  s.say(act('sale', { customerName: 'Sharma ji', customerDescriptor: 'dairy waale', payKind: 'full_udhaar' }));
  assert.equal(s.pending?.kind, 'ask_amount');
  assert.match(s.say(act('sale', { billTotal: 150 })).reply.text, /^Sharma ji dairy waale\. ₹150 udhaar\. Sahi hai\?/);
  s.say(act('confirm'));
  assert.equal(rs(s.ledger, DAIRY), 450);

  // "Kitne rupaye diye?" -> "200" comes back as a payment with amount 200 and no customer.
  s = shop();
  s.say(act('payment', { customerName: 'Verma ji' }));
  assert.match(s.say(act('payment', { amount: 200 })).reply.text, /^Verma ji school ke paas se ₹200 mile/);

  // "Kiske khate mein?" -> "Verma ji" comes back as the payment again, now with the name.
  s = shop();
  s.say(act('payment', { amount: 200 }));
  assert.equal(s.pending?.kind, 'ask_customer');
  assert.match(s.say(act('payment', { customerName: 'Verma ji' })).reply.text, /^Verma ji school ke paas se ₹200 mile/);

  // A draft is open and the change comes back as the sale again: it corrects the draft.
  s = shop();
  s.say(act('sale', { customerName: 'Gupta ji', billTotal: 450, paidAmount: 200, payKind: 'part' }));
  assert.match(s.say(act('sale', { paidAmount: 250 })).reply.text, /₹450 ka bill, ₹250 mile, ₹200 udhaar/);
  assert.equal(rs(s.ledger, GUPTA), 850);

  // A request that names its own customer is a new request, as before.
  s = shop();
  s.say(act('sale', { customerName: 'Sharma ji', customerDescriptor: 'dairy waale', payKind: 'full_udhaar' }));
  assert.match(s.say(act('sale', { customerName: 'Gupta ji', billTotal: 100, payKind: 'full_udhaar' })).reply.text, /^Gupta ji mandir waale\. ₹100 udhaar/);
});

test('"aur ek Surf bhi likh do" carries on in the same khata; a phone number can be asked', () => {
  const s = shop();
  const surf = [{ name: 'Surf', nameHi: 'Surf', qty: 1, unit: null, price: null }];
  const l = seedLedger(TODAY, NOW);
  const at = (heard: string, focus: string | null = 'c-verma') => ({ today: TODAY, now: NOW, transcript: null, heard, focusCustomerId: focus });
  // Right after Verma ji's bill: "aur ... bhi" is Verma ji again, and the read-back says so.
  assert.match(step(l, null, act('sale', { items: surf }), at('Aur ek Surf bhi likh do')).reply.text, /^Verma ji school ke paas\. Surf 1 packet\. ₹90 udhaar\. Sahi hai\?/);
  assert.match(step(l, null, act('sale', { items: surf }), at('और एक Surf भी लिख दो।')).reply.text, /^Verma ji school ke paas\./);
  assert.match(step(l, null, act('payment', { amount: 100 }), at('Aur 100 aur diye')).reply.text, /^Verma ji school ke paas se ₹100 mile/);
  // A plain new sentence is still nobody's, and so is "aur ... bhi" when nobody was being discussed.
  assert.match(step(l, null, act('sale', { items: surf, payKind: 'full_paid', mode: 'cash' }), at('Ek Surf bika, cash')).reply.text, /^Cash bikri\./);
  assert.match(step(l, null, act('sale', { items: surf }), at('Aur ek Surf bhi bika', null)).reply.text, /^Cash bikri\./);
  // A name in the sentence always wins over carrying on.
  assert.match(step(l, null, act('sale', { customerName: 'Gupta ji', items: surf }), at('Aur Gupta ji ko bhi ek Surf')).reply.text, /^Gupta ji mandir waale\./);

  // "Uska phone number kya hai?"
  assert.equal(s.say(act('report', { report: 'customer_phone', customerName: 'Verma ji' })).reply.text, 'Verma ji school ke paas ka number 98765 43212 hai.');
});

test('everyday ways of pointing back at a person: "inne", "इनने", "unpe", "इनसे" (reported from the live link)', () => {
  const l = seedLedger(TODAY, NOW);
  const nov = { periodFrom: '2026-11-01', periodTo: '2026-11-30' };
  const ask = (heard: string, report: Action['report'] = 'total_sales') => step(l, null, act('report', { report, ...nov }), { today: TODAY, now: NOW, transcript: null, heard, focusCustomerId: DAIRY }).reply.text;
  // The sentence that failed: it was answered for the whole shop.
  assert.match(ask('और November में कितना लिया है इनने?'), /^Sharma ji dairy waale ne November mein ₹345 ka saaman liya, 2 bill\./);
  for (const heard of ['Aur November me kitna liya hai inne?', 'unne November me kitna liya?', 'उनने नवंबर में कितना लिया?', 'इन्होंने नवंबर में कितना लिया?', 'isne November me kitna liya?', 'उसने नवंबर में कितना लिया?']) {
    assert.match(ask(heard), /^Sharma ji dairy waale ne/, heard);
  }
  assert.match(ask('inpe November me kitna udhaar chadha?', 'udhaar_given'), /^Sharma ji dairy waale ne November mein ₹300/);
  assert.match(ask('इनसे नवंबर में कितना वापस आया?', 'payments_received'), /^Sharma ji dairy waale ne November mein ₹0 wapas diye/);
  // No pointing word: the whole shop. "Inme se" and "is mahine" are not people.
  for (const heard of ['November me kitni sale hui?', 'Is mahine kitni sale hui?', 'इस महीने कितनी sale हुई?', 'Inme se sabse zyada kya tha?', 'उस दिन कितनी sale हुई?']) {
    assert.match(ask(heard), /^November mein ₹3,230 ki sale hui/, heard);
  }

  // "Aur ... bhi" carries on only when the turn just before was about that customer.
  const surf = [{ name: 'Surf', nameHi: 'Surf', qty: 1, unit: null, price: null }];
  const sale = (focusFresh: boolean) => step(l, null, act('sale', { items: surf }), { today: TODAY, now: NOW, transcript: null, heard: 'Aur ek Surf bhi likh do', focusCustomerId: DAIRY, focusFresh }).reply.text;
  assert.match(sale(true), /^Sharma ji dairy waale\./);
  assert.match(sale(false), /^Cash bikri\./);
});

test('"aur October mein?" right after an answer about one customer stays with that customer', () => {
  const l = seedLedger(TODAY, NOW);
  const oct = act('report', { report: 'udhaar_given', periodFrom: '2026-10-01', periodTo: '2026-10-31' });
  const at = (heard: string, focusFresh: boolean) => ({ today: TODAY, now: NOW, transcript: null, heard, focusCustomerId: BLOCK, focusFresh });
  assert.match(step(l, null, oct, at('और October में?', true)).reply.text, /^Sharma ji 2 number block waale ne October mein ₹400 ka saaman udhaar liya/);
  assert.match(step(l, null, oct, at('Aur October me?', true)).reply.text, /^Sharma ji 2 number block waale ne October mein ₹400/);
  // The turn before was about the whole shop: so is this one.
  assert.match(step(l, null, oct, at('Aur October me?', false)).reply.text, /^October mein ₹645 ka saaman udhaar gaya/);
  // A fresh question with no "aur" is about the whole shop even right after a customer.
  assert.match(step(l, null, oct, at('October me total udhaar kitna tha?', true)).reply.text, /^October mein ₹645 ka saaman udhaar gaya/);
});
