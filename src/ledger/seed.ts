// The demo shop every new visitor starts with. Dates are counted back from today, so the shop always looks
// like it was open this week. The balances match the PM's design and the submitted test:
// Sharma ji (2 number block) owes 1,060 → +180 udhaar = 1,240 → −500 payment = 740.

import { addDays } from './dates.ts';
import type { BillItem, Customer, Entry, Ledger, PayMode, RateItem } from './types.ts';

const R = (rupees: number): number => Math.round(rupees * 100);

export const uid = (): string => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

const item = (name: string, nameHi: string, qty: number | null, unit: string | null, price?: number): BillItem => ({
  name,
  nameHi,
  qty,
  unit,
  pricePaise: price == null ? null : R(price),
});

export const RATES: RateItem[] = [
  { name: 'Cheeni', nameHi: 'चीनी', otherNames: ['sugar', 'shakkar', 'chini'], unit: 'kg', pricePaise: R(45) },
  { name: 'Surf', nameHi: 'Surf', otherNames: ['surf excel', 'sarf'], unit: 'packet', pricePaise: R(90) },
  { name: 'Aata', nameHi: 'आटा', otherNames: ['atta', 'aatta'], unit: 'kg', pricePaise: R(40) },
  { name: 'Chawal', nameHi: 'चावल', otherNames: ['rice', 'chaval'], unit: 'kg', pricePaise: R(60) },
  { name: 'Daal', nameHi: 'दाल', otherNames: ['dal', 'arhar'], unit: 'kg', pricePaise: R(120) },
  { name: 'Doodh', nameHi: 'दूध', otherNames: ['milk', 'dudh'], unit: 'packet', pricePaise: R(30) },
  { name: 'Bread', nameHi: 'ब्रेड', otherNames: ['double roti'], unit: 'loaf', pricePaise: R(40) },
  { name: 'Maggi', nameHi: 'Maggi', otherNames: ['maggie', 'noodles'], unit: 'packet', pricePaise: R(14) },
  { name: 'Tel', nameHi: 'तेल', otherNames: ['oil', 'sarson tel'], unit: 'litre', pricePaise: R(150) },
  { name: 'Parle-G', nameHi: 'Parle-G', otherNames: ['parle', 'biscuit'], unit: 'packet', pricePaise: R(10) },
];

/** Made up, like the phone numbers. */
export const DEMO_UPI = 'guptakirana@upi';

export function seedLedger(today: string, now: number = Date.now()): Ledger {
  const customer = (id: string, name: string, nameHi: string, alias: string, aliasHi: string, phone: string, order: number): Customer => ({
    id,
    name,
    nameHi,
    aliases: [alias],
    aliasesHi: [aliasHi],
    phone,
    createdAt: now - 90 * 86_400_000 + order,
  });

  // The phone numbers are made up: 98765 432xx is not a real person's number in this demo.
  const customers: Customer[] = [
    customer('c-sharma-block', 'Sharma ji', 'शर्मा जी', '2 number block waale', 'दो नंबर ब्लॉक वाले', '9876543210', 1),
    customer('c-sharma-dairy', 'Sharma ji', 'शर्मा जी', 'dairy waale', 'डेयरी वाले', '9876543211', 2),
    customer('c-verma', 'Verma ji', 'वर्मा जी', 'school ke paas', 'स्कूल के पास वाले', '9876543212', 3),
    customer('c-gupta', 'Gupta ji', 'गुप्ता जी', 'mandir waale', 'मंदिर वाले', '9876543213', 4),
  ];

  let n = 0;
  const entry = (customerId: string, daysAgo: number, type: Entry['type'], items: BillItem[], total: number, paid: number, mode: PayMode | null): Entry => ({
    id: `seed-${++n}`,
    customerId,
    date: addDays(today, -daysAgo),
    createdAt: now - daysAgo * 86_400_000 - (100 - n) * 60_000, // later rows on the same day are newer
    type,
    items,
    totalPaise: R(total),
    paidPaise: R(type === 'payment' ? total : paid),
    mode,
    transcript: null,
    hasClip: false,
    status: 'active',
    history: [],
  });
  const bill = (c: string, daysAgo: number, items: BillItem[], total: number, paid: number, mode: PayMode | null = null) => entry(c, daysAgo, 'bill', items, total, paid, mode);
  const payment = (c: string, daysAgo: number, amount: number, mode: PayMode) => entry(c, daysAgo, 'payment', [], amount, amount, mode);

  const entries: Entry[] = [
    // Last month: settled business, so "pichle mahine" questions have an answer and no balance changes.
    bill('c-verma', 40, [item('Chawal', 'चावल', 5, 'kg', 300), item('Tel', 'तेल', 1, 'litre', 150)], 450, 450, 'cash'),
    bill('c-gupta', 38, [item('Aata', 'आटा', 5, 'kg', 200), item('Cheeni', 'चीनी', 1, 'kg', 45)], 245, 0),
    payment('c-gupta', 34, 245, 'cash'),
    bill('c-sharma-dairy', 33, [item('Chawal', 'चावल', 2, 'kg', 120), item('Cheeni', 'चीनी', 2, 'kg', 90)], 210, 210, 'upi'),

    // This month.
    bill('c-sharma-block', 9, [item('Aata', 'आटा', 10, 'kg'), item('Daal', 'दाल', 5, 'kg')], 1380, 0),
    bill('c-sharma-dairy', 7, [item('Doodh', 'दूध', 4, 'packet'), item('Bread', 'ब्रेड', 2, 'loaf')], 300, 0),
    bill('c-gupta', 5, [item('Aata', 'आटा', 10, 'kg'), item('Surf', 'Surf', 4, 'packet')], 760, 0),
    payment('c-sharma-block', 3, 500, 'upi'),
    bill('c-sharma-block', 1, [item('Cheeni', 'चीनी', 2, 'kg', 90), item('Surf', 'Surf', 1, 'packet', 90)], 180, 0),
    bill('c-sharma-dairy', 1, [item('Cheeni', 'चीनी', 1, 'kg', 45)], 45, 45, 'cash'),
    bill('c-sharma-block', 0, [item('Doodh', 'दूध', 2, 'packet'), item('Bread', 'ब्रेड', 1, 'loaf')], 160, 160, 'upi'),
    bill('c-verma', 0, [item('Surf', 'Surf', 2, 'packet', 180), item('Cheeni', 'चीनी', 2, 'kg', 90)], 270, 270, 'cash'),
    bill('c-gupta', 0, [item('Cheeni', 'चीनी', 1, 'kg', 45), item('Surf', 'Surf', 1, 'packet', 90)], 135, 45, 'cash'),

    // Last month again, added at the end so the ids above stay the same. Taken on udhaar and paid back within the
    // month: no balance changes, and "inka October mein kitna udhaar tha?" has a real answer.
    bill('c-sharma-block', 36, [item('Chawal', 'चावल', 5, 'kg', 300), item('Surf', 'Surf', 1, 'packet', 90), item('Parle-G', 'Parle-G', 1, 'packet', 10)], 400, 0),
    payment('c-sharma-block', 31, 400, 'cash'),
  ];

  return { shop: { name: 'Gupta Kirana', nameHi: 'गुप्ता किराना', upi: DEMO_UPI }, customers, entries, rates: RATES };
}
