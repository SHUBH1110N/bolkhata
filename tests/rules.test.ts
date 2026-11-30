// Tests for the server pieces that run without any API key: the rule parser (server/rules.ts), plus two small
// guards on the model call's fixed parts (the date table and the JSON schema), which have no key-free test otherwise.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyAction, type PendingSummary } from '../shared/action.ts';
import { afterModel, cleanAction, keepOnlySaid, wasSaid } from '../server/llm.ts';
import { ACTION_JSON_SCHEMA, buildUserMessage, dateTable } from '../server/prompt.ts';
import { toRoman } from '../shared/translit.ts';
import { fastYesNo, parseWithRules, yesNo } from '../server/rules.ts';
import { FIXTURES, fixtureContext, mismatches } from './fixtures/pm-sentences.ts';

const CONFIRM: PendingSummary = { kind: 'confirm', summary: 'Draft bill: Sharma ji, total 180, udhaar 180' };
const NEW_CUSTOMER: PendingSummary = { kind: 'new_customer', summary: 'Pinky ke papa is new. Add?' };
const ASK_PHONE: PendingSummary = { kind: 'ask_phone', summary: 'Phone number for Pinky ke papa?' };

describe('yes / no words', () => {
  it('knows yes in Roman and Devanagari', () => {
    for (const t of ['haan', 'Haan.', 'haan ji', 'ji haan', 'theek hai', 'sahi hai', 'ok', 'likh do', 'haan haan theek hai', 'हाँ', 'हां', 'हाँ।', 'जी हाँ', 'ठीक है', 'सही है']) {
      assert.equal(yesNo(t), 'confirm', t);
    }
  });

  it('knows no in Roman and Devanagari', () => {
    for (const t of ['nahi', 'Nahin!', 'nahi nahi', 'galat', 'galat hai', 'cancel', 'cancel karo', 'ruko', 'mat likho', 'नहीं', 'नही', 'गलत', 'ग़लत है', 'रुको', 'मत लिखो']) {
      assert.equal(yesNo(t), 'deny', t);
    }
  });

  it('leaves anything longer to the model', () => {
    for (const t of ['nahi, 450 tha', 'nahi, Surf do the', 'haan lekin 200 diye', 'haan cancel', 'Sharma ji', '500', '', '   ', 'नहीं, 150 था']) {
      assert.equal(yesNo(t), null, t);
    }
  });
});

describe('the yes/no shortcut before the model', () => {
  it('answers a confirm or new-customer question', () => {
    assert.equal(fastYesNo('haan', CONFIRM)?.intent, 'confirm');
    assert.equal(fastYesNo('नहीं', CONFIRM)?.intent, 'deny');
    assert.equal(fastYesNo('theek hai', NEW_CUSTOMER)?.intent, 'confirm');
    assert.deepEqual(fastYesNo('haan', CONFIRM), emptyAction('confirm'));
  });

  it('stays out of the way otherwise', () => {
    assert.equal(fastYesNo('haan', null), null);
    assert.equal(fastYesNo('haan', ASK_PHONE), null);
    assert.equal(fastYesNo('nahi, 450 tha', CONFIRM), null);
  });
});

describe('the no-key rule parser', () => {
  // The PM sentences the rule parser promises to handle. The rest need the model.
  for (const id of [1, 2, 3, 7, 8, 9, 18, 23, 26]) {
    const fixture = FIXTURES.find((f) => f.id === id);
    it(`PM sentence ${id}: ${fixture?.text.slice(0, 60)}`, () => {
      assert.ok(fixture);
      const action = parseWithRules(fixture.text, fixture.pending ?? null);
      assert.deepEqual(mismatches(action, fixture.expect), []);
    });
  }

  it('reads a payment with who, amount and mode', () => {
    const a = parseWithRules('2 number block waale Sharma ji ne 1,500 rupaye diye PhonePe se', null);
    assert.equal(a.intent, 'payment');
    assert.equal(a.customerName, 'Sharma ji');
    assert.equal(a.customerDescriptor, '2 number block waale');
    assert.equal(a.amount, 1500);
    assert.equal(a.mode, 'upi');
    assert.equal(parseWithRules('Verma ji ne 200 diye cash', null).mode, 'cash');
  });

  it('reads a sale paid in part, and never works out the other amount', () => {
    const a = parseWithRules('Verma ji, 500 ka saaman, 200 diye, baaki udhaar', null);
    assert.equal(a.intent, 'sale');
    assert.equal(a.customerName, 'Verma ji');
    assert.equal(a.billTotal, 500);
    assert.equal(a.paidAmount, 200);
    assert.equal(a.udhaarAmount, null);
    assert.equal(a.payKind, 'part');
  });

  it('reads items with units', () => {
    const a = parseWithRules('Gupta ji ka note karo, 2 kilo cheeni 1 packet Maggi, udhaar', null);
    assert.equal(a.intent, 'sale');
    assert.deepEqual(a.items.map((i) => [i.name, i.qty, i.unit]), [['cheeni', 2, 'kg'], ['Maggi', 1, 'packet']]);
    assert.equal(a.billTotal, null);
    assert.equal(a.payKind, 'full_udhaar');
  });

  it('a bare yes/no needs a question to answer', () => {
    assert.equal(parseWithRules('haan', null).intent, 'unclear');
    assert.equal(parseWithRules('haan', ASK_PHONE).intent, 'confirm');
    assert.equal(parseWithRules('nahi', CONFIRM).intent, 'deny');
  });

  it('says unclear for everything it does not know', () => {
    const others = FIXTURES.filter((f) => [15, 16, 17, 19, 20, 21, 22, 24, 25, 27, 28, 29, 30].includes(f.id));
    for (const f of others) assert.equal(parseWithRules(f.text, f.pending ?? null).intent, 'unclear', f.text);
    // Five of the PM's questions are now read without a key, and read the same way the model is expected to.
    for (const f of FIXTURES.filter((x) => [10, 11, 12, 13, 14].includes(x.id))) {
      assert.deepEqual(mismatches(parseWithRules(f.text, null, '2026-11-29'), f.expect), [], f.text);
    }
    for (const t of ['', 'asdf', 'aaj mausam accha hai', 'शर्मा जी ने 500 दिए', 'Pinky ke papa, ek Surf, udhaar']) {
      assert.equal(parseWithRules(t, null).intent, 'unclear', t);
    }
  });
});

describe('the date table given to the model', () => {
  const t = dateTable('2026-11-29');

  it('matches the PM fixture dates (Sunday 29 November 2026)', () => {
    assert.equal(t.weekday, 'Sunday');
    assert.equal(t.yesterday, '2026-11-28');
    assert.deepEqual(t.thisWeek, ['2026-11-23', '2026-11-29']);
    assert.deepEqual(t.lastWeek, ['2026-11-16', '2026-11-22']);
    assert.deepEqual(t.thisMonth, ['2026-11-01', '2026-11-29']);
    assert.deepEqual(t.lastMonth, ['2026-10-01', '2026-10-31']);
    assert.deepEqual(t.months.November, ['2026-11-01', '2026-11-30']);
    assert.deepEqual(t.months.December, ['2025-12-01', '2025-12-31']);
    assert.equal(t.dayOfMonth[28], '2026-11-28');
    assert.equal(t.dayOfMonth[30], '2026-10-30');
    assert.equal(t.dayOfMonth[31], '2026-10-31');
    assert.equal(t.weekdays.Monday, '2026-11-23');
    assert.equal(t.weekdays.Sunday, '2026-11-22');
  });

  it('handles month and year edges', () => {
    const jan = dateTable('2027-01-01'); // a Friday
    assert.deepEqual(jan.thisWeek, ['2026-12-28', '2027-01-01']);
    assert.deepEqual(jan.lastMonth, ['2026-12-01', '2026-12-31']);
    assert.equal(jan.dayOfMonth[31], '2026-12-31');
    const mar = dateTable('2028-03-01'); // 2028 is a leap year
    assert.deepEqual(mar.lastMonth, ['2028-02-01', '2028-02-29']);
    assert.equal(mar.dayOfMonth[30], '2028-01-30'); // February has no 30th
    assert.deepEqual(dateTable('2026-11-23').thisWeek, ['2026-11-23', '2026-11-23']); // a Monday
  });

  it('puts the question the app asked into the message', () => {
    const msg = buildUserMessage('block 2 waale', fixtureContext({ kind: 'choose_customer', summary: 'Which Sharma ji?', options: ['Sharma ji (2 number block waale)', 'Sharma ji (dairy waale)'] }));
    assert.match(msg, /Waiting for: choose_customer/);
    assert.match(msg, /1\. Sharma ji \(2 number block waale\) \| 2\. Sharma ji \(dairy waale\)/);
    assert.match(msg, /<transcript>block 2 waale<\/transcript>/);
    assert.match(buildUserMessage('haan', fixtureContext()), /Waiting for: nothing/);
  });
});

describe('the model output contract', () => {
  it('the JSON schema covers every field of Action exactly once, all required', () => {
    // The model replies in groups (who, sale, ...) that are null as a whole when unused; llm.ts flattens them.
    const groups = ['who', 'moveTo', 'sale', 'period', 'entry', 'fix'];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const props = ACTION_JSON_SCHEMA.properties as Record<string, any>;
    const fields = Object.keys(props).flatMap((k) => (groups.includes(k) ? Object.keys(props[k].anyOf[0].properties) : [k]));
    assert.deepEqual([...fields].sort(), Object.keys(emptyAction()).sort());
    assert.deepEqual(ACTION_JSON_SCHEMA.required, Object.keys(props));
    assert.equal(ACTION_JSON_SCHEMA.additionalProperties, false);
    for (const g of groups) {
      const inner = props[g].anyOf[0];
      assert.deepEqual(inner.required, Object.keys(inner.properties), g);
      assert.equal(inner.additionalProperties, false, g);
      assert.deepEqual(props[g].anyOf[1], { type: 'null' }, g);
    }
    const itemSchema = props.sale.anyOf[0].properties.items.items;
    assert.deepEqual(itemSchema.required, ['name', 'nameHi', 'qty', 'unit', 'price']);
    assert.equal(itemSchema.additionalProperties, false);
  });

  it('tidies what the model wrote without adding anything', () => {
    const a = cleanAction({ ...emptyAction('update_customer'), customerName: ' Pinky ke papa ', customerDescriptor: '', phone: '+91 98290-11223', billTotal: 499.6, periodFrom: 'last month', entryDate: '2026-11-28' });
    assert.equal(a.customerName, 'Pinky ke papa');
    assert.equal(a.customerDescriptor, null);
    assert.equal(a.phone, '9829011223');
    assert.equal(a.billTotal, 500);
    assert.equal(a.periodFrom, null);
    assert.equal(a.entryDate, '2026-11-28');
    assert.equal(cleanAction({ ...emptyAction(), phone: '98765' }).phone, '98765');
  });
});

it('a customer descriptor the shopkeeper did not say is dropped', () => {
  // Copied from the customer list by the model: not in the sentence, so it goes and the app asks which Sharma ji.
  assert.equal(wasSaid('2 number block waale', 'दो नंबर ब्लॉक वाले', 'Sharma ji ne 500 diye, UPI se'), false);
  assert.equal(wasSaid('2 number block waale', 'दो नंबर ब्लॉक वाले', 'Sharma ji ne 2 kilo cheeni li'), false); // the "2" is the cheeni's
  assert.equal(wasSaid('mandir waale', 'मंदिर वाले', 'Gupta ji ne poora hisaab saaf kar diya'), false);
  assert.equal(wasSaid('dairy waale', 'डेयरी वाले', 'शर्मा जी ने ₹500 दिए'), false);
  // Really said, in either script, and with a spelling that differs a little.
  assert.equal(wasSaid('2 number block waale', 'दो नंबर ब्लॉक वाले', '2 number block waale Sharma ji ne 300 diye'), true);
  assert.equal(wasSaid('2 number block waale', 'दो नंबर ब्लॉक वाले', 'वो दो नंबर ब्लॉक वाले शर्मा जी, तीन किलो चीनी'), true);
  assert.equal(wasSaid('dairy waale', 'डेयरी वाले', 'डेरी वाले शर्मा जी ने 200 दिए'), true);
  assert.equal(wasSaid('F202', 'F202', 'F 202 se naye customer hain Sathvik karke'), true);
  assert.equal(wasSaid('school ke paas', 'स्कूल के पास', 'school ke paas waale Verma ji'), true);
  // Hindi-script sentence, Roman descriptor, and no Hindi copy from the model.
  assert.equal(wasSaid('mandir ke paas waale', null, 'नया customer जोड़ो, सुरेश जी, मंदिर के पास वाले।'), true);
  assert.equal(wasSaid('dairy waale', null, 'डेयरी वाले शर्मा जी ने 200 दिए'), true);
  assert.equal(wasSaid('dairy waale', null, 'शर्मा जी ने 200 दिए'), false);
  const a = { ...emptyAction('payment'), customerName: 'Sharma ji', customerDescriptor: '2 number block waale', customerDescriptorHi: 'दो नंबर ब्लॉक वाले', amount: 500 };
  assert.equal(keepOnlySaid(a, 'Sharma ji ne 500 diye').customerDescriptor, null);
  assert.equal(keepOnlySaid(a, 'block 2 waale Sharma ji ne 500 diye').customerDescriptor, '2 number block waale');
});

it('what the model wrote is tidied: Hindi-script names become Roman, pronouns and item words are not people', () => {
  assert.equal(toRoman('सुरेश जी'), 'suresh ji');
  assert.equal(toRoman('मंदिर के पास वाले'), 'mandir ke pas vale');
  assert.equal(toRoman('Sharma ji F202'), 'Sharma ji F202'); // Latin passes through

  // A new name left in Devanagari: Roman for matching and the screen, the original kept for the voice.
  const suresh = cleanAction({ ...emptyAction('new_customer'), customerName: 'सुरेश जी', customerDescriptor: 'मंदिर के पास वाले' });
  assert.equal(suresh.customerName, 'suresh ji');
  assert.equal(suresh.customerNameHi, 'सुरेश जी');
  assert.equal(suresh.customerDescriptor, 'mandir ke pas vale');
  assert.equal(suresh.customerDescriptorHi, 'मंदिर के पास वाले');

  // "सुरेश जी को 2 Maggi दिए": "2 Maggi" is the goods, not a description of Suresh ji.
  const maggi = cleanAction({ ...emptyAction('sale'), customerName: 'Suresh ji', customerDescriptor: '2 Maggi', items: [{ name: 'Maggi', nameHi: 'Maggi', qty: 2, unit: null, price: null }] });
  assert.equal(maggi.customerDescriptor, null);
  // A real description next to goods stays.
  const real = cleanAction({ ...emptyAction('sale'), customerName: 'Sharma ji', customerDescriptor: '2 number block waale', items: [{ name: 'Maggi', nameHi: 'Maggi', qty: 2, unit: null, price: null }] });
  assert.equal(real.customerDescriptor, '2 number block waale');

  // A pronoun is not a customer.
  assert.equal(cleanAction({ ...emptyAction('report'), customerName: 'unhone' }).customerName, null);
  assert.equal(cleanAction({ ...emptyAction('report'), customerName: 'उन्होंने', customerNameHi: 'उन्होंने' }).customerNameHi, null);
  assert.equal(cleanAction({ ...emptyAction('report'), customerName: 'Unka ji' }).customerName, null);
});

it('plain words decide the period, "pichli entry" and "bahi", whatever the model wrote', () => {
  const T = '2026-11-30';
  const month = { periodFrom: '2026-11-01', periodTo: '2026-11-30' };
  const sales = { ...emptyAction('report'), report: 'total_sales' as const };
  // "Aaj" is today, even if the model said the whole month, or nothing.
  assert.deepEqual([afterModel({ ...sales, ...month }, 'आज कितनी बिक्री हुई?', T).periodFrom, afterModel({ ...sales, ...month }, 'आज कितनी बिक्री हुई?', T).periodTo], [T, T]);
  assert.equal(afterModel(sales, 'Aaj kitni bikri hui?', T).periodFrom, T);
  assert.equal(afterModel(sales, 'कल कितनी बिक्री हुई?', T).periodFrom, '2026-11-29');
  assert.equal(afterModel(sales, 'Is hafte kitni sale hui?', T).periodFrom, '2026-11-30'); // Monday of this week
  assert.equal(afterModel(sales, 'पिछले महीने कितनी sale हुई?', T).periodFrom, '2026-10-01');
  // Left alone: two period words, "aaj tak", a word that only contains "कल", a month name, a question where "aaj" is filler.
  assert.equal(afterModel({ ...sales, ...month }, 'Is hafte ka hisaab, pichle hafte se zyada ya kam?', T).periodFrom, '2026-11-01');
  assert.equal(afterModel(sales, 'Aaj tak kitni sale hui?', T).periodFrom, null);
  assert.equal(afterModel({ ...sales, ...month }, 'नवंबर में कितना माल निकल गया?', T).periodFrom, '2026-11-01');
  assert.equal(afterModel({ ...sales, ...month }, 'पिछले 4 महीने में कितनी sale हुई?', T).periodFrom, '2026-11-01');
  assert.equal(afterModel({ ...emptyAction('report'), report: 'top_debtor' }, 'Aaj sabse zyada udhaar kiska hai?', T).periodFrom, null);
  assert.equal(afterModel({ ...emptyAction('sale'), billTotal: 100 }, 'Aaj Verma ji ko 100 ka saaman diya', T).periodFrom, null);

  // "Pichli entry" is the last one; a date said wins.
  const cancel = { ...emptyAction('cancel_entry'), entryWhich: 'date' as const, entryDate: T };
  assert.equal(afterModel(cancel, 'Pichli entry hata do jo dairy waale Sharma ji ki thi', T).entryWhich, 'last');
  assert.equal(afterModel(cancel, 'पिछली entry हटा दो।', T).entryDate, null);
  assert.equal(afterModel(cancel, 'Sharma ji ka 28 tareekh wala bill cancel karo', T).entryWhich, 'date');
  assert.equal(afterModel(cancel, 'कल वाला bill हटा दो', T).entryWhich, 'date');

  // A phone number written in digits is taken from the sentence, not from what the model typed.
  assert.equal(afterModel({ ...emptyAction('answer'), phone: '98290112223' }, '98290 11223', T).phone, '9829011223');
  assert.equal(afterModel({ ...emptyAction('update_customer'), phone: '9811122' }, 'वर्मा जी का नंबर बदल दो, 98111 22233।', T).phone, '9811122233');
  assert.equal(afterModel({ ...emptyAction('answer'), phone: null }, '+91 98765-43210', T).phone, '9876543210');
  // No clear 10-digit number in the sentence: the model's version stands, and an amount is never taken for a phone.
  assert.equal(afterModel({ ...emptyAction('payment'), amount: 500 }, 'Sharma ji ne 500 diye', T).phone, null);
  assert.equal(afterModel({ ...emptyAction('answer'), phone: '9829011223' }, 'nau aath do nau zero ek ek do do teen', T).phone, '9829011223');

  // "Aur cash kitna aaya?" is the cash question, not udhaar paid back; "wapas aaya" stays as it is.
  const back = { ...emptyAction('report'), report: 'payments_received' as const };
  assert.equal(afterModel(back, 'Aur cash kitna aaya?', T).report, 'cash_vs_udhaar');
  assert.equal(afterModel(back, 'Aaj kitna udhaar wapas aaya, cash mein?', T).report, 'payments_received');
  assert.equal(afterModel(back, 'Is hafte kitna udhaar wapas aaya?', T).report, 'payments_received');

  // "Bahi khata kholo" read as noise is rescued; other noise is not.
  assert.equal(afterModel(emptyAction('unclear'), 'बही खाता खोलो।', T).screen, 'bahi');
  assert.equal(afterModel(emptyAction('unclear'), 'अच्छा ठीक है', T).intent, 'unclear');
});

it('a customer may come from the conversation for a question, never for something that writes', () => {
  const customers = [{ name: 'Sharma ji', aliases: ['dairy waale'] }, { name: 'Gupta ji', aliases: ['mandir waale'] }, { name: 'Verma ji', aliases: ['school ke paas'] }];
  const history = [{ said: 'Sabse kam udhaar kiska hai?', reply: 'Sabse kam Sharma ji dairy waale ka baaki hai: ₹….' }];
  const who = { customerName: 'Sharma ji', customerNameHi: 'शर्मा जी', customerDescriptor: 'dairy waale', customerDescriptorHi: 'डेयरी वाले' };
  // "Unka kitna baaki hai?": a question, and the person is in the conversation. Stays.
  assert.equal(keepOnlySaid({ ...emptyAction('report'), ...who }, 'Unka kitna baaki hai?', { history, customers }).customerDescriptor, 'dairy waale');
  // The same person on a sale that does not name them: dropped. Code decides from "unke", and the read-back names them.
  const sale = keepOnlySaid({ ...emptyAction('sale'), ...who }, 'Ek Surf likh do unke khate mein', { history, customers });
  assert.equal(sale.customerName, null);
  assert.equal(sale.customerDescriptor, null);
  // A question naming someone who is NOT in the conversation and not in the sentence: dropped.
  assert.equal(keepOnlySaid({ ...emptyAction('report'), customerName: 'Gupta ji' }, 'Unka kitna baaki hai?', { history, customers }).customerName, null);
  // A name really said always stands, on a question or a sale.
  assert.equal(keepOnlySaid({ ...emptyAction('sale'), customerName: 'Gupta ji' }, 'गुप्ता जी को 2 किलो चीनी', { history, customers }).customerName, 'Gupta ji');
  // "Dairy waale." in reply to "Kaunse Sharma ji?", with the name added by the model from the question: the words said stay.
  const reply = keepOnlySaid({ ...emptyAction('answer'), ...who }, 'डेयरी वाले।', { history: [{ said: 'शर्मा जी ने 200 दिए', reply: 'Kaunse Sharma ji? 2 number block waale ya dairy waale?' }], customers });
  assert.equal(reply.customerDescriptor, 'dairy waale');
  assert.equal(reply.customerName, null);
  // A brand-new name the check cannot find anywhere is left alone, not thrown away.
  assert.equal(keepOnlySaid({ ...emptyAction('sale'), customerName: 'Bablu' }, 'bbloo ko ek Surf', { history, customers }).customerName, 'Bablu');
});

it('with no keys, the common typed questions are still read (demo mode)', () => {
  const T = '2026-11-30';
  const q = (text: string) => parseWithRules(text, null, T);
  // The "Aaj ka hisaab" demo button.
  assert.deepEqual([q('Aaj din bhar mein kitna cash aaya aur kitna udhaar gaya?').report, q('Aaj din bhar mein kitna cash aaya aur kitna udhaar gaya?').periodFrom], ['cash_vs_udhaar', T]);
  // The three demo-video questions.
  const nov = q('November me total udhaar kitna tha?');
  assert.deepEqual([nov.report, nov.periodFrom, nov.periodTo], ['udhaar_given', '2026-11-01', '2026-11-30']);
  const top = q('Inme se sabse zyada udhaar kiska tha?');
  assert.deepEqual([top.report, top.order, top.periodFrom], ['top_debtor', 'most', null]); // the browser supplies November
  const oct = q('Inka October me kitna udhaar tha?');
  assert.deepEqual([oct.report, oct.periodFrom, oct.customerName], ['udhaar_given', '2026-10-01', null]); // the browser supplies who
  // A few more.
  assert.equal(q('Sabse kam udhaar kiska hai?').order, 'least');
  assert.equal(q('Pichle mahine kitni sale hui?').report, 'total_sales');
  assert.equal(q('Pichle mahine kitni sale hui?').periodFrom, '2026-10-01');
  assert.equal(q('Is mahine sabse zyada kya bika?').report, 'top_item');
  assert.equal(q('Is hafte kitna udhaar wapas aaya?').report, 'payments_received');
  assert.equal(q('Theek hai, dhanyawaad').intent, 'thanks');
  assert.equal(q('Namaste').intent, 'greeting');
  // What was already understood is unchanged.
  assert.equal(q('Kiska kitna baaki hai?').report, 'all_balances');
  assert.equal(q('Sharma ji ka kitna baaki hai?').report, 'customer_balance');
  assert.equal(q('Sharma ji ne 500 diye, UPI se').intent, 'payment');
  assert.equal(q('Pichli entry hata do').intent, 'cancel_entry');
});
