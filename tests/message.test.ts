// The WhatsApp hisaab, checked word for word against the two messages the PM wrote out on 2026-11-30.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hisaabKind, hisaabMessage } from '../src/ledger/message.ts';
import type { BillItem, Customer, Entry, Ledger } from '../src/ledger/types.ts';

const sharma: Customer = { id: 'c1', name: 'Sharma ji', nameHi: 'शर्मा जी', aliases: ['2 number block waale'], aliasesHi: ['दो नंबर ब्लॉक वाले'], phone: '9876543210', createdAt: 1 };
const item = (name: string, nameHi: string, qty: number, unit: string | null): BillItem => ({ name, nameHi, qty, unit, pricePaise: null });
let n = 0;
const entry = (date: string, type: Entry['type'], total: number, paid: number, items: BillItem[] = []): Entry => ({
  id: `e${++n}`,
  customerId: 'c1',
  date,
  createdAt: ++n,
  type,
  items,
  totalPaise: total * 100,
  paidPaise: (type === 'payment' ? total : paid) * 100,
  mode: paid > 0 || type === 'payment' ? 'cash' : null,
  transcript: null,
  hasClip: false,
  status: 'active',
  history: [],
});
const tel = item('Fortune tel', 'Fortune तेल', 1, 'litre');

const ledger: Ledger = {
  shop: { name: 'Gupta Kirana Store', nameHi: 'गुप्ता किराना स्टोर', upi: 'guptakirana@upi' },
  customers: [sharma],
  rates: [],
  entries: [
    entry('2026-10-20', 'bill', 1200, 0), // what was owed before November
    entry('2026-11-03', 'bill', 270, 0, [item('Cheeni', 'चीनी', 2, 'kg'), tel]),
    entry('2026-11-09', 'bill', 380, 100, [item('Aata', 'आटा', 5, 'kg'), item('Surf', 'Surf', 1, 'packet')]),
    entry('2026-11-12', 'payment', 500, 500),
    entry('2026-11-15', 'bill', 500, 300, [item('Suji', 'सूजी', 3, 'kg'), item('Chawal', 'चावल', 2, 'kg'), tel]),
    entry('2026-11-22', 'bill', 640, 640, [item('Aata', 'आटा', 10, 'kg'), item('Arhar dal', 'अरहर दाल', 2, 'kg'), item('Vim bar', 'Vim bar', 1, 'piece')]),
    entry('2026-11-26', 'bill', 350, 0, [item('Chana dal', 'चना दाल', 1, 'kg'), item('Maggi', 'Maggi', 4, 'packet'), item('Doodh', 'दूध', 1, 'litre')]),
    entry('2026-11-28', 'payment', 1000, 1000),
  ],
};

test('a reminder sent mid-month, on 18 Nov', () => {
  assert.equal(
    hisaabMessage(ledger, sharma, '2026-11-01', '2026-11-18', 'reminder'),
    `Namaste Sharma ji 🙏
Gupta Kirana Store se aapka hisaab, 18 Nov tak

Pichla baaki (31 Oct tak): ₹1,200

November ki khareedari
3 Nov – ₹270 ka bill, poora udhaar
2 kg cheeni, 1 L Fortune tel
9 Nov – ₹380 ka bill, ₹100 diye, ₹280 udhaar
5 kg aata, 1 Surf
15 Nov – ₹500 ka bill, ₹300 diye, ₹200 udhaar
3 kg suji, 2 kg chawal, 1 L Fortune tel

Total: ₹1,150 (isme udhaar ₹750)

Udhaar chukaya
12 Nov – ₹500

Kul udhaar: ₹1,950
Chukaya: ₹500
Ab baaki: ₹1,450

UPI: guptakirana@upi
Dhanyavaad 🙏`,
  );
});

test('the month-end receipt, sent on 1 Dec', () => {
  assert.equal(
    hisaabMessage(ledger, sharma, '2026-11-01', '2026-11-30', 'month'),
    `Namaste Sharma ji 🙏
Gupta Kirana Store – November 2026 ka hisaab

Pichla baaki (October se): ₹1,200

November ki khareedari
3 Nov – ₹270 ka bill, poora udhaar
2 kg cheeni, 1 L Fortune tel
9 Nov – ₹380 ka bill, ₹100 diye, ₹280 udhaar
5 kg aata, 1 Surf
15 Nov – ₹500 ka bill, ₹300 diye, ₹200 udhaar
3 kg suji, 2 kg chawal, 1 L Fortune tel
22 Nov – ₹640 ka bill, poora diya
10 kg aata, 2 kg arhar dal, 1 Vim bar
26 Nov – ₹350 ka bill, poora udhaar
1 kg chana dal, 4 Maggi, 1 L doodh

Total: ₹2,140 (isme udhaar ₹1,100)

Udhaar chukaya
12 Nov – ₹500
28 Nov – ₹1,000

Kul udhaar: ₹2,300
Chukaya: ₹1,500
Ab baaki: ₹800

UPI: guptakirana@upi
Dhanyavaad 🙏`,
  );
});

test('which form is used, and the edges', () => {
  // A whole month that is over is the month-end receipt; a month still running, or part of one, is a reminder.
  assert.equal(hisaabKind('2026-11-01', '2026-11-30', '2026-12-01'), 'month');
  assert.equal(hisaabKind('2026-11-01', '2026-11-30', '2026-11-30'), 'reminder');
  assert.equal(hisaabKind('2026-11-01', '2026-11-18', '2026-11-18'), 'reminder');
  // A period with nothing bought and nothing paid still adds up, with no empty headings.
  const quiet = hisaabMessage(ledger, sharma, '2026-12-01', '2026-12-05', 'reminder');
  assert.doesNotMatch(quiet, /khareedari|Udhaar chukaya/);
  assert.match(quiet, /Pichla baaki \(30 Nov tak\): ₹800\n\nKul udhaar: ₹800\nChukaya: ₹0\nAb baaki: ₹800/);
  // A shop with no UPI id simply has no UPI line.
  assert.doesNotMatch(hisaabMessage({ ...ledger, shop: { name: 'Gupta Kirana', nameHi: 'गुप्ता किराना' } }, sharma, '2026-11-01', '2026-11-18', 'reminder'), /UPI:/);
});
