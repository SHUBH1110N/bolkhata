// The hisaab a customer gets on WhatsApp. Two forms, both in the layout the PM asked for on 2026-11-30:
//
//   a reminder, sent any day:      "Gupta Kirana se aapka hisaab, 18 Nov tak"
//   the month-end receipt:         "Gupta Kirana – November 2026 ka hisaab"
//
// Both show the same working, so the customer can check it line by line:
//   what was owed before the period, every bill in it (with what was paid and what went on udhaar), every payment,
//   and then: old dues + new udhaar − payments = what is owed now.
//
// Pure text from the ledger. Nothing here is written by the model.

import { addDays, monthEnd, monthName, monthStart, shortDate } from './dates.ts';
import { entriesOf, rupees } from './ledger.ts';
import { type BillItem, type Customer, type Entry, type Ledger, isReturn, udhaarPaise } from './types.ts';

export type HisaabKind = 'reminder' | 'month';

const SHORT_UNIT: Record<string, string> = { kg: 'kg', litre: 'L', liter: 'L' };

/** "2 kg cheeni", "1 L Fortune tel", "1 Surf". Packets, pieces and loaves are just a count, the way a bill is spoken. */
function itemText(it: BillItem): string {
  // An item whose Hindi name is all Hindi letters is an ordinary word (cheeni, aata); a brand keeps its capital (Surf).
  const ordinary = !/[A-Za-z]/.test(it.nameHi || it.name);
  const name = ordinary ? it.name.toLowerCase() : it.name;
  if (it.qty == null) return name;
  const unit = it.unit ? SHORT_UNIT[it.unit.toLowerCase()] : undefined;
  return [String(it.qty), unit, name].filter(Boolean).join(' ');
}

function billLine(e: Entry): string {
  if (isReturn(e)) return `${rupees(-e.totalPaise)} ka saaman wapas`;
  const udhaar = udhaarPaise(e);
  const how = e.paidPaise === 0 ? 'poora udhaar' : udhaar === 0 ? 'poora diya' : `${rupees(e.paidPaise)} diye, ${rupees(udhaar)} udhaar`;
  return `${rupees(e.totalPaise)} ka bill, ${how}`;
}

/** The month-end form is for a whole calendar month that is over; anything else is a reminder up to a date. */
export function hisaabKind(from: string, to: string, today: string): HisaabKind {
  return from === monthStart(from) && to === monthEnd(from) && to < today ? 'month' : 'reminder';
}

/** `from` and `to` are inclusive yyyy-mm-dd dates. */
export function hisaabMessage(l: Ledger, c: Customer, from: string, to: string, kind: HisaabKind): string {
  const mine = entriesOf(l, c.id).slice().reverse(); // oldest first
  let opening = 0;
  for (const e of mine) if (e.date < from) opening += e.type === 'bill' ? udhaarPaise(e) : -e.totalPaise;
  const inside = mine.filter((e) => e.date >= from && e.date <= to);
  const bills = inside.filter((e) => e.type === 'bill');
  const payments = inside.filter((e) => e.type === 'payment');
  const total = bills.reduce((s, e) => s + e.totalPaise, 0);
  const udhaar = bills.reduce((s, e) => s + udhaarPaise(e), 0);
  const paid = payments.reduce((s, e) => s + e.totalPaise, 0);
  const kul = opening + udhaar;
  const baaki = kul - paid;

  const dayBefore = addDays(from, -1);
  const oneMonth = from.slice(0, 7) === to.slice(0, 7);
  const lines: string[] = [
    `Namaste ${c.name} 🙏`,
    kind === 'month' ? `${l.shop.name} – ${monthName(from)} ${from.slice(0, 4)} ka hisaab` : `${l.shop.name} se aapka hisaab, ${shortDate(to)} tak`,
    '',
    kind === 'month' ? `Pichla baaki (${monthName(dayBefore)} se): ${rupees(opening)}` : `Pichla baaki (${shortDate(dayBefore)} tak): ${rupees(opening)}`,
  ];
  if (bills.length > 0) {
    lines.push('', `${oneMonth ? monthName(from) : `${shortDate(from)} – ${shortDate(to)}`} ki khareedari`);
    for (const e of bills) {
      lines.push(`${shortDate(e.date)} – ${billLine(e)}`);
      const items = e.items.map(itemText).join(', ');
      if (items) lines.push(items);
    }
    lines.push('', `Total: ${rupees(total)} (isme udhaar ${rupees(udhaar)})`);
  }
  if (payments.length > 0) {
    lines.push('', 'Udhaar chukaya');
    for (const e of payments) lines.push(`${shortDate(e.date)} – ${rupees(e.totalPaise)}`);
  }
  lines.push('', `Kul udhaar: ${rupees(kul)}`, `Chukaya: ${rupees(paid)}`, baaki < 0 ? `Advance jama: ${rupees(-baaki)}` : `Ab baaki: ${rupees(baaki)}`, '');
  if (l.shop.upi) lines.push(`UPI: ${l.shop.upi}`);
  lines.push('Dhanyavaad'); // no emoji here (asked for on 2026-11-30); the greeting keeps its 🙏
  return lines.join('\n');
}
