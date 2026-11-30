// Pure ledger maths: balances, totals, reports and applying changes. No browser, no storage, no AI in here,
// so every number the app shows or says can be unit-tested (tests/ledger.test.ts).

import { type DateRange, addDays, daysBetween, inRange } from './dates.ts';
import { type Customer, type Entry, type Ledger, type LedgerOp, WALKIN, WALKIN_ID, isReturn, udhaarPaise } from './types.ts';

/** A customer by id. Cash sales with no name belong to the built-in "Cash bikri". */
export const findCustomer = (l: Ledger, id: string): Customer | undefined => (id === WALKIN_ID ? WALKIN : l.customers.find((c) => c.id === id));

export const active = (l: Ledger): Entry[] => l.entries.filter((e) => e.status === 'active');

/** Newest first: by date, then by when it was written. */
export const byNewest = (a: Entry, b: Entry): number => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1);

export const entriesOf = (l: Ledger, customerId: string, includeDeleted = false): Entry[] =>
  l.entries.filter((e) => e.customerId === customerId && (includeDeleted || e.status === 'active')).sort(byNewest);

/** What the customer owes: udhaar on their bills minus their payments. Negative = they have paid in advance. */
export function balancePaise(l: Ledger, customerId: string): number {
  let sum = 0;
  for (const e of l.entries) {
    if (e.customerId !== customerId || e.status !== 'active') continue;
    sum += e.type === 'bill' ? udhaarPaise(e) : -e.totalPaise;
  }
  return sum;
}

export interface CustomerBalance {
  customer: Customer;
  balancePaise: number;
  bills: number;
  lastDate: string | null;
}

/** Every customer with their balance, biggest dues first. */
export function allBalances(l: Ledger): CustomerBalance[] {
  return l.customers
    .map((customer) => {
      const mine = entriesOf(l, customer.id);
      return {
        customer,
        balancePaise: balancePaise(l, customer.id),
        bills: mine.filter((e) => e.type === 'bill').length,
        lastDate: mine[0]?.date ?? null,
      };
    })
    .sort((a, b) => b.balancePaise - a.balancePaise || a.customer.createdAt - b.customer.createdAt);
}

export const totalBaakiPaise = (l: Ledger): number => allBalances(l).reduce((s, b) => s + Math.max(0, b.balancePaise), 0);

export interface Summary {
  sales: number; // number of bills
  salesPaise: number; // bill totals
  paidUpfrontPaise: number; // paid at the counter on those bills
  udhaarPaise: number; // sold on credit on those bills
  recoveredPaise: number; // payments against old udhaar
  cashPaise: number; // money in by cash (upfront + payments)
  upiPaise: number; // money in by UPI (upfront + payments)
}

export function summary(l: Ledger, range: DateRange, customerId?: string): Summary {
  const s: Summary = { sales: 0, salesPaise: 0, paidUpfrontPaise: 0, udhaarPaise: 0, recoveredPaise: 0, cashPaise: 0, upiPaise: 0 };
  for (const e of active(l)) {
    if (!inRange(e.date, range) || (customerId && e.customerId !== customerId)) continue;
    const moneyIn = e.type === 'bill' ? e.paidPaise : e.totalPaise;
    if (e.type === 'bill') {
      if (!isReturn(e)) s.sales += 1; // a return takes money off the sales total but is not a sale
      s.salesPaise += e.totalPaise;
      s.paidUpfrontPaise += e.paidPaise;
      s.udhaarPaise += udhaarPaise(e);
    } else {
      s.recoveredPaise += e.totalPaise;
    }
    if (e.mode === 'upi') s.upiPaise += moneyIn;
    else s.cashPaise += moneyIn; // money with no mode recorded is counted as cash
  }
  return s;
}

export interface ItemCount {
  name: string;
  nameHi: string;
  bills: number; // how many bills it was on
}

/** Items ranked by how many bills they appear on. Quantities are not added up: kg and packets do not mix. */
export function topItems(l: Ledger, range: DateRange): ItemCount[] {
  const counts = new Map<string, ItemCount>();
  for (const e of active(l)) {
    if (e.type !== 'bill' || isReturn(e) || !inRange(e.date, range)) continue;
    const seen = new Set<string>();
    for (const it of e.items) {
      const key = it.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const c = counts.get(key) ?? { name: it.name, nameHi: it.nameHi, bills: 0 };
      c.bills += 1;
      counts.set(key, c);
    }
  }
  return [...counts.values()].sort((a, b) => b.bills - a.bills || a.name.localeCompare(b.name));
}

/** The period of the same length that ends the day before `range` starts. A week compares with the week before. */
export function previousPeriod(range: DateRange, today: string): DateRange | null {
  if (!range.from) return null;
  const to = range.to ?? today;
  const length = daysBetween(range.from, to) + 1;
  // "Is hafte" runs Monday to today; compare it with the whole week before, not a part week.
  const span = Math.max(length, 7);
  return { from: addDays(range.from, -span), to: addDays(range.from, -1) };
}

/** Customers who owe money and have made no payment in the period (no period = never). Biggest dues first. */
export function noPayment(l: Ledger, range: DateRange): CustomerBalance[] {
  return allBalances(l).filter((b) => b.balancePaise > 0 && !entriesOf(l, b.customer.id).some((e) => e.type === 'payment' && inRange(e.date, range)));
}

/** Udhaar taken in a period, per customer, biggest first. Payments are not taken off: this is "who took the most on credit". */
export function udhaarByCustomer(l: Ledger, range: DateRange): CustomerBalance[] {
  return allBalances(l)
    .map((b) => ({ ...b, balancePaise: summary(l, range, b.customer.id).udhaarPaise }))
    .filter((b) => b.balancePaise > 0)
    .sort((a, b) => b.balancePaise - a.balancePaise);
}

export const lastPayment = (l: Ledger, customerId: string): Entry | null => entriesOf(l, customerId).find((e) => e.type === 'payment') ?? null;

/** The most recently written active entry, optionally for one customer. This is what "pichli entry" means. */
export function lastEntry(l: Ledger, customerId?: string): Entry | null {
  let best: Entry | null = null;
  for (const e of active(l)) {
    if (customerId && e.customerId !== customerId) continue;
    if (!best || e.createdAt > best.createdAt) best = e;
  }
  return best;
}

/** A customer's entry on a date. Bills are preferred, because "28 tareekh wala bill" is the common ask. */
export function entryOnDate(l: Ledger, customerId: string | null, date: string, type?: Entry['type']): Entry | null {
  const hits = active(l)
    .filter((e) => e.date === date && (!customerId || e.customerId === customerId) && (!type || e.type === type))
    .sort((a, b) => (a.type === b.type ? b.createdAt - a.createdAt : a.type === 'bill' ? -1 : 1));
  return hits[0] ?? null;
}

export interface BahiRow {
  entry: Entry;
  customer: Customer | undefined;
  naamPaise: number; // udhaar added (debit)
  jamaPaise: number; // money received (credit): paid at the counter or a payment
  runningBaakiPaise: number; // the whole shop's dues after this row
}

/** The day book, oldest first, with the shop's running dues. The screen shows it newest first. */
export function bahiRows(l: Ledger): BahiRow[] {
  const rows: BahiRow[] = [];
  let running = 0;
  const ordered = active(l).sort((a, b) => -byNewest(a, b));
  for (const entry of ordered) {
    const naamPaise = udhaarPaise(entry);
    const jamaPaise = entry.type === 'bill' ? entry.paidPaise : entry.totalPaise;
    running += naamPaise - (entry.type === 'payment' ? entry.totalPaise : 0);
    rows.push({ entry, customer: findCustomer(l, entry.customerId), naamPaise, jamaPaise, runningBaakiPaise: running });
  }
  return rows;
}

export interface MonthBill {
  customer: Customer;
  openingPaise: number; // dues carried in from before the month
  purchasesPaise: number; // udhaar added in the month
  paidPaise: number; // payments in the month
  duePaise: number;
  entries: Entry[];
}

/** One bill per customer who owes money at the end of the month: opening + udhaar − payments = due. */
export function monthBills(l: Ledger, from: string, to: string): MonthBill[] {
  const bills: MonthBill[] = [];
  for (const customer of l.customers) {
    let opening = 0;
    let purchases = 0;
    let paid = 0;
    const entries: Entry[] = [];
    for (const e of entriesOf(l, customer.id)) {
      if (e.date > to) continue;
      const delta = e.type === 'bill' ? udhaarPaise(e) : -e.totalPaise;
      if (e.date < from) opening += delta;
      else {
        entries.push(e);
        if (e.type === 'bill') purchases += udhaarPaise(e);
        else paid += e.totalPaise;
      }
    }
    const due = opening + purchases - paid;
    if (due > 0) bills.push({ customer, openingPaise: opening, purchasesPaise: purchases, paidPaise: paid, duePaise: due, entries });
  }
  return bills.sort((a, b) => b.duePaise - a.duePaise);
}

/** Returns a new ledger with the changes applied. The inputs are not mutated. */
export function applyOps(l: Ledger, ops: LedgerOp[]): Ledger {
  let customers = l.customers;
  let entries = l.entries;
  for (const op of ops) {
    switch (op.op) {
      case 'add_customer':
        customers = [...customers, op.customer];
        break;
      case 'add_alias':
        customers = customers.map((c) =>
          c.id === op.customerId && !c.aliases.some((a) => a.toLowerCase() === op.alias.toLowerCase())
            ? { ...c, aliases: [...c.aliases, op.alias], aliasesHi: [...c.aliasesHi, op.aliasHi] }
            : c,
        );
        break;
      case 'set_phone':
        customers = customers.map((c) => (c.id === op.customerId ? { ...c, phone: op.phone } : c));
        break;
      case 'add_entry':
        entries = [...entries, op.entry];
        break;
      case 'replace_entry':
        entries = entries.map((e) => (e.id === op.entry.id ? op.entry : e));
        break;
      case 'set_status':
        entries = entries.map((e) => (e.id === op.entryId ? { ...e, status: op.status } : e));
        break;
    }
  }
  return { ...l, customers, entries };
}

/** An edited copy of an entry, with the old version pushed into its history. */
export function editedEntry(old: Entry, patch: Partial<Pick<Entry, 'customerId' | 'date' | 'items' | 'totalPaise' | 'paidPaise' | 'mode'>>, at: number): Entry {
  const next: Entry = { ...old, ...patch };
  if (next.type === 'payment') next.paidPaise = next.totalPaise;
  next.paidPaise = Math.max(0, Math.min(next.paidPaise, next.totalPaise));
  next.history = [
    ...old.history,
    { at, customerId: old.customerId, date: old.date, items: old.items, totalPaise: old.totalPaise, paidPaise: old.paidPaise, mode: old.mode },
  ];
  return next;
}

export const rupees = (paise: number): string => {
  const r = paise / 100;
  const text = Math.abs(r).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 });
  return `${r < 0 ? '−' : ''}₹${text}`;
};

/** "Cheeni 2 kg, Surf 1 packet" */
export function itemsLine(e: Pick<Entry, 'items'>): string {
  return e.items
    .map((it) => [it.name, it.qty != null ? String(it.qty) : null, it.qty != null ? it.unit : null].filter(Boolean).join(' '))
    .join(', ');
}

export const displayName = (c: Customer): string => (c.aliases[0] ? `${c.name} (${c.aliases[0]})` : c.name);
