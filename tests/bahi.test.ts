// The figures on the Bahi khata screen. The November numbers are the ones in the PM's design.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bahiTotals, khataVahi, rojmel } from '../src/ledger/bahi.ts';
import { applyOps } from '../src/ledger/ledger.ts';
import { seedLedger } from '../src/ledger/seed.ts';
import { WALKIN_ID, type Entry } from '../src/ledger/types.ts';

const TODAY = '2026-11-30';
const NOW = Date.parse('2026-11-30T12:00:00+05:30');
const NOV = { from: '2026-11-01', to: '2026-11-30' };
const OCT = { from: '2026-10-01', to: '2026-10-31' };
const rs = (paise: number) => paise / 100;

test('the four figures at the top: pichla baaki + udhaar diya − udhaar wapas = bazaar mein baaki', () => {
  const l = seedLedger(TODAY, NOW);
  const nov = bahiTotals(l, NOV);
  assert.deepEqual([rs(nov.openingPaise), rs(nov.udhaarPaise), rs(nov.jamaPaise), rs(nov.baakiPaise)], [0, 2710, 500, 2210]);
  // October's udhaar was all paid back in October.
  const oct = bahiTotals(l, OCT);
  assert.deepEqual([rs(oct.openingPaise), rs(oct.udhaarPaise), rs(oct.jamaPaise), rs(oct.baakiPaise)], [0, 645, 645, 0]);
  // All time: nothing came before.
  assert.equal(rs(bahiTotals(l, { from: null, to: null }).baakiPaise), 2210);
});

test('rojmel: each day has a Jama side and an Udhaar side', () => {
  const l = seedLedger(TODAY, NOW);
  const days = rojmel(l, NOV);
  assert.deepEqual(days.map((d) => d.date), ['2026-11-30', '2026-11-29', '2026-11-27', '2026-11-25', '2026-11-23', '2026-11-21']);

  const today = days[0]!;
  assert.equal(rs(today.salesPaise), 565); // Kul bikri
  assert.deepEqual(
    today.jama.map((r) => [r.customer?.name, rs(r.amountPaise), r.detail]),
    [
      ['Sharma ji', 160, 'Doodh, Bread · UPI'],
      ['Verma ji', 270, 'Surf, Cheeni · CASH'],
      ['Gupta ji', 45, 'Cheeni, Surf · ₹135 ke bill mein se · CASH'],
    ],
  );
  assert.deepEqual(today.udhaar.map((r) => [r.customer?.name, rs(r.amountPaise), r.detail]), [['Gupta ji', 90, 'Cheeni, Surf · bill ka baaki']]);
  assert.deepEqual([rs(today.jamaPaise), rs(today.udhaarPaise), rs(today.cashPaise), rs(today.upiPaise)], [475, 90, 315, 160]);

  // A day with only a payment: money came in, no goods went out.
  const paid = days.find((d) => d.date === '2026-11-27')!;
  assert.deepEqual(paid.jama.map((r) => [r.customer?.name, rs(r.amountPaise), r.detail]), [['Sharma ji', 500, 'Udhaar wapas · UPI']]);
  assert.equal(paid.udhaar.length, 0);
  assert.equal(rs(paid.salesPaise), 0);

  // The two sides add up to the figures at the top.
  const totals = bahiTotals(l, NOV);
  assert.equal(days.reduce((s, d) => s + d.udhaarPaise, 0), totals.udhaarPaise);
});

test('rojmel: a counter sale and a return land on the right side', () => {
  const base = seedLedger(TODAY, NOW);
  const extra = (id: string, customerId: string, total: number, paid: number): Entry => ({ id, customerId, date: TODAY, createdAt: NOW + 1000, type: 'bill', items: [], totalPaise: total * 100, paidPaise: paid * 100, mode: paid > 0 ? 'cash' : null, transcript: null, hasClip: false, status: 'active', history: [] });
  const l = applyOps(base, [
    { op: 'add_entry', entry: extra('x1', WALKIN_ID, 300, 300) }, // "300 ki bikri, cash"
    { op: 'add_entry', entry: extra('x2', 'c-gupta', -90, 0) }, // a Surf brought back
  ]);
  const today = rojmel(l, NOV)[0]!;
  assert.ok(today.jama.some((r) => r.customer?.name === 'Cash bikri' && rs(r.amountPaise) === 300));
  assert.ok(today.udhaar.some((r) => r.customer?.name === 'Gupta ji' && rs(r.amountPaise) === -90 && r.detail.endsWith('saaman wapas')));
  assert.equal(rs(today.salesPaise), 565 + 300 - 90);
  // A counter sale is nobody's khata.
  assert.ok(!khataVahi(l, NOV).some((r) => r.customer.id === WALKIN_ID));
});

test('khata-vahi: one line per customer, and the lines add up to the top', () => {
  const l = seedLedger(TODAY, NOW);
  const rows = khataVahi(l, NOV);
  assert.deepEqual(
    rows.map((r) => [r.customer.name, r.customer.aliases[0], rs(r.openingPaise), rs(r.udhaarPaise), rs(r.jamaPaise), rs(r.baakiPaise)]),
    [
      ['Sharma ji', '2 number block waale', 0, 1560, 500, 1060],
      ['Gupta ji', 'mandir waale', 0, 850, 0, 850],
      ['Sharma ji', 'dairy waale', 0, 300, 0, 300],
    ],
  ); // Verma ji paid cash for everything: nothing in the khata, so no line
  const totals = bahiTotals(l, NOV);
  assert.equal(rows.reduce((s, r) => s + r.baakiPaise, 0), totals.baakiPaise);
  // December: November's dues come forward as "pichla baaki".
  const dec = khataVahi(l, { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(dec.map((r) => [r.customer.aliases[0], rs(r.openingPaise), rs(r.baakiPaise)]), [['2 number block waale', 1060, 1060], ['mandir waale', 850, 850], ['dairy waale', 300, 300]]);
});
