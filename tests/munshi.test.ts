// Munshi ji's voice: the wording around the engine's facts. The facts themselves are tested in engine.test.ts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Action, emptyAction } from '../shared/action.ts';
import { applyOps, balancePaise } from '../src/ledger/ledger.ts';
import { seedLedger } from '../src/ledger/seed.ts';
import type { Ledger } from '../src/ledger/types.ts';
import { type Pending, type StepResult, choose, step } from '../src/voice/engine.ts';
import { type MunshiMemory, freshMunshi, inMunshiVoice } from '../src/voice/munshi.ts';

const TODAY = '2026-11-29';
const NOW = Date.parse('2026-11-29T12:00:00+05:30');
const act = (intent: Action['intent'], fields: Partial<Action> = {}): Action => ({ ...emptyAction(intent), ...fields });
const block = { customerName: 'Sharma ji', customerDescriptor: '2 number block waale' };

/** A shop that talks: the engine decides, Munshi ji says it. Returns what the shopkeeper sees and hears. */
function shop(start: Ledger = seedLedger(TODAY, NOW)) {
  let ledger = start;
  let pending: Pending | null = null;
  let memory: MunshiMemory = freshMunshi();
  let tick = 0;
  const say = (r: StepResult, action: Action | null, before: Pending | null) => {
    const ledgerBefore = ledger;
    ledger = applyOps(ledger, r.ops);
    pending = r.pending;
    const voiced = inMunshiVoice({ result: r, action, before, ledgerBefore, ledgerAfter: ledger, today: TODAY }, memory);
    memory = voiced.memory;
    return voiced.reply;
  };
  return {
    say: (a: Action, heard = '') => {
      const before = pending;
      return say(step(ledger, before, a, { today: TODAY, now: NOW + ++tick, transcript: null, heard }), a, before);
    },
    pick: (id: string) => {
      const before = pending;
      return say(choose(ledger, before!, id, { today: TODAY, now: NOW + ++tick, transcript: null }), null, before);
    },
    get ledger() {
      return ledger;
    },
  };
}

test('a sale: he reads it back and asks once, then says it is done and asks what else', () => {
  const s = shop();
  const back = s.say(act('sale', { ...block, billTotal: 500, udhaarAmount: 200, payKind: 'part' }));
  assert.equal(back.text, 'Ji Gupta ji, Sharma ji 2 number block waale. ₹500 ka bill, ₹300 mile, ₹200 udhaar. Likh doon?');
  assert.equal(back.speak, 'जी गुप्ता जी, दो नंबर ब्लॉक वाले शर्मा जी, पाँच सौ रुपये का बिल, तीन सौ रुपये मिले, दो सौ रुपये उधार। लिख दूँ?');
  // A correction: "achha achha", and he asks again.
  const fixed = s.say(act('correction', { correctionField: 'bill_total', correctionValue: 450 }));
  assert.match(fixed.text, /^Achha achha, Sharma ji 2 number block waale\. ₹450 ka bill, .* Ab sahi hai\?$/);
  const done = s.say(act('confirm'));
  assert.match(done.text, /^(Ji|Theek hai|Haan ji), likh diya\. Sharma ji ka kul baaki ₹\S+\. Aur kuch karna hai\?$/);
  assert.match(done.speak, /और कुछ करना है\?$/);
});

test('the numbers and names are the engine\'s, untouched', () => {
  const s = shop();
  s.say(act('payment', { ...block, amount: 500, mode: 'upi' }));
  const done = s.say(act('confirm'));
  assert.match(done.text, /likh diya\. Ab ₹560 baaki\./);
  assert.equal(balancePaise(s.ledger, 'c-sharma-block'), 56000);
  assert.match(s.say(act('report', { report: 'customer_balance', customerName: 'Gupta ji' })).text, /Gupta ji mandir waale ka ₹850 baaki hai\. Aur kuch karna hai\?$/);
});

test('he does not start two lines the same way, and says "Gupta ji" only every third line', () => {
  const s = shop();
  const lines = [
    s.say(act('report', { report: 'customer_balance', customerName: 'Gupta ji' })).text,
    s.say(act('report', { report: 'customer_balance', customerName: 'Verma ji' })).text,
    s.say(act('report', { report: 'top_debtor', order: 'most' })).text,
    s.say(act('report', { report: 'customer_balance', ...block })).text,
    s.say(act('report', { report: 'top_debtor', order: 'least' })).text,
    s.say(act('report', { report: 'customer_balance', customerName: 'Gupta ji' })).text,
  ];
  const first = lines.map((l) => l.split(',')[0]!.replace(' Gupta ji', ''));
  for (let i = 1; i < first.length; i++) assert.notEqual(first[i], first[i - 1], lines.join(' | '));
  const withName = lines.map((l) => /^\S+( \S+)? Gupta ji,/.test(l) || /^(Ji|Haan|Achha) Gupta ji,/.test(l));
  assert.deepEqual(withName, [true, false, false, true, false, false], lines.join(' | '));
  assert.equal(lines[2], 'Achha, sabse zyada Sharma ji 2 number block waale ka baaki hai: ₹1,060. Aur kuch karna hai?');
});

test('a payment is "jama", a delete asks "pakka?", a cleared khata gets a "waah"', () => {
  const s = shop();
  assert.match(s.say(act('payment', { customerName: 'Gupta ji', settleAll: true })).text, /Gupta ji mandir waale se ₹850 mile, cash\. Jama kar doon\?$/);
  assert.match(s.say(act('confirm')).text, /^Waah, Gupta ji ka khata saaf ho gaya\. Aur kuch karna hai\?$/);
  assert.match(s.say(act('cancel_entry', { entryWhich: 'last' })).text, /hata doon\? Pakka\?$/);
});

test('the first sale of the day is the bohni', () => {
  // A shop with nothing sold today yet.
  const seeded = seedLedger(TODAY, NOW);
  const s = shop({ ...seeded, entries: seeded.entries.filter((e) => e.date !== TODAY) });
  s.say(act('sale', { billTotal: 300, payKind: 'full_paid', mode: 'cash' }));
  assert.equal(s.say(act('confirm')).text, 'Bohni ho gayi Gupta ji! Likh diya. Cash bikri ₹300. Aur kuch karna hai?');
  // The second sale is an ordinary one.
  s.say(act('sale', { billTotal: 100, payKind: 'full_paid', mode: 'cash' }));
  assert.doesNotMatch(s.say(act('confirm')).text, /Bohni/);
});

test('his own lines: greeting, thanks, not heard, cannot do, which customer', () => {
  const s = shop();
  assert.equal(s.say(act('greeting')).text, 'Ram Ram Gupta ji! Boliye, aaj kya likhna hai?');
  assert.equal(s.say(act('unclear'), '').text, 'Maaf kijiye Gupta ji, awaaz saaf nahi aayi. Thoda phir se boliye?');
  assert.equal(s.say(act('unclear'), 'woh jo kal wala tha na uska').text, 'Maaf kijiye Gupta ji, samajh nahi aaya. Thoda alag tarah se boliye?');
  assert.equal(s.say(act('unsupported')).text, 'Gupta ji, yeh hisaab hum nahi rakhte. Hum bas bikri, udhaar aur payment ka hisaab rakhte hain.');
  // The shopkeeper is done: he thanks them back and asks nothing more.
  assert.equal(s.say(act('thanks')).text, 'Ji, dhanyawaad Gupta ji.');
  // A question the app must ask stays short and plain.
  assert.equal(s.say(act('payment', { customerName: 'Sharma ji', amount: 200 })).text, 'Kaunse Sharma ji? 2 number block waale ya dairy waale?');
  assert.match(s.pick('c-sharma-dairy').text, /Sharma ji dairy waale se ₹200 mile, cash\. Jama kar doon\?$/);
});

test('a long answer is not made longer, and a question already asked is not followed by another', () => {
  const s = shop();
  const long = s.say(act('report', { report: 'udhaar_given', periodFrom: '2026-11-01', periodTo: '2026-11-30' })).text;
  assert.doesNotMatch(long, /Aur kuch karna hai/);
  // A new customer's first bill ends with the phone question, so "aur kuch" is not added.
  s.say(act('sale', { customerName: 'Ramesh ji', billTotal: 90, payKind: 'full_udhaar' }));
  s.say(act('confirm'));
  const saved = s.say(act('confirm')).text;
  assert.match(saved, /Phone number bata dijiye/);
  assert.doesNotMatch(saved, /Aur kuch karna hai/);
});
