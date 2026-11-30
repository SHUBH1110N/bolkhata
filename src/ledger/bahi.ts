// The two pages of the bahi khata, as a munshi keeps them:
//
//   Rojmel      the day book. Each day has two sides: Jama (paise aaye: cash and UPI sales, and udhaar paid back)
//               and Udhaar (maal diya: goods that went into a khata).
//   Khata-vahi  one line per customer: what they owed before + udhaar in the period − what they paid = what they owe.
//
// Pure maths on the ledger, so every figure on the screen is tested (tests/bahi.test.ts).

import { type DateRange, inRange } from './dates.ts';
import { active, byNewest, findCustomer, itemsLine } from './ledger.ts';
import { type Customer, type Entry, type Ledger, isReturn, udhaarPaise } from './types.ts';

export interface RojmelRow {
  entry: Entry;
  customer: Customer | undefined;
  amountPaise: number;
  /** "Doodh, Bread · UPI", "Cheeni, Surf · ₹135 ke bill mein se · UPI", "Udhaar wapas · CASH", "Cheeni, Surf · bill ka baaki" */
  detail: string;
}

export interface RojmelDay {
  date: string;
  salesPaise: number; // "Kul bikri": every bill of the day, paid or udhaar
  jama: RojmelRow[];
  udhaar: RojmelRow[];
  jamaPaise: number;
  udhaarPaise: number;
  cashPaise: number; // "Galle mein aaya"
  upiPaise: number;
}

export interface BahiTotals {
  openingPaise: number; // "Pichla baaki": owed to the shop before the period
  udhaarPaise: number; // "+ Udhaar diya"
  jamaPaise: number; // "− Udhaar wapas": payments against old udhaar
  baakiPaise: number; // "= Bazaar mein baaki"
}

const names = (e: Entry): string => itemsLine({ items: e.items.map((i) => ({ ...i, qty: null })) }) || 'Saaman';
const rupeesPlain = (paise: number): string => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const modeText = (e: Entry): string => (e.mode === 'upi' ? 'UPI' : 'CASH');

/** What a customer's entries add to their dues. */
const dueChange = (e: Entry): number => (e.type === 'bill' ? udhaarPaise(e) : -e.totalPaise);

/** The four figures at the top of both pages. */
export function bahiTotals(l: Ledger, range: DateRange): BahiTotals {
  const t: BahiTotals = { openingPaise: 0, udhaarPaise: 0, jamaPaise: 0, baakiPaise: 0 };
  for (const e of active(l)) {
    if (range.from && e.date < range.from) t.openingPaise += dueChange(e);
    else if (inRange(e.date, range)) {
      if (e.type === 'bill') t.udhaarPaise += udhaarPaise(e);
      else t.jamaPaise += e.totalPaise;
    }
  }
  t.baakiPaise = t.openingPaise + t.udhaarPaise - t.jamaPaise;
  return t;
}

/** The day book, newest day first. */
export function rojmel(l: Ledger, range: DateRange): RojmelDay[] {
  const days = new Map<string, RojmelDay>();
  // Within a day the entries read in the order they were written, as in a paper rojmel. The days are newest first.
  for (const e of active(l).filter((x) => inRange(x.date, range)).sort((a, b) => -byNewest(a, b))) {
    let day = days.get(e.date);
    if (!day) {
      day = { date: e.date, salesPaise: 0, jama: [], udhaar: [], jamaPaise: 0, udhaarPaise: 0, cashPaise: 0, upiPaise: 0 };
      days.set(e.date, day);
    }
    const customer = findCustomer(l, e.customerId);
    const moneyIn = e.type === 'bill' ? e.paidPaise : e.totalPaise;
    if (e.type === 'bill') day.salesPaise += e.totalPaise;
    if (moneyIn > 0) {
      const detail =
        e.type === 'payment'
          ? `Udhaar wapas · ${modeText(e)}`
          : moneyIn < e.totalPaise
            ? `${names(e)} · ${rupeesPlain(e.totalPaise)} ke bill mein se · ${modeText(e)}`
            : `${names(e)} · ${modeText(e)}`;
      day.jama.push({ entry: e, customer, amountPaise: moneyIn, detail });
      day.jamaPaise += moneyIn;
      if (e.mode === 'upi') day.upiPaise += moneyIn;
      else day.cashPaise += moneyIn; // money with no mode recorded is counted as cash, as everywhere else
    }
    const udhaar = udhaarPaise(e);
    if (udhaar !== 0) {
      const detail = isReturn(e) ? `${names(e)} · saaman wapas` : e.paidPaise > 0 ? `${names(e)} · bill ka baaki` : names(e);
      day.udhaar.push({ entry: e, customer, amountPaise: udhaar, detail });
      day.udhaarPaise += udhaar;
    }
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

export interface KhataRow {
  customer: Customer;
  openingPaise: number;
  udhaarPaise: number;
  jamaPaise: number;
  baakiPaise: number;
}

/** One line per customer who owed something before the period or did something in it, biggest dues first. */
export function khataVahi(l: Ledger, range: DateRange): KhataRow[] {
  const rows: KhataRow[] = [];
  for (const customer of l.customers) {
    const row: KhataRow = { customer, openingPaise: 0, udhaarPaise: 0, jamaPaise: 0, baakiPaise: 0 };
    let touched = false;
    for (const e of active(l)) {
      if (e.customerId !== customer.id) continue;
      if (range.from && e.date < range.from) row.openingPaise += dueChange(e);
      else if (inRange(e.date, range)) {
        touched = true;
        if (e.type === 'bill') row.udhaarPaise += udhaarPaise(e);
        else row.jamaPaise += e.totalPaise;
      }
    }
    row.baakiPaise = row.openingPaise + row.udhaarPaise - row.jamaPaise;
    // A customer who only paid cash in full has nothing in the khata: the design leaves them off this page.
    if (row.openingPaise !== 0 || row.udhaarPaise !== 0 || row.jamaPaise !== 0 || (touched && row.baakiPaise !== 0)) rows.push(row);
  }
  return rows.sort((a, b) => b.baakiPaise - a.baakiPaise || a.customer.createdAt - b.customer.createdAt);
}
