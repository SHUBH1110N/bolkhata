// The conversation logic. Input: the ledger, what the app is waiting for, and one Action from the server.
// Output: what to say, what to show, what to wait for next, and which ledger changes to save.
//
// Pure functions only (no fetch, no storage, no clock), so the whole "sentence → draft → haan → saved" path is
// unit-tested in tests/engine.test.ts without a microphone or an API key.
//
// Two rules hold everywhere:
//   1. Nothing is written until the shopkeeper says yes to a read-back. Every ledger change goes through a Draft.
//   2. The model never decides who or how much. Matching (match.ts) and maths (ledger.ts) are done here.

import { type Action, type PendingSummary, emptyAction } from '../../shared/action.ts';
import { type DateRange, monthEnd, monthName, monthNameHi, monthStart, rangeLabel, shortDate } from '../ledger/dates.ts';
import { hindiDate, hindiDigits, hindiNumber, hindiQty, hindiRupees, hindiUnit } from '../ledger/hindi.ts';
import {
  allBalances,
  applyOps,
  balancePaise,
  displayName,
  editedEntry,
  entriesOf,
  entryOnDate,
  findCustomer,
  itemsLine,
  lastEntry,
  lastPayment,
  monthBills,
  noPayment,
  previousPeriod,
  rupees,
  summary,
  topItems,
  udhaarByCustomer,
} from '../ledger/ledger.ts';
import { matchCustomer, matchRate, similarity, tokens } from '../ledger/match.ts';
import { uid } from '../ledger/seed.ts';
import { type BillItem, type Customer, type Entry, type Ledger, type LedgerOp, type PayMode, WALKIN_ID, isReturn, udhaarPaise } from '../ledger/types.ts';

// ---------- what the engine hands back ----------

export interface Reply {
  text: string; // Roman Hinglish, shown large on screen
  speak: string; // Devanagari, for the Hindi voice
}

export interface NewCustomerInfo {
  name: string;
  nameHi: string;
  descriptor: string | null;
  descriptorHi: string | null;
  phone: string | null;
}

type EntryPatch = Partial<Pick<Entry, 'customerId' | 'totalPaise' | 'paidPaise' | 'mode' | 'items'>>;

export type Draft =
  | {
      op: 'bill';
      customerId: string;
      items: BillItem[];
      totalPaise: number;
      paidPaise: number;
      mode: PayMode | null;
      date: string;
      totalFromItems: boolean; // the total was added up from the rate list, so it follows quantity corrections
      rateTotalPaise: number | null; // what the rate list says, when every item is priced
      newAlias: { alias: string; aliasHi: string } | null; // a new describing phrase to remember once saved
    }
  | { op: 'payment'; customerId: string; amountPaise: number; mode: PayMode | null; date: string }
  | { op: 'return'; customerId: string; items: BillItem[]; amountPaise: number; date: string } // goods brought back
  | { op: 'edit'; entryId: string; patch: EntryPatch }
  | { op: 'delete'; entryId: string }
  | { op: 'phone'; customerId: string; phone: string }
  | { op: 'send_bills'; from: string; to: string };

/** An action being worked on, with whatever has been pinned down so far. */
interface Work {
  action: Action;
  customerId: string | null;
  toCustomerId: string | null;
  newAlias: { alias: string; aliasHi: string } | null;
  focusCustomerId: string | null;
  /** The sentence said "unke", "unka", "inke"...: it points back at the customer just discussed. */
  pointsBack: boolean;
}

export type Pending =
  | { kind: 'confirm'; draft: Draft }
  | { kind: 'choose_customer'; optionIds: string[]; role: 'customer' | 'to'; unsure: boolean; newInfo: NewCustomerInfo | null; work: Work }
  | { kind: 'new_customer'; info: NewCustomerInfo; work: Work }
  | { kind: 'ask_amount'; work: Work }
  | { kind: 'ask_customer'; work: Work }
  | { kind: 'ask_phone'; work: Work };

export type Card =
  | { type: 'draft'; draft: Draft }
  | { type: 'choices'; options: { id: string; label: string; sub: string }[]; allowNew: boolean }
  | { type: 'list'; title: string; rows: { label: string; sub?: string; value: string; tone?: 'red' | 'green' }[] }
  | { type: 'statement'; customerId: string; title: string; text: string; speak: string }
  | { type: 'saved'; entryId: string | null; customerId: string | null };

export type View = { screen: 'home' | 'customers' | 'bahi' } | { screen: 'bills'; from: string; to: string } | { screen: 'khata'; customerId: string };

export interface StepResult {
  ops: LedgerOp[];
  pending: Pending | null;
  reply: Reply;
  card: Card | null;
  view: View | null;
  savedEntryId: string | null; // set when a new bill or payment was written, so the recording can be filed under it
  /** The customer this turn was about, when no card or screen already shows it. Keeps "unhone..." follow-ups working. */
  about?: string;
}

export interface StepContext {
  today: string; // yyyy-mm-dd IST
  now: number;
  transcript: string | null; // the sentence to file with a saved entry
  heard?: string | null; // what was heard this turn; tells "could not hear" apart from "did not understand"
  focusCustomerId?: string | null; // who the last turn was about, for follow-ups like "unka kitna baaki hai?"
  lastPeriod?: DateRange | null; // the period of the last question, for follow-ups like "inme se sabse zyada kiska?"
  focusFresh?: boolean; // the turn just before this one was about focusCustomerId (not an older turn)
}

// ---------- wording ----------

const R = (rupeesValue: number): number => Math.round(rupeesValue * 100);
const say = (text: string, speak: string): Reply => ({ text, speak });
const result = (reply: Reply, extra: Partial<StepResult> = {}): StepResult => ({ ops: [], pending: null, card: null, view: null, savedEntryId: null, reply, ...extra });

const who = (c: Customer): string => (c.aliases[0] ? `${c.name} ${c.aliases[0]}` : c.name);
const whoHi = (c: Customer): string => (c.aliasesHi[0] ? `${c.aliasesHi[0]} ${c.nameHi}` : c.nameHi);
const modeText = (m: PayMode | null): string => (m === 'upi' ? 'UPI' : 'cash');
const modeHi = (m: PayMode | null): string => (m === 'upi' ? 'UPI' : 'कैश');
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function itemsHi(items: BillItem[]): string {
  const parts = items.map((it) => [it.qty != null ? hindiQty(it.qty) : '', it.qty != null ? hindiUnit(it.unit) : '', it.nameHi || it.name].filter(Boolean).join(' '));
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} और ${parts[parts.length - 1]}`;
}

/** "Aaj", "October mein", "23 Nov – 29 Nov mein", "Abhi tak". */
function periodText(r: DateRange, today: string): { text: string; speak: string } {
  if (!r.from && !r.to) return { text: 'Abhi tak', speak: 'अभी तक' };
  const from = r.from ?? today;
  const to = r.to ?? today;
  if (from === to) return from === today ? { text: 'Aaj', speak: 'आज' } : { text: `${shortDate(from)} ko`, speak: `${hindiDate(from)} को` };
  const wholeMonth = from === monthStart(from) && from.slice(0, 7) === to.slice(0, 7) && (to === monthEnd(from) || to === today);
  if (wholeMonth) return { text: `${monthName(from)} mein`, speak: `${monthNameHi(from)} में` };
  return { text: `${rangeLabel({ from, to }, today)} mein`, speak: `${hindiDate(from)} से ${hindiDate(to)} तक` };
}

const rangeOf = (a: Action): DateRange => ({ from: a.periodFrom, to: a.periodTo });

// ---------- drafts: the read-back, and what "haan" writes ----------

function describeEntry(l: Ledger, e: Entry): { text: string; speak: string; customer: Customer | undefined } {
  const customer = findCustomer(l, e.customerId);
  const back = isReturn(e);
  const kind = back ? 'saaman wapsi' : e.type === 'bill' ? 'bill' : 'payment';
  const kindHi = back ? 'सामान वापसी' : e.type === 'bill' ? 'बिल' : 'पेमेंट';
  const amount = Math.abs(e.totalPaise);
  return {
    customer,
    text: `${customer ? who(customer) : 'Customer'} ka ${shortDate(e.date)} ka ${rupees(amount)} ka ${kind}`,
    speak: `${customer ? whoHi(customer) : 'ग्राहक'} का ${hindiDate(e.date)} का ${hindiRupees(amount)} का ${kindHi}`,
  };
}

export function readBack(l: Ledger, draft: Draft): Reply {
  switch (draft.op) {
    case 'bill': {
      const c = findCustomer(l, draft.customerId)!;
      const udhaar = draft.totalPaise - draft.paidPaise;
      const items = draft.items.length ? `${itemsLine(draft)}. ` : '';
      // Spoken as one sentence with commas. Four short sentences in a row ("शर्मा जी। दो किलो चीनी। एक सौ अस्सी रुपये उधार।")
      // made any voice sound like a machine reading a list.
      const itemsSpoken = draft.items.length ? `${itemsHi(draft.items)}, ` : '';
      if (draft.paidPaise === 0) {
        return say(`${who(c)}. ${items}${rupees(draft.totalPaise)} udhaar. Sahi hai?`, `${whoHi(c)}, ${itemsSpoken}${hindiRupees(draft.totalPaise)} उधार। सही है?`);
      }
      if (udhaar === 0) {
        return say(
          `${who(c)}. ${items}${rupees(draft.totalPaise)} ka bill, poora ${modeText(draft.mode)} se mila. Sahi hai?`,
          `${whoHi(c)}, ${itemsSpoken}${hindiRupees(draft.totalPaise)} का बिल, पूरा ${modeHi(draft.mode)} से मिला। सही है?`,
        );
      }
      return say(
        `${who(c)}. ${items}${rupees(draft.totalPaise)} ka bill, ${rupees(draft.paidPaise)} mile, ${rupees(udhaar)} udhaar. Sahi hai?`,
        `${whoHi(c)}, ${itemsSpoken}${hindiRupees(draft.totalPaise)} का बिल, ${hindiRupees(draft.paidPaise)} मिले, ${hindiRupees(udhaar)} उधार। सही है?`,
      );
    }
    case 'return': {
      const c = findCustomer(l, draft.customerId)!;
      const items = draft.items.length ? itemsLine(draft) : 'Saaman';
      const itemsSpoken = draft.items.length ? itemsHi(draft.items) : 'सामान';
      return say(`${who(c)}: ${items} wapas, ${rupees(draft.amountPaise)} kam karoon?`, `${whoHi(c)}: ${itemsSpoken} वापस, ${hindiRupees(draft.amountPaise)} कम करूँ?`);
    }
    case 'payment': {
      const c = l.customers.find((x) => x.id === draft.customerId)!;
      return say(
        `${who(c)} se ${rupees(draft.amountPaise)} mile, ${modeText(draft.mode)}. Sahi hai?`,
        `${whoHi(c)} से ${hindiRupees(draft.amountPaise)} मिले, ${modeHi(draft.mode)}। सही है?`,
      );
    }
    case 'edit': {
      const e = l.entries.find((x) => x.id === draft.entryId)!;
      const d = describeEntry(l, e);
      const p = draft.patch;
      if (p.customerId && p.customerId !== e.customerId) {
        const to = l.customers.find((c) => c.id === p.customerId)!;
        return say(`${d.text} ${who(to)} ke khate mein daal doon?`, `${d.speak} ${whoHi(to)} के खाते में डाल दूँ?`);
      }
      if (e.type === 'payment' || (p.totalPaise != null && p.totalPaise !== e.totalPaise)) {
        const next = p.totalPaise ?? e.totalPaise;
        return say(`${d.text} ${rupees(next)} kar doon?`, `${d.speak} ${hindiRupees(next)} कर दूँ?`);
      }
      const total = p.totalPaise ?? e.totalPaise;
      const paid = p.paidPaise ?? e.paidPaise;
      return say(
        `${d.text}: ${rupees(paid)} mile, ${rupees(total - paid)} udhaar kar doon?`,
        `${d.speak}: ${hindiRupees(paid)} मिले, ${hindiRupees(total - paid)} उधार कर दूँ?`,
      );
    }
    case 'delete': {
      const e = l.entries.find((x) => x.id === draft.entryId)!;
      const d = describeEntry(l, e);
      return say(`${d.text} hata doon?`, `${d.speak} हटा दूँ?`);
    }
    case 'phone': {
      const c = l.customers.find((x) => x.id === draft.customerId)!;
      return say(`${who(c)} ka number ${draft.phone} save karoon?`, `${whoHi(c)} का नंबर ${hindiDigits(draft.phone)} सेव करूँ?`);
    }
    case 'send_bills': {
      const n = monthBills(l, draft.from, draft.to).length;
      return say(`${monthName(draft.from)} ke bill ${n} logon ko bhejoon?`, `${monthNameHi(draft.from)} के बिल ${hindiNumber(n)} लोगों को भेजूँ?`);
    }
  }
}

function baakiLine(l: Ledger, c: Customer): Reply {
  const b = balancePaise(l, c.id);
  if (b > 0) return say(`${c.name} ka kul baaki ${rupees(b)}.`, `${c.nameHi} का कुल बाकी ${hindiRupees(b)}।`);
  if (b < 0) return say(`${c.name} ka ${rupees(-b)} advance jama hai.`, `${c.nameHi} का ${hindiRupees(-b)} एडवांस जमा है।`);
  return say(`${c.name} ka hisaab saaf hai.`, `${c.nameHi} का हिसाब साफ़ है।`);
}

// ---------- asking for a phone number ----------
// Reminders and bills go out on WhatsApp, which needs the customer's number. The app asks for it once, right after a
// new customer is added or after the first entry in a khata that has no number. "Baad mein" skips it: it never blocks
// a sale, and any new instruction ("Verma ji, 2 kilo cheeni") simply replaces the question.
const PHONE_ASK = say('Phone number bata dijiye, WhatsApp ke liye. Ya "baad mein" boliye.', 'फ़ोन नंबर बता दीजिए, WhatsApp के लिए। या "बाद में" बोलिए।');

const phoneWork = (customerId: string): Work => ({ action: emptyAction('update_customer'), customerId, toCustomerId: null, newAlias: null, focusCustomerId: null, pointsBack: false });

/** Adds the phone question to a "saved" reply when this was the first thing written for a customer with no number. */
function askPhoneAfter(before: Ledger, after: Ledger, customerId: string, r: StepResult): StepResult {
  const c = after.customers.find((x) => x.id === customerId);
  if (!c || c.phone) return r;
  if (entriesOf(before, customerId, true).length > 0) return r; // not their first entry: they were asked then
  return { ...r, reply: say(`${r.reply.text} ${PHONE_ASK.text}`, `${r.reply.speak} ${PHONE_ASK.speak}`), pending: { kind: 'ask_phone', work: phoneWork(customerId) } };
}

function commit(l: Ledger, draft: Draft, ctx: StepContext): StepResult {
  switch (draft.op) {
    case 'bill': {
      const entry: Entry = {
        id: uid(),
        customerId: draft.customerId,
        date: draft.date,
        createdAt: ctx.now,
        type: 'bill',
        items: draft.items,
        totalPaise: draft.totalPaise,
        paidPaise: draft.paidPaise,
        mode: draft.paidPaise > 0 ? (draft.mode ?? 'cash') : null,
        transcript: ctx.transcript,
        hasClip: false,
        status: 'active',
        history: [],
      };
      const ops: LedgerOp[] = [{ op: 'add_entry', entry }];
      if (draft.newAlias) ops.push({ op: 'add_alias', customerId: draft.customerId, ...draft.newAlias });
      if (draft.customerId === WALKIN_ID) {
        // Nobody's khata, so there is no balance to read out.
        return result(say(`Likh diya. Cash bikri ${rupees(draft.totalPaise)}.`, `लिख दिया। नकद बिक्री ${hindiRupees(draft.totalPaise)}।`), { ops, savedEntryId: entry.id, card: { type: 'saved', entryId: entry.id, customerId: null } });
      }
      const after = applyOps(l, ops);
      const c = after.customers.find((x) => x.id === draft.customerId)!;
      const b = baakiLine(after, c);
      return askPhoneAfter(l, after, c.id, result(say(`Likh diya. ${b.text}`, `लिख दिया। ${b.speak}`), { ops, savedEntryId: entry.id, card: { type: 'saved', entryId: entry.id, customerId: c.id } }));
    }
    case 'return': {
      // A bill with a negative total: the customer's udhaar and the day's sales both go down by this much.
      const entry: Entry = {
        id: uid(),
        customerId: draft.customerId,
        date: draft.date,
        createdAt: ctx.now,
        type: 'bill',
        items: draft.items,
        totalPaise: -draft.amountPaise,
        paidPaise: 0,
        mode: null,
        transcript: ctx.transcript,
        hasClip: false,
        status: 'active',
        history: [],
      };
      const ops: LedgerOp[] = [{ op: 'add_entry', entry }];
      const after = applyOps(l, ops);
      const c = after.customers.find((x) => x.id === draft.customerId)!;
      const b = baakiLine(after, c);
      return askPhoneAfter(l, after, c.id, result(say(`Wapsi likh di. ${b.text}`, `वापसी लिख दी। ${b.speak}`), { ops, savedEntryId: entry.id, card: { type: 'saved', entryId: entry.id, customerId: c.id } }));
    }
    case 'payment': {
      const entry: Entry = {
        id: uid(),
        customerId: draft.customerId,
        date: draft.date,
        createdAt: ctx.now,
        type: 'payment',
        items: [],
        totalPaise: draft.amountPaise,
        paidPaise: draft.amountPaise,
        mode: draft.mode ?? 'cash',
        transcript: ctx.transcript,
        hasClip: false,
        status: 'active',
        history: [],
      };
      const ops: LedgerOp[] = [{ op: 'add_entry', entry }];
      const after = applyOps(l, ops);
      const b = balancePaise(after, draft.customerId);
      const reply =
        b > 0
          ? say(`Likh diya. Ab ${rupees(b)} baaki.`, `लिख दिया। अब ${hindiRupees(b)} बाकी।`)
          : b < 0
            ? say(`Likh diya. ${rupees(-b)} advance jama hai.`, `लिख दिया। ${hindiRupees(-b)} एडवांस जमा है।`)
            : say('Likh diya. Hisaab saaf.', 'लिख दिया। हिसाब साफ़।');
      return askPhoneAfter(l, after, draft.customerId, result(reply, { ops, savedEntryId: entry.id, card: { type: 'saved', entryId: entry.id, customerId: draft.customerId } }));
    }
    case 'edit': {
      const old = l.entries.find((e) => e.id === draft.entryId)!;
      const next = editedEntry(old, draft.patch, ctx.now);
      const ops: LedgerOp[] = [{ op: 'replace_entry', entry: next }];
      const after = applyOps(l, ops);
      const c = after.customers.find((x) => x.id === next.customerId);
      const b = c ? baakiLine(after, c) : say('', '');
      return result(say(`Badal diya. ${b.text}`.trim(), `बदल दिया। ${b.speak}`.trim()), { ops, card: { type: 'saved', entryId: next.id, customerId: c?.id ?? null } });
    }
    case 'delete': {
      const old = l.entries.find((e) => e.id === draft.entryId)!;
      const ops: LedgerOp[] = [{ op: 'set_status', entryId: old.id, status: 'deleted' }];
      const after = applyOps(l, ops);
      const c = after.customers.find((x) => x.id === old.customerId);
      const b = c ? baakiLine(after, c) : say('', '');
      return result(say(`Hata diya. ${b.text}`, `हटा दिया। ${b.speak}`), { ops, card: { type: 'saved', entryId: null, customerId: c?.id ?? null } });
    }
    case 'phone': {
      const c = l.customers.find((x) => x.id === draft.customerId)!;
      return result(say(`${c.name} ka number save ho gaya.`, `${c.nameHi} का नंबर सेव हो गया।`), {
        ops: [{ op: 'set_phone', customerId: c.id, phone: draft.phone }],
        card: { type: 'saved', entryId: null, customerId: c.id },
      });
    }
    case 'send_bills': {
      const n = monthBills(l, draft.from, draft.to).length;
      return result(say(`${n} bill taiyaar hain. Bhejne ke liye har bill par WhatsApp dabaiye.`, `${hindiNumber(n)} बिल तैयार हैं। भेजने के लिए हर बिल पर WhatsApp दबाइए।`), {
        view: { screen: 'bills', from: draft.from, to: draft.to },
      });
    }
  }
}

const confirmStep = (l: Ledger, draft: Draft): StepResult => result(readBack(l, draft), { pending: { kind: 'confirm', draft }, card: { type: 'draft', draft } });

// ---------- finding the customer ----------

function infoFrom(a: Action, role: 'customer' | 'to'): NewCustomerInfo | null {
  const name = role === 'customer' ? a.customerName : a.toCustomerName;
  const descriptor = role === 'customer' ? a.customerDescriptor : a.toCustomerDescriptor;
  const shown = name ?? descriptor;
  if (!shown) return null;
  return {
    name: cap(shown),
    nameHi: (role === 'customer' ? (a.customerNameHi ?? a.customerDescriptorHi) : null) ?? cap(shown),
    descriptor: name ? descriptor : null,
    descriptorHi: name && role === 'customer' ? a.customerDescriptorHi : null,
    phone: role === 'customer' ? a.phone : null,
  };
}

/** Returns the customer id, or the question to ask before the work can go on. */
function resolveCustomer(l: Ledger, work: Work, role: 'customer' | 'to'): { id: string } | StepResult {
  const known = role === 'customer' ? work.customerId : work.toCustomerId;
  if (known) return { id: known };
  const a = work.action;
  const name = role === 'customer' ? a.customerName : a.toCustomerName;
  const descriptor = role === 'customer' ? a.customerDescriptor : a.toCustomerDescriptor;
  const info = infoFrom(a, role);

  if (!info) {
    // A question with no name right after talking about someone is about that person. A sale or payment needs more:
    // the sentence itself must point back ("ek Surf aur likh do unke khate mein"). The read-back then names the
    // customer, so a wrong guess is seen before anything is written.
    const focus = role === 'customer' && (READS.has(a.intent) || work.pointsBack) ? l.customers.find((c) => c.id === work.focusCustomerId) : undefined;
    if (focus) {
      work.customerId = focus.id;
      return { id: focus.id };
    }
    return result(say('Kiske khate mein?', 'किसके खाते में?'), { pending: { kind: 'ask_customer', work } });
  }

  const m = matchCustomer(l.customers, name, descriptor);
  if (m.kind === 'one') {
    if (role === 'customer') {
      work.customerId = m.customer.id;
      if (m.newAlias && descriptor) work.newAlias = { alias: descriptor, aliasHi: a.customerDescriptorHi ?? descriptor };
    } else work.toCustomerId = m.customer.id;
    return { id: m.customer.id };
  }
  if (m.kind === 'many') {
    const first = m.options[0]!;
    const sameName = m.options.every((o) => o.name === first.name);
    const labels = m.options.map((o) => (sameName ? (o.aliases[0] ?? o.name) : o.name));
    const labelsHi = m.options.map((o) => (sameName ? (o.aliasesHi[0] ?? o.nameHi) : o.nameHi));
    const reply = sameName
      ? say(`Kaunse ${first.name}? ${labels.join(' ya ')}?`, `कौन से ${first.nameHi}? ${labelsHi.join(' या ')}?`)
      : say(`${labels.join(' ya ')}?`, `${labelsHi.join(' या ')}?`);
    // A description nobody has ("F202 waale Sharma ji") may be a new person, so that choice is offered too.
    const newInfo = m.unsure || (descriptor && tokens(descriptor).length > 0) ? info : null;
    return result(reply, {
      pending: { kind: 'choose_customer', optionIds: m.options.map((o) => o.id), role, unsure: m.unsure, newInfo, work },
      card: { type: 'choices', options: m.options.map((o) => ({ id: o.id, label: o.name, sub: o.aliases[0] ?? '' })), allowNew: newInfo != null },
    });
  }
  // Nobody by that name: offer to open a khata (submitted spec, step D).
  const label = info.descriptor ? `${info.name} (${info.descriptor})` : info.name;
  const labelHi = info.descriptorHi ? `${info.descriptorHi} ${info.nameHi}` : info.nameHi;
  return result(say(`${label} naye customer hain. Jod doon?`, `${labelHi} नए ग्राहक हैं। जोड़ दूँ?`), { pending: { kind: 'new_customer', info, work } });
}

const isStep = (x: { id: string } | StepResult): x is StepResult => 'reply' in x;
const READS = new Set<Action['intent']>(['report', 'show_khata', 'send_statement']);

function newCustomer(info: NewCustomerInfo, now: number): Customer {
  return {
    id: uid(),
    name: info.name,
    nameHi: info.nameHi,
    aliases: info.descriptor ? [info.descriptor] : [],
    aliasesHi: info.descriptor ? [info.descriptorHi ?? info.descriptor] : [],
    phone: info.phone && info.phone.length === 10 ? info.phone : null,
    createdAt: now,
  };
}

// ---------- each kind of request ----------

function billItems(l: Ledger, a: Action): BillItem[] {
  return a.items.map((it) => {
    const rate = matchRate(l.rates, it.name, it.nameHi);
    const pricePaise = it.price != null ? R(it.price) : rate && it.qty != null ? Math.round(rate.pricePaise * it.qty) : null;
    return { name: rate?.name ?? cap(it.name), nameHi: rate?.nameHi ?? it.nameHi ?? it.name, qty: it.qty, unit: (rate && it.unit === 'piece' ? rate.unit : it.unit) ?? (it.qty != null ? (rate?.unit ?? null) : null), pricePaise };
  });
}

const rateTotal = (items: BillItem[]): number | null => (items.length > 0 && items.every((i) => i.pricePaise != null) ? items.reduce((s, i) => s + i.pricePaise!, 0) : null);

function doSale(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const a = work.action;
  // "300 ki bikri, cash": no name and nothing about udhaar is a sale over the counter. It counts in the day's sales and
  // goes in nobody's khata. Udhaar with no name still asks whose khata, because udhaar needs a person.
  const pointsAtSomeone = work.pointsBack && !!work.focusCustomerId;
  const walkIn = !work.customerId && !pointsAtSomeone && !a.customerName && !a.customerDescriptor && a.payKind !== 'full_udhaar' && a.payKind !== 'part' && a.udhaarAmount == null;
  let customerId = WALKIN_ID;
  if (!walkIn) {
    const r = resolveCustomer(l, work, 'customer');
    if (isStep(r)) return r;
    customerId = r.id;
  }
  const items = billItems(l, a);
  const fromRates = rateTotal(items);
  const totalPaise = a.billTotal != null ? R(a.billTotal) : fromRates;
  if (totalPaise == null || totalPaise <= 0) {
    return result(say('Bill kitne ka hai?', 'बिल कितने का है?'), { pending: { kind: 'ask_amount', work } });
  }
  let paidPaise = 0; // with nothing said about payment, it is udhaar: this is an udhaar khata, and the read-back says so
  if (a.payKind === 'full_paid') paidPaise = totalPaise;
  else if (a.payKind === 'full_udhaar') paidPaise = 0;
  else if (a.paidAmount != null) paidPaise = R(a.paidAmount);
  else if (a.udhaarAmount != null) paidPaise = totalPaise - R(a.udhaarAmount);
  if (walkIn) paidPaise = totalPaise;
  paidPaise = Math.max(0, Math.min(paidPaise, totalPaise));
  return confirmStep(l, {
    op: 'bill',
    customerId,
    items,
    totalPaise,
    paidPaise,
    mode: a.mode ?? (paidPaise > 0 ? 'cash' : null),
    date: ctx.today,
    totalFromItems: a.billTotal == null,
    rateTotalPaise: fromRates,
    newAlias: work.newAlias,
  });
}

/** "Sharma ji ne Surf wapas kiya, 90 kam karo": goods come back, the customer's udhaar goes down. */
function doReturn(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const r = resolveCustomer(l, work, 'customer');
  if (isStep(r)) return r;
  const a = work.action;
  const items = billItems(l, a);
  const said = a.amount ?? a.billTotal ?? a.correctionValue;
  const amountPaise = said != null ? R(said) : rateTotal(items); // no amount said: the rate list prices what came back
  if (amountPaise == null || amountPaise <= 0) {
    return result(say('Kitne rupaye kam karoon?', 'कितने रुपये कम करूँ?'), { pending: { kind: 'ask_amount', work } });
  }
  return confirmStep(l, { op: 'return', customerId: r.id, items, amountPaise, date: ctx.today });
}

function doPayment(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const r = resolveCustomer(l, work, 'customer');
  if (isStep(r)) return r;
  const a = work.action;
  const owed = balancePaise(l, r.id);
  let amountPaise = a.amount != null ? R(a.amount) : a.paidAmount != null ? R(a.paidAmount) : null;
  if (a.settleAll) {
    if (owed <= 0) {
      const c = l.customers.find((x) => x.id === r.id)!;
      return result(say(`${c.name} ka hisaab pehle se saaf hai.`, `${c.nameHi} का हिसाब पहले से साफ़ है।`));
    }
    amountPaise = owed;
  }
  if (amountPaise == null || amountPaise <= 0) {
    return result(say('Kitne rupaye diye?', 'कितने रुपये दिए?'), { pending: { kind: 'ask_amount', work } });
  }
  return confirmStep(l, { op: 'payment', customerId: r.id, amountPaise, mode: a.mode ?? 'cash', date: ctx.today });
}

/** The saved entry a "cancel / fix / move" sentence points at. */
function findEntry(l: Ledger, a: Action, customerId: string | null, today: string): Entry | null {
  if (a.entryWhich === 'date' && a.entryDate && a.entryDate <= today) return entryOnDate(l, customerId, a.entryDate);
  return lastEntry(l, customerId ?? undefined);
}

// A correction with no number in it. The model writes "the customer paid" in more than one way (seen 2026-11-30:
// payKind full_paid, settleAll, or just the field "paid_amount" with nothing in it), so code accepts all of them.
// It may also copy the draft's total and items back alongside. So: with no corrected number, a clear "fully paid" or
// "fully udhaar" always wins; the bare field name counts only when no other number came with it.
const bare = (a: Action): boolean => a.billTotal == null && a.amount == null;
const saysPaid = (a: Action): boolean => a.correctionValue == null && (a.payKind === 'full_paid' || a.settleAll || (a.correctionField === 'paid_amount' && bare(a)));
const saysUdhaar = (a: Action): boolean => a.correctionValue == null && (a.payKind === 'full_udhaar' || (a.correctionField === 'udhaar_amount' && bare(a)));

function patchFromCorrection(e: Pick<Entry, 'type' | 'totalPaise' | 'paidPaise'>, a: Action): EntryPatch | null {
  // "Nahi, paise de diye" / "nahi, udhaar tha": no corrected number, the whole bill flips.
  if (e.type === 'bill') {
    if (saysPaid(a)) return { paidPaise: e.totalPaise, mode: a.mode ?? 'cash' };
    if (saysUdhaar(a)) return { paidPaise: 0, mode: null };
  }
  const v = a.correctionValue ?? a.billTotal ?? a.amount;
  if (v == null && !a.mode) return null;
  const field = a.correctionField ?? (e.type === 'payment' ? 'payment_amount' : 'bill_total');
  if (field === 'mode' && a.mode) return { mode: a.mode };
  if (v == null) return null;
  const paise = R(v);
  if (e.type === 'payment') return { totalPaise: paise, paidPaise: paise };
  if (field === 'paid_amount') return { paidPaise: Math.min(paise, e.totalPaise) };
  if (field === 'udhaar_amount') return { paidPaise: Math.max(0, e.totalPaise - paise) };
  // A new bill total. A bill that was fully paid stays fully paid; otherwise the paid part is what was really handed over.
  return { totalPaise: paise, paidPaise: e.paidPaise === e.totalPaise ? paise : Math.min(e.paidPaise, paise) };
}

function doEntryChange(l: Ledger, work: Work, ctx: StepContext): StepResult {
  let a = work.action;
  // "Ye wala bill to dairy waale Sharma ji ka tha" names one person. The model sometimes writes that name twice, once
  // as the owner now (without the describing words) and once as the right owner. The first is not a second person.
  if (a.intent === 'move_entry' && a.customerName && a.toCustomerName && a.customerName.toLowerCase() === a.toCustomerName.toLowerCase() && (!a.customerDescriptor || a.customerDescriptor === a.toCustomerDescriptor)) {
    a = { ...a, customerName: null, customerNameHi: null, customerDescriptor: null, customerDescriptorHi: null };
    work = { ...work, action: a };
  }
  let customerId: string | null = work.customerId;
  if (!customerId && (a.customerName || a.customerDescriptor)) {
    const r = resolveCustomer(l, work, 'customer');
    if (isStep(r)) return r;
    customerId = r.id;
  }
  if (a.intent === 'move_entry') {
    const hasTo = !!(work.toCustomerId || a.toCustomerName || a.toCustomerDescriptor);
    if (!customerId && !hasTo) return result(say('Kiska bill tha?', 'किसका बिल था?'), { pending: { kind: 'ask_customer', work } });
    // Both named ("Gupta ji ka bill Sharma ji ka tha"): the bill is Gupta ji's, it goes to Sharma ji.
    // Only one named ("ye wala bill to dairy waale Sharma ji ka tha"): that is the right owner, whichever field the
    // model put them in, and the bill meant is the last one written (or the one on the date said), whoever it is under.
    let targetId = customerId;
    if (hasTo) {
      const to = resolveCustomer(l, work, 'to');
      if (isStep(to)) return to;
      targetId = to.id;
    }
    // The model sometimes writes the one name it heard in both places. That is still "only the right owner named".
    const fromKnown = hasTo && !!customerId && customerId !== targetId;
    const e = findEntry(l, a, fromKnown ? customerId : null, ctx.today);
    if (!e) return notFound();
    if (!targetId || targetId === e.customerId) return result(say('Yeh bill pehle se usi khate mein hai.', 'यह बिल पहले से उसी खाते में है।'));
    return confirmStep(l, { op: 'edit', entryId: e.id, patch: { customerId: targetId } });
  }
  const e = findEntry(l, a, customerId, ctx.today);
  if (!e) return notFound();
  if (a.intent === 'cancel_entry') return confirmStep(l, { op: 'delete', entryId: e.id });
  const patch = patchFromCorrection(e, a);
  if (!patch) {
    const d = describeEntry(l, e);
    return result(say(`${d.text} mein kya badalna hai? Naya amount boliye.`, `${d.speak} में क्या बदलना है? नया अमाउंट बोलिए।`));
  }
  return confirmStep(l, { op: 'edit', entryId: e.id, patch });
}

const notFound = (): StepResult => result(say('Aisi koi entry nahi mili.', 'ऐसी कोई एंट्री नहीं मिली।'));

function doPhone(l: Ledger, work: Work): StepResult {
  const r = resolveCustomer(l, work, 'customer');
  if (isStep(r)) return r;
  // Exactly ten digits. Eleven is a mishearing, not a number to trim: trimming it once saved a wrong number.
  const phone = (work.action.phone ?? '').replace(/\D/g, '');
  if (phone.length !== 10) return result(say('Poora 10 ank ka number boliye.', 'पूरा दस अंक का नंबर बोलिए।'), { pending: { kind: 'ask_phone', work } });
  return confirmStep(l, { op: 'phone', customerId: r.id, phone });
}

export function statementFor(l: Ledger, c: Customer, range: DateRange, today: string): { text: string; speak: string; title: string } {
  const mine = entriesOf(l, c.id)
    .filter((e) => (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to))
    .reverse();
  const udhaar = mine.reduce((s, e) => s + udhaarPaise(e), 0);
  const paid = mine.filter((e) => e.type === 'payment').reduce((s, e) => s + e.totalPaise, 0);
  const due = balancePaise(l, c.id);
  const p = periodText(range, today);
  const lines = mine
    .filter((e) => e.type === 'payment' || udhaarPaise(e) !== 0)
    .map((e) =>
      e.type === 'payment'
        ? `${shortDate(e.date)}: ${rupees(e.totalPaise)} jama`
        : isReturn(e)
          ? `${shortDate(e.date)}: ${itemsLine(e) || 'Saaman'} wapas, ${rupees(-e.totalPaise)} kam`
          : `${shortDate(e.date)}: ${itemsLine(e) || 'Saaman'}, ${rupees(udhaarPaise(e))} udhaar`,
    );
  const text = [
    `Namaste ${c.name}, ${l.shop.name} se.`,
    `${p.text} ka udhaar hisaab:`,
    ...lines,
    `Udhaar ${rupees(udhaar)}${paid > 0 ? `, jama ${rupees(paid)}` : ''}.`,
    `Kul baaki ${rupees(Math.max(0, due))} (${shortDate(today)} tak).`,
    'Dhanyavaad!',
  ].join('\n');
  const speak = `${l.shop.nameHi}। ${c.nameHi}, ${p.speak} ${hindiRupees(udhaar)} का उधार${paid > 0 ? `, ${hindiRupees(paid)} जमा` : ''}। कुल बाकी ${hindiRupees(Math.max(0, due))}।`;
  return { text, speak, title: `${displayName(c)} · ${p.text.replace(/ mein$/, '')}` };
}

function doStatement(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const r = resolveCustomer(l, work, 'customer');
  if (isStep(r)) return r;
  const c = l.customers.find((x) => x.id === r.id)!;
  const s = statementFor(l, c, rangeOf(work.action), ctx.today);
  const reply = c.phone
    ? say(`${c.name} ka udhaar bill taiyaar hai. WhatsApp dabaiye.`, `${c.nameHi} का उधार बिल तैयार है। WhatsApp दबाइए।`)
    : say(`${c.name} ka bill taiyaar hai, par number save nahi hai. WhatsApp mein contact chuniye.`, `${c.nameHi} का बिल तैयार है, पर नंबर सेव नहीं है। WhatsApp में कॉन्टैक्ट चुनिए।`);
  return result(reply, { card: { type: 'statement', customerId: c.id, title: s.title, text: s.text, speak: s.speak } });
}

function doSendBills(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const a = work.action;
  const from = a.periodFrom ?? monthStart(ctx.today);
  const end = a.periodTo ?? monthEnd(from);
  const to = end > ctx.today ? ctx.today : end;
  if (monthBills(l, from, to).length === 0) return result(say(`${monthName(from)} mein kisi ka baaki nahi hai.`, `${monthNameHi(from)} में किसी का बाकी नहीं है।`));
  return confirmStep(l, { op: 'send_bills', from, to });
}

// Every way a shopkeeper points back at a person without naming them. Built from stems and endings, because people
// say far more forms than the textbook ones: "inhone" and also "inne", "इन्होंने" and also "इनने", "unpe", "इनसे".
// ("Inme" / "इनमें" is not here: that points at a list, not a person.)
const POINTS_BACK = new RegExp(
  [
    '\\b(in|un)(ne|hone|hon|ho|ka|ki|ke|ko|se|pe|par|he|hen|hi)\\b',
    '\\b(is|us)(ne|ka|ki|ke|ko|pe|par)\\b',
    '(?<![\\u0900-\\u097F])(इन|उन)(ने|नें|्ने|्होंने|्होने|होंने|होने|का|की|के|को|से|पे|पर|्हें|्हे|्हीं)(?![\\u0900-\\u097F])',
    '(?<![\\u0900-\\u097F])(इस|उस)(ने|का|की|के|को|से|पे|पर|े)(?![\\u0900-\\u097F])',
  ].join('|'),
  'i',
);

// "Inme se sabse zyada kiska?": "among these" means the same period as the question just before.
const AMONG_THESE = /\b(in|un|is|us)\s?me(in)?\s+se\b|\b(inme|unme|isme|usme|inmein|unmein)\b|इनमें|उनमें|इसमें|उसमें|इन\s+में|उन\s+में/i;

// "Usi mahine kitna wapas aaya?": the same month (week, day) as the question just before.
const SAME_PERIOD = /\b(usi|us|isi|wahi|vahi)\s+(mahine|maheene|mahina|hafte|hafta|din|month|week)\b|(उसी|उस|इसी|वही)\s+(महीने|महीना|हफ्ते|हफ़्ते|दिन|month|week)/i;
/** True when the sentence leans on the period of the question before it. The session then keeps that period. */
export const carriesPeriod = (heard: string | null | undefined): boolean => AMONG_THESE.test(heard ?? '') || SAME_PERIOD.test(heard ?? '');

function doReport(l: Ledger, work: Work, ctx: StepContext): StepResult {
  const a = work.action;
  // "Inme se" and "usi mahine" mean the period of the question just before. Code knows that period for certain,
  // so it is used whatever the model wrote (it once went back two questions instead of one).
  let range = rangeOf(a);
  if (ctx.lastPeriod && carriesPeriod(ctx.heard)) range = ctx.lastPeriod;
  const p = periodText(range, ctx.today);
  // "Inka October mein kitna udhaar tha?" comes back as a balance question with a period. A balance has no period:
  // what is being asked is the udhaar taken in that period. (A stray "aaj" is not a period for this.)
  const past = (range.from != null || range.to != null) && !(range.from === ctx.today && range.to === ctx.today);
  const report = a.report === 'customer_balance' && past ? 'udhaar_given' : a.report;
  const needsCustomer = report === 'customer_balance' || report === 'last_payment' || report === 'last_bill' || report === 'customer_phone';
  // These work for the whole shop, or for one customer when one is named ("Sharma ji ne is mahine kitna udhaar liya?").
  const takesCustomer = report === 'customer_bills' || report === 'total_sales' || report === 'udhaar_given' || report === 'cash_vs_udhaar' || report === 'payments_received';
  // "Unhone is mahine kitna udhaar liya?" has no name. The pronoun says it is about the customer just discussed.
  // So does carrying on ("aur October mein?") when the answer just before was about one customer.
  const back = !!work.focusCustomerId && (POINTS_BACK.test(ctx.heard ?? '') || (ctx.focusFresh === true && CARRIES_ON.test(ctx.heard ?? '')));
  let c: Customer | undefined;
  if (needsCustomer || (takesCustomer && (a.customerName || a.customerDescriptor || back))) {
    const r = resolveCustomer(l, work, 'customer');
    if (isStep(r)) return r;
    c = l.customers.find((x) => x.id === r.id)!;
  }
  const owing = allBalances(l).filter((b) => b.balancePaise > 0);
  const balanceRows = (rows: typeof owing) => rows.map((b) => ({ label: b.customer.name, sub: b.customer.aliases[0], value: rupees(b.balancePaise), tone: 'red' as const }));

  switch (report) {
    case 'customer_balance': {
      const b = balancePaise(l, c!.id);
      const line = baakiLine(l, c!);
      return result(b > 0 ? say(`${who(c!)} ka ${rupees(b)} baaki hai.`, `${whoHi(c!)} का ${hindiRupees(b)} बाकी है।`) : line, {
        card: { type: 'list', title: displayName(c!), rows: [{ label: 'Kul baaki', value: rupees(Math.max(0, b)), tone: b > 0 ? 'red' : 'green' }] },
        view: { screen: 'khata', customerId: c!.id },
      });
    }
    case 'all_balances': {
      if (owing.length === 0) return result(say('Kisi ka kuch baaki nahi hai.', 'किसी का कुछ बाकी नहीं है।'));
      const top = owing.slice(0, 5);
      return result(
        say(top.map((b) => `${who(b.customer)} ${rupees(b.balancePaise)}`).join(', ') + '.', top.map((b) => `${whoHi(b.customer)} ${hindiNumber(b.balancePaise / 100)}`).join(', ') + '।'),
        { card: { type: 'list', title: 'Kiska kitna baaki', rows: balanceRows(owing) }, view: { screen: 'customers' } },
      );
    }
    case 'top_debtor': {
      const least = a.order === 'least';
      const inPeriod = range.from != null || range.to != null;
      // With a period ("November mein") it ranks udhaar taken in that period; without one, what is owed today.
      const base = inPeriod ? udhaarByCustomer(l, range) : owing;
      const ranked = least ? [...base].reverse() : base; // "sabse kam" is among people who owe something
      const b = ranked[0];
      if (!b) return result(inPeriod ? say(`${p.text} kisi ne udhaar nahi liya.`, `${p.speak} किसी ने उधार नहीं लिया।`) : say('Kisi ka kuch baaki nahi hai.', 'किसी का कुछ बाकी नहीं है।'));
      const word = least ? 'kam' : 'zyada';
      const wordHi = least ? 'कम' : 'ज़्यादा';
      const n = a.limit != null && a.limit > 1 ? Math.min(Math.round(a.limit), 10) : 1;
      if (n === 1 && inPeriod) {
        return result(
          say(`${p.text} sabse ${word} udhaar ${who(b.customer)} ne liya: ${rupees(b.balancePaise)}.`, `${p.speak} सबसे ${wordHi} उधार ${whoHi(b.customer)} ने लिया: ${hindiRupees(b.balancePaise)}।`),
          { card: { type: 'list', title: `Sabse ${word} udhaar · ${p.text.replace(/ mein$/, '')}`, rows: balanceRows(ranked.slice(0, 3)) }, about: b.customer.id },
        );
      }
      if (n > 1 || inPeriod) {
        const top = ranked.slice(0, n);
        const what = inPeriod ? 'udhaar' : 'baaki';
        const whatHi = inPeriod ? 'उधार' : 'बाकी';
        const lead = inPeriod ? `${p.text} sabse ${word} ${what}` : `Sabse ${word} ${what}`;
        const leadHi = inPeriod ? `${p.speak} सबसे ${wordHi} ${whatHi}` : `सबसे ${wordHi} ${whatHi}`;
        return result(
          say(`${lead}: ${top.map((x) => `${who(x.customer)} ${rupees(x.balancePaise)}`).join(', ')}.`, `${leadHi}: ${top.map((x) => `${whoHi(x.customer)} ${hindiRupees(x.balancePaise)}`).join(', ')}।`),
          { card: { type: 'list', title: `${lead}${n > 1 ? ` · top ${top.length}` : ''}`, rows: balanceRows(top) } },
        );
      }
      return result(say(`Sabse ${word} ${who(b.customer)} ka baaki hai: ${rupees(b.balancePaise)}.`, `सबसे ${least ? 'कम' : 'ज़्यादा'} ${whoHi(b.customer)} का बाकी है: ${hindiRupees(b.balancePaise)}।`), {
        card: { type: 'list', title: `Sabse ${word} baaki`, rows: balanceRows(ranked.slice(0, 3)) },
        about: b.customer.id, // "unhone last payment kab kiya?" next is about this person
      });
    }
    case 'customer_phone': {
      const phone = c!.phone;
      return result(
        phone
          ? say(`${who(c!)} ka number ${phone.slice(0, 5)} ${phone.slice(5)} hai.`, `${whoHi(c!)} का नंबर ${hindiDigits(phone)} है।`)
          : say(`${who(c!)} ka number save nahi hai.`, `${whoHi(c!)} का नंबर सेव नहीं है।`),
        { view: { screen: 'khata', customerId: c!.id } },
      );
    }
    case 'no_payment': {
      const rows = noPayment(l, range);
      const since = range.from != null || range.to != null ? `${p.text} ` : 'Abhi tak ';
      const sinceHi = range.from != null || range.to != null ? `${p.speak} ` : 'अभी तक ';
      if (rows.length === 0) return result(say(`${since}sabne kuch na kuch diya hai.`, `${sinceHi}सबने कुछ न कुछ दिया है।`));
      const top = rows.slice(0, 5);
      const only = rows.length === 1 ? rows[0] : undefined;
      if (only) {
        return result(say(`${since}sirf ${who(only.customer)} ne koi payment nahi di. ${rupees(only.balancePaise)} baaki hai.`, `${sinceHi}सिर्फ़ ${whoHi(only.customer)} ने कोई पेमेंट नहीं दी। ${hindiRupees(only.balancePaise)} बाकी है।`), {
          card: { type: 'list', title: `Payment nahi di · ${since.trim().replace(/ mein$/, '')}`, rows: balanceRows(rows) },
        });
      }
      return result(
        say(
          `${since}${rows.length} logon ne koi payment nahi di: ${top.map((b) => `${who(b.customer)} ${rupees(b.balancePaise)}`).join(', ')}.`,
          `${sinceHi}${hindiNumber(rows.length)} लोगों ने कोई पेमेंट नहीं दी: ${top.map((b) => `${whoHi(b.customer)} ${hindiRupees(b.balancePaise)} बाकी`).join(', ')}।`,
        ),
        { card: { type: 'list', title: `Payment nahi di · ${since.trim().replace(/ mein$/, '')}`, rows: balanceRows(rows) } },
      );
    }
    case 'count_above': {
      const limit = R(a.amount ?? 1000);
      const over = owing.filter((b) => b.balancePaise > limit);
      const names = over.map((b) => who(b.customer)).join(', ');
      const namesHi = over.map((b) => whoHi(b.customer)).join(', ');
      return result(
        over.length === 0
          ? say(`Kisi ka ${rupees(limit)} se upar udhaar nahi hai.`, `किसी का ${hindiRupees(limit)} से ऊपर उधार नहीं है।`)
          : say(`${over.length} logon ka ${rupees(limit)} se upar udhaar hai: ${names}.`, `${hindiNumber(over.length)} लोगों का ${hindiRupees(limit)} से ऊपर उधार है: ${namesHi}।`),
        { card: { type: 'list', title: `${rupees(limit)} se upar udhaar`, rows: balanceRows(over) } },
      );
    }
    case 'total_sales': {
      const s = summary(l, range, c?.id);
      const line = c
        ? say(`${who(c)} ne ${p.text} ${rupees(s.salesPaise)} ka saaman liya, ${s.sales} bill.`, `${whoHi(c)} ने ${p.speak} ${hindiRupees(s.salesPaise)} का सामान लिया, ${hindiNumber(s.sales)} बिल।`)
        : say(`${p.text} ${rupees(s.salesPaise)} ki sale hui, ${s.sales} bill.`, `${p.speak} ${hindiRupees(s.salesPaise)} की सेल हुई, ${hindiNumber(s.sales)} बिल।`);
      return result(line, {
        ...(c ? { about: c.id } : {}),
        card: {
          type: 'list',
          title: `Sale · ${p.text.replace(/ mein$/, '')}`,
          rows: [
            { label: 'Kul sale', sub: `${s.sales} bill`, value: rupees(s.salesPaise) },
            { label: 'Turant mila', value: rupees(s.paidUpfrontPaise), tone: 'green' },
            { label: 'Udhaar gaya', value: rupees(s.udhaarPaise), tone: 'red' },
          ],
        },
      });
    }
    case 'udhaar_given': {
      const s = summary(l, range, c?.id);
      const line = c
        ? say(`${who(c)} ne ${p.text} ${rupees(s.udhaarPaise)} ka saaman udhaar liya.`, `${whoHi(c)} ने ${p.speak} ${hindiRupees(s.udhaarPaise)} का सामान उधार लिया।`)
        : say(`${p.text} ${rupees(s.udhaarPaise)} ka saaman udhaar gaya.`, `${p.speak} ${hindiRupees(s.udhaarPaise)} का सामान उधार गया।`);
      const total = [{ label: 'Udhaar gaya', value: rupees(s.udhaarPaise), tone: 'red' as const }, { label: 'Wapas aaya', value: rupees(s.recoveredPaise), tone: 'green' as const }];
      // For the whole shop: the total, then who took how much, biggest first.
      const split = c ? [] : udhaarByCustomer(l, range);
      if (split.length > 0) {
        const top = split.slice(0, 5);
        return result(
          say(
            `${p.text} ${rupees(s.udhaarPaise)} ka saaman udhaar gaya: ${top.map((b) => `${who(b.customer)} ${rupees(b.balancePaise)}`).join(', ')}.`,
            `${p.speak} ${hindiRupees(s.udhaarPaise)} का सामान उधार गया। ${top.map((b) => `${whoHi(b.customer)} ${hindiRupees(b.balancePaise)}`).join(', ')}।`,
          ),
          { card: { type: 'list', title: `Udhaar · ${p.text.replace(/ mein$/, '')}`, rows: [...total, ...balanceRows(split)] } },
        );
      }
      return result(line, {
        ...(c ? { about: c.id } : {}),
        card: { type: 'list', title: `Udhaar · ${p.text.replace(/ mein$/, '')}`, rows: total },
      });
    }
    case 'payments_received': {
      const s = summary(l, range, c?.id);
      const line = c
        ? say(`${who(c)} ne ${p.text} ${rupees(s.recoveredPaise)} wapas diye.`, `${whoHi(c)} ने ${p.speak} ${hindiRupees(s.recoveredPaise)} वापस दिए।`)
        : say(`${p.text} ${rupees(s.recoveredPaise)} udhaar wapas aaya.`, `${p.speak} ${hindiRupees(s.recoveredPaise)} उधार वापस आया।`);
      return result(line, { ...(c ? { about: c.id } : {}), card: { type: 'list', title: `Udhaar wapas · ${p.text.replace(/ mein$/, '')}`, rows: [{ label: 'Wapas aaya', value: rupees(s.recoveredPaise), tone: 'green' }] } });
    }
    case 'cash_vs_udhaar': {
      const s = summary(l, range, c?.id);
      const cashIn = s.cashPaise + s.upiPaise;
      return result(
        say(`${c ? `${who(c)} se ` : ''}${p.text} ${rupees(cashIn)} aaya (cash ${rupees(s.cashPaise)}, UPI ${rupees(s.upiPaise)}) aur ${rupees(s.udhaarPaise)} udhaar gaya.`, `${p.speak} ${hindiRupees(cashIn)} आया, और ${hindiRupees(s.udhaarPaise)} उधार गया।`),
        {
          ...(c ? { about: c.id } : {}),
          card: {
            type: 'list',
            title: `Cash aur udhaar · ${p.text.replace(/ mein$/, '')}`,
            rows: [
              { label: 'Cash aaya', value: rupees(s.cashPaise), tone: 'green' },
              { label: 'UPI aaya', value: rupees(s.upiPaise), tone: 'green' },
              { label: 'Udhaar gaya', value: rupees(s.udhaarPaise), tone: 'red' },
            ],
          },
        },
      );
    }
    case 'top_item': {
      const least = a.order === 'least';
      const items = least ? topItems(l, range).reverse() : topItems(l, range);
      const first = items[0];
      if (!first) return result(say(`${p.text} koi item nahi bika.`, `${p.speak} कोई आइटम नहीं बिका।`));
      const word = least ? 'kam' : 'zyada';
      return result(say(`${p.text} sabse ${word} ${first.name} bika, ${first.bills} bill mein.`, `${p.speak} सबसे ${least ? 'कम' : 'ज़्यादा'} ${first.nameHi} बिका, ${hindiNumber(first.bills)} बिल में।`), {
        card: { type: 'list', title: `Sabse ${word} bika · ${p.text.replace(/ mein$/, '')}`, rows: items.slice(0, 5).map((i) => ({ label: i.name, value: `${i.bills} bill` })) },
      });
    }
    case 'customer_bills': {
      if (!c) {
        // "Aaj kya kya bika?": every bill in the period.
        const all = l.entries.filter((e) => e.status === 'active' && e.type === 'bill' && !isReturn(e) && (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to)).sort((x, y) => y.createdAt - x.createdAt);
        if (all.length === 0) return result(say(`${p.text} koi bill nahi bana.`, `${p.speak} कोई बिल नहीं बना।`));
        const sum = all.reduce((t, e) => t + e.totalPaise, 0);
        const things = topItems({ ...l, entries: all }, { from: null, to: null }).slice(0, 4);
        return result(
          say(`${p.text} ${all.length} bill bane, kul ${rupees(sum)}. Sabse zyada: ${things.map((i) => i.name).join(', ')}.`, `${p.speak} ${hindiNumber(all.length)} बिल बने, कुल ${hindiRupees(sum)}। सबसे ज़्यादा: ${things.map((i) => i.nameHi).join(', ')}।`),
          {
            card: {
              type: 'list',
              title: `Bills · ${p.text.replace(/ mein$/, '')}`,
              rows: all.slice(0, 12).map((e) => ({ label: findCustomer(l, e.customerId)?.name ?? 'Customer', sub: `${shortDate(e.date)} · ${itemsLine(e) || 'Saaman'}`, value: rupees(e.totalPaise), tone: udhaarPaise(e) > 0 ? ('red' as const) : undefined })),
            },
          },
        );
      }
      const bills = entriesOf(l, c!.id).filter((e) => e.type === 'bill' && !isReturn(e) && (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to));
      if (bills.length === 0) return result(say(`${who(c!)} ne ${p.text} kuch nahi liya.`, `${whoHi(c!)} ने ${p.speak} कुछ नहीं लिया।`));
      const total = bills.reduce((s, e) => s + e.totalPaise, 0);
      const spoken = bills
        .slice(0, 4)
        .map((e) => `${hindiDate(e.date)} को ${itemsHi(e.items) || 'सामान'}, ${hindiRupees(e.totalPaise)}`)
        .join('। ');
      return result(say(`${who(c!)} ne ${p.text} ${bills.length} baar saaman liya, kul ${rupees(total)}.`, `${whoHi(c!)} ने ${p.speak} ${hindiNumber(bills.length)} बार सामान लिया। ${spoken}। कुल ${hindiRupees(total)}।`), {
        card: { type: 'list', title: displayName(c!), rows: bills.map((e) => ({ label: shortDate(e.date), sub: itemsLine(e) || 'Saaman', value: rupees(e.totalPaise), tone: udhaarPaise(e) > 0 ? ('red' as const) : undefined })) },
        view: { screen: 'khata', customerId: c!.id },
      });
    }
    case 'last_payment': {
      const e = lastPayment(l, c!.id);
      if (!e) return result(say(`${who(c!)} ne abhi tak koi payment nahi kiya.`, `${whoHi(c!)} ने अभी तक कोई पेमेंट नहीं किया।`));
      return result(say(`${who(c!)} ne ${shortDate(e.date)} ko ${rupees(e.totalPaise)} diye the, ${modeText(e.mode)} se.`, `${whoHi(c!)} ने ${hindiDate(e.date)} को ${hindiRupees(e.totalPaise)} दिए थे, ${modeHi(e.mode)} से।`), {
        view: { screen: 'khata', customerId: c!.id },
      });
    }
    case 'last_bill': {
      const e = entriesOf(l, c!.id).find((x) => x.type === 'bill' && !isReturn(x));
      if (!e) return result(say(`${who(c!)} ne abhi tak kuch nahi liya.`, `${whoHi(c!)} ने अभी तक कुछ नहीं लिया।`), { view: { screen: 'khata', customerId: c!.id } });
      const udhaar = udhaarPaise(e);
      const paid =
        udhaar === 0
          ? say(`Poora ${modeText(e.mode)} se diya, udhaar nahi.`, `पूरा ${modeHi(e.mode)} से दिया, उधार नहीं।`)
          : e.paidPaise === 0
            ? say('Poora udhaar pe liya.', 'पूरा उधार पे लिया।')
            : say(`${rupees(e.paidPaise)} diye, ${rupees(udhaar)} udhaar.`, `${hindiRupees(e.paidPaise)} दिए, ${hindiRupees(udhaar)} उधार।`);
      const items = itemsLine(e);
      return result(
        say(`${who(c!)} ne ${shortDate(e.date)} ko ${rupees(e.totalPaise)} ka saaman liya${items ? `: ${items}` : ''}. ${paid.text}`, `${whoHi(c!)} ने ${hindiDate(e.date)} को ${hindiRupees(e.totalPaise)} का सामान लिया${e.items.length ? `: ${itemsHi(e.items)}` : ''}। ${paid.speak}`),
        {
          card: {
            type: 'list',
            title: `${displayName(c!)} · pichla bill`,
            rows: [
              { label: shortDate(e.date), sub: items || 'Saaman', value: rupees(e.totalPaise) },
              { label: 'Diya', value: rupees(e.paidPaise), tone: 'green' },
              { label: 'Udhaar', value: rupees(udhaar), tone: udhaar > 0 ? 'red' : undefined },
            ],
          },
          view: { screen: 'khata', customerId: c!.id },
        },
      );
    }
    case 'compare_periods': {
      const prev = previousPeriod(range, ctx.today);
      const now = summary(l, range);
      if (!prev) return result(say(`${p.text} ${rupees(now.salesPaise)} ki sale hui.`, `${p.speak} ${hindiRupees(now.salesPaise)} की सेल हुई।`));
      const before = summary(l, prev);
      const diff = now.salesPaise - before.salesPaise;
      const word = diff > 0 ? 'zyada' : diff < 0 ? 'kam' : 'barabar';
      const wordHi = diff > 0 ? 'ज़्यादा' : diff < 0 ? 'कम' : 'बराबर';
      const tail = diff === 0 ? 'Dono barabar.' : `${rupees(Math.abs(diff))} ${word}.`;
      const tailHi = diff === 0 ? 'दोनों बराबर।' : `${hindiRupees(Math.abs(diff))} ${wordHi}।`;
      return result(say(`${p.text} ${rupees(now.salesPaise)} ki sale, usse pehle ${rupees(before.salesPaise)}. ${tail}`, `${p.speak} ${hindiRupees(now.salesPaise)} की सेल, उससे पहले ${hindiRupees(before.salesPaise)}। ${tailHi}`), {
        card: {
          type: 'list',
          title: 'Hisaab ka mukabla',
          rows: [
            { label: rangeLabel(range, ctx.today), sub: `${now.sales} bill · udhaar ${rupees(now.udhaarPaise)}`, value: rupees(now.salesPaise) },
            { label: rangeLabel(prev, ctx.today), sub: `${before.sales} bill · udhaar ${rupees(before.udhaarPaise)}`, value: rupees(before.salesPaise) },
          ],
        },
      });
    }
    default:
      return unsupported();
  }
}

// Small talk. The app is not a chat bot, but a shopkeeper who says "theek hai, dhanyawaad" should get a polite answer,
// not "samajh nahi aaya". The shopkeeper is addressed by the shop's name: "Gupta Kirana" -> "Gupta ji".
const owner = (l: Ledger): { text: string; speak: string } => {
  const first = l.shop.name.trim().split(/\s+/)[0];
  const firstHi = l.shop.nameHi.trim().split(/\s+/)[0];
  return first ? { text: ` ${first} ji`, speak: ` ${firstHi || first} जी` } : { text: '', speak: '' };
};
const thanks = (l: Ledger): StepResult => result(say(`Ji, dhanyawaad${owner(l).text}.`, `जी, धन्यवाद${owner(l).speak}।`));
const greeting = (l: Ledger): StepResult => result(say(`Namaste${owner(l).text}. Boliye, kya likhna hai?`, `नमस्ते${owner(l).speak}। बोलिए, क्या लिखना है?`));

/** Three different failures, three different messages: the shopkeeper needs to know whether to speak up, rephrase, or stop asking. */
function unclear(ctx?: StepContext): StepResult {
  const words = (ctx?.heard ?? '').trim().split(/\s+/).filter(Boolean).length;
  // Something was heard but made no sense as a ledger sentence: asking them to hold the phone closer would be wrong advice.
  if (words >= 3) return result(say('Samajh nahi aaya. Thoda alag tarah se boliye.', 'समझ नहीं आया। थोड़ा अलग तरह से बोलिए।'));
  return result(say('Awaaz saaf nahi aayi. Phone paas laake phir boliye.', 'आवाज़ साफ़ नहीं आई। फ़ोन पास लाकर फिर बोलिए।'));
}

const unsupported = (): StepResult =>
  result(say('Yeh abhi mujhse nahi hoga. Sale, payment, kiska kitna baaki, ya kisi customer ka hisaab pooch sakte hain.', 'यह अभी मुझसे नहीं होगा। सेल, पेमेंट, किसका कितना बाकी, या किसी ग्राहक का हिसाब पूछ सकते हैं।'));

/** Carries on with a request once the customer (or an amount) is known. */
function run(l: Ledger, work: Work, ctx: StepContext): StepResult {
  switch (work.action.intent) {
    case 'sale':
      return doSale(l, work, ctx);
    case 'payment':
      return doPayment(l, work, ctx);
    case 'return':
      return doReturn(l, work, ctx);
    case 'new_customer': {
      const r = resolveCustomer(l, work, 'customer');
      if (isStep(r)) return r;
      const c = l.customers.find((x) => x.id === r.id)!;
      return result(say(`${who(c)} ka khata hai.`, `${whoHi(c)} का खाता है।`), { view: { screen: 'khata', customerId: c.id } });
    }
    case 'report':
      return doReport(l, work, ctx);
    case 'update_customer':
      return doPhone(l, work);
    case 'cancel_entry':
    case 'edit_entry':
    case 'move_entry':
      return doEntryChange(l, work, ctx);
    case 'send_statement':
      return doStatement(l, work, ctx);
    case 'send_bills':
      return doSendBills(l, work, ctx);
    case 'show_khata': {
      const r = resolveCustomer(l, work, 'customer');
      if (isStep(r)) return r;
      const c = l.customers.find((x) => x.id === r.id)!;
      const b = baakiLine(l, c);
      return result(say(`${who(c)} ka hisaab. ${b.text}`, `${whoHi(c)} का हिसाब। ${b.speak}`), { view: { screen: 'khata', customerId: c.id } });
    }
    case 'navigate': {
      const screen = work.action.screen ?? 'home';
      if (screen === 'bills') return doSendBills(l, work, ctx);
      return result(say('Khol diya.', 'खोल दिया।'), { view: { screen } });
    }
    case 'confirm':
    case 'deny':
    case 'correction':
    case 'answer':
      return result(say('Abhi koi entry pending nahi hai. Mic daba ke sale ya payment boliye.', 'अभी कोई एंट्री पेंडिंग नहीं है। माइक दबाकर सेल या पेमेंट बोलिए।'));
    case 'thanks':
      return thanks(l);
    case 'greeting':
      return greeting(l);
    case 'unsupported':
      return unsupported();
    default:
      return unclear(ctx);
  }
}

// ---------- a correction to the draft on screen ("nahi, 150 tha") ----------

function correctDraft(l: Ledger, draft: Draft, a: Action): Draft | null {
  if (draft.op === 'payment') {
    const v = a.correctionValue ?? a.amount;
    if (a.correctionField === 'mode' && a.mode) return { ...draft, mode: a.mode };
    if (v == null) return a.mode ? { ...draft, mode: a.mode } : null;
    return { ...draft, amountPaise: R(v), mode: a.mode ?? draft.mode };
  }
  if (draft.op === 'return') {
    const v = a.correctionValue ?? a.amount ?? a.billTotal;
    return v != null && v > 0 ? { ...draft, amountPaise: R(v) } : null;
  }
  if (draft.op === 'edit') {
    const e = l.entries.find((x) => x.id === draft.entryId);
    if (!e) return null;
    const merged = { type: e.type, totalPaise: draft.patch.totalPaise ?? e.totalPaise, paidPaise: draft.patch.paidPaise ?? e.paidPaise };
    const patch = patchFromCorrection(merged, a);
    return patch ? { ...draft, patch: { ...draft.patch, ...patch } } : null;
  }
  if (draft.op !== 'bill') return null;

  if (a.correctionField === 'item_qty' && a.correctionValue != null) {
    const target = tokens(a.correctionItem).join(' ');
    let index = draft.items.findIndex((it) => similarity(tokens(it.name).join(' '), target) >= 0.8);
    if (index < 0 && draft.items.length === 1) index = 0;
    if (index < 0) return null;
    const items = draft.items.map((it, i) => {
      if (i !== index) return it;
      const rate = matchRate(l.rates, it.name);
      const perUnit = rate ? rate.pricePaise : it.pricePaise != null && it.qty ? it.pricePaise / it.qty : null;
      return { ...it, qty: a.correctionValue, unit: it.unit ?? rate?.unit ?? null, pricePaise: perUnit != null ? Math.round(perUnit * a.correctionValue!) : it.pricePaise };
    });
    const fromRates = rateTotal(items);
    const totalPaise = draft.totalFromItems && fromRates != null ? fromRates : draft.totalPaise;
    const paidPaise = draft.paidPaise === draft.totalPaise ? totalPaise : Math.min(draft.paidPaise, totalPaise);
    return { ...draft, items, totalPaise, paidPaise, rateTotalPaise: fromRates };
  }
  // "Nahi, paise de diye unhone": the draft said udhaar, the customer actually paid. No number is needed.
  if (saysPaid(a)) return { ...draft, paidPaise: draft.totalPaise, mode: a.mode ?? draft.mode ?? 'cash' };
  if (saysUdhaar(a)) return { ...draft, paidPaise: 0, mode: null };
  if (a.correctionField === 'mode' && a.mode) {
    // "Nahi, cash diya tha" on a bill with nothing paid can only mean it was paid: a mode with no money makes no sense.
    return draft.paidPaise === 0 ? { ...draft, paidPaise: draft.totalPaise, mode: a.mode } : { ...draft, mode: a.mode };
  }
  const patch = patchFromCorrection({ type: 'bill', totalPaise: draft.totalPaise, paidPaise: draft.paidPaise }, a);
  if (!patch) return null;
  const totalPaise = patch.totalPaise ?? draft.totalPaise;
  const paidPaise = patch.paidPaise ?? draft.paidPaise;
  return { ...draft, totalPaise, paidPaise, mode: draft.mode ?? (paidPaise > 0 ? 'cash' : null), totalFromItems: patch.totalPaise != null ? false : draft.totalFromItems };
}

// ---------- the one entry point ----------

/** "Pehle waale" -> 0, "doosre waale" -> 1, "aakhri waale" -> the last. Number digits are not read as positions: "2 number block". */
function ordinal(text: string, count: number): number | null {
  if (/\b(pehl[aei]|pahl[aei]|first)\b|पहल[ेाी]/i.test(text)) return 0;
  if (/\b(d[uo]{1,2}sr[aei]|second)\b|दूसर[ेाी]/i.test(text)) return 1;
  if (/\b(t[ei]{1,2}sr[aei]|third)\b|तीसर[ेाी]/i.test(text)) return 2;
  if (/\b(aakh?ri|akhiri|last)\b|आख़?िरी/i.test(text)) return count - 1;
  return null;
}

// "Aur ek Surf bhi likh do", "और 100 और दिए": the sentence carries on from the one before, so it is the same customer.
// A plain new sentence ("2 kilo cheeni biki, cash me") has neither word and stays nobody's.
const CARRIES_ON = /^\s*(aur|or)\b|\bbhi\b|^\s*और(?![\u0900-\u097F])|(?<![\u0900-\u097F])भी(?![\u0900-\u097F])/i;

const freshWork = (action: Action, ctx: StepContext): Work => ({
  action,
  customerId: null,
  toCustomerId: null,
  newAlias: null,
  focusCustomerId: ctx.focusCustomerId ?? null,
  // Carrying on only counts when the turn just before was about one customer; an older one would be a guess.
  pointsBack: POINTS_BACK.test(ctx.heard ?? '') || (ctx.focusFresh !== false && CARRIES_ON.test(ctx.heard ?? '')),
});

/** Requests that start something new. If one arrives while a question is open, the old question is dropped. */
const STARTS_NEW = new Set<Action['intent']>(['sale', 'payment', 'return', 'new_customer', 'report', 'update_customer', 'cancel_entry', 'edit_entry', 'move_entry', 'send_statement', 'send_bills', 'show_khata', 'navigate']);

const DRAFT_INTENT: Partial<Record<Draft['op'], Action['intent']>> = { bill: 'sale', payment: 'payment', return: 'return' };

/**
 * With the conversation in front of it, the model sometimes replies to the app's question by repeating the request:
 * the app asks "Bill kitne ka hai?", the shopkeeper says "dedh sau", and the model writes a sale with total 150
 * instead of an answer. Taken as a new sale it has no customer and would be written as a counter sale (seen
 * 2026-11-30). The same kind of request as the one that is open, with no customer of its own, is the reply.
 */
function asReply(pending: Pending, action: Action): Action {
  if (!STARTS_NEW.has(action.intent)) return action;
  const named = !!(action.customerName || action.customerDescriptor);
  if (pending.kind === 'confirm') {
    if (named || DRAFT_INTENT[pending.draft.op] !== action.intent) return action;
    // The changed number, in the shape a correction carries it.
    const field = action.paidAmount != null ? 'paid_amount' : action.udhaarAmount != null ? 'udhaar_amount' : action.correctionField;
    const value = action.paidAmount ?? action.udhaarAmount ?? action.correctionValue;
    return { ...action, intent: 'correction', correctionField: field, correctionValue: value };
  }
  if (pending.work.action.intent !== action.intent) return action;
  if (named && pending.kind !== 'ask_customer') return action; // a customer of its own: a new request
  return { ...action, intent: 'answer' };
}

export function step(l: Ledger, pending: Pending | null, input: Action, ctx: StepContext): StepResult {
  const action = pending ? asReply(pending, input) : input;
  const aboutTheDraft = pending?.kind === 'confirm' && action.intent === 'edit_entry' && action.entryWhich !== 'date';
  if (!pending || (STARTS_NEW.has(action.intent) && !aboutTheDraft)) {
    const r = run(l, freshWork(action, ctx), ctx);
    // A bill or payment that never got its "haan" is gone once a new request starts. Say so, or the shopkeeper
    // will believe it was written.
    const lost = pending?.kind === 'confirm' && (pending.draft.op === 'bill' || pending.draft.op === 'payment' || pending.draft.op === 'return');
    return lost ? { ...r, reply: say(`Pichla wala save nahi hua. ${r.reply.text}`, `पिछला वाला सेव नहीं हुआ। ${r.reply.speak}`) } : r;
  }

  switch (pending.kind) {
    case 'confirm': {
      if (action.intent === 'confirm') return commit(l, pending.draft, ctx);
      if (action.intent === 'deny') {
        const changing = pending.draft.op === 'edit' || pending.draft.op === 'delete';
        return result(changing ? say('Theek hai, kuch nahi badla.', 'ठीक है, कुछ नहीं बदला।') : say('Theek hai, hata diya.', 'ठीक है, हटा दिया।'));
      }
      // "Nahi, 150 tha" while a draft is open is about that draft, even if the model called it an edit.
      if (action.intent === 'correction' || action.intent === 'answer' || (action.intent === 'edit_entry' && action.entryWhich !== 'date')) {
        const next = correctDraft(l, pending.draft, action);
        if (next) return confirmStep(l, next);
        // "Nahi nahi, dairy waale Sharma ji": the draft is under the wrong customer.
        if ('customerId' in pending.draft && (action.customerName || action.customerDescriptor)) {
          const m = matchCustomer(l.customers, action.customerName, action.customerDescriptor);
          if (m.kind === 'one' && m.customer.id !== pending.draft.customerId) {
            return confirmStep(l, pending.draft.op === 'bill' ? { ...pending.draft, customerId: m.customer.id, newAlias: null } : { ...pending.draft, customerId: m.customer.id });
          }
        }
      }
      // Only yes-words save. Anything else leaves the draft waiting on screen.
      return result(say('Haan ya nahi?', 'हाँ या नहीं?'), { pending, card: { type: 'draft', draft: pending.draft } });
    }
    case 'choose_customer': {
      if (action.intent === 'deny') return result(say('Theek hai, chhod diya.', 'ठीक है, छोड़ दिया।'));
      const options = l.customers.filter((c) => pending.optionIds.includes(c.id));
      const m = matchCustomer(options, action.customerName, action.customerDescriptor);
      if (m.kind === 'one') return choose(l, pending, m.customer.id, ctx);
      // "Pehle waale", "doosre waale": by position in the list on screen.
      const at = ordinal(`${ctx.heard ?? ''} ${action.customerName ?? ''} ${action.customerDescriptor ?? ''}`, options.length);
      const picked = at != null ? options[at] : undefined;
      if (picked) return choose(l, pending, picked.id, ctx);
      return result(say('Kaunse? Naam chuniye ya phir boliye.', 'कौन से? नाम चुनिए या फिर बोलिए।'), {
        pending,
        card: { type: 'choices', options: options.map((o) => ({ id: o.id, label: o.name, sub: o.aliases[0] ?? '' })), allowNew: pending.newInfo != null },
      });
    }
    case 'new_customer': {
      if (action.intent === 'confirm') return addNewCustomer(l, pending.info, pending.work, ctx);
      if (action.intent === 'deny') return result(say('Theek hai, nahi joda.', 'ठीक है, नहीं जोड़ा।'));
      // A phone number said instead of "haan" is kept, read back, and still needs the yes.
      const digits = (action.phone ?? '').replace(/\D/g, '');
      if (digits.length === 10) {
        const info = { ...pending.info, phone: digits };
        return result(say(`${info.name}, number ${digits}. Jod doon?`, `${info.nameHi}, नंबर ${hindiDigits(digits)}। जोड़ दूँ?`), { pending: { ...pending, info } });
      }
      return result(say('Jod doon? Haan ya nahi?', 'जोड़ दूँ? हाँ या नहीं?'), { pending });
    }
    case 'ask_amount': {
      const v = action.amount ?? action.billTotal ?? action.correctionValue ?? action.paidAmount;
      if (action.intent === 'deny') return result(say('Theek hai, chhod diya.', 'ठीक है, छोड़ दिया।'));
      if (v == null) return result(say('Kitne rupaye? Sirf amount boliye.', 'कितने रुपये? सिर्फ़ अमाउंट बोलिए।'), { pending });
      const a = pending.work.action;
      const filled: Action = a.intent === 'sale' ? { ...a, billTotal: v } : { ...a, amount: v };
      return run(l, { ...pending.work, action: filled }, ctx);
    }
    case 'ask_customer': {
      if (action.intent === 'deny') return result(say('Theek hai, chhod diya.', 'ठीक है, छोड़ दिया।'));
      if (!action.customerName && !action.customerDescriptor) return result(say('Kiske khate mein? Naam boliye.', 'किसके खाते में? नाम बोलिए।'), { pending });
      const a: Action = { ...pending.work.action, customerName: action.customerName, customerNameHi: action.customerNameHi, customerDescriptor: action.customerDescriptor, customerDescriptorHi: action.customerDescriptorHi };
      return run(l, { ...pending.work, action: a }, ctx);
    }
    case 'ask_phone': {
      if (action.intent === 'deny') return result(say('Theek hai, baad mein.', 'ठीक है, बाद में।'));
      if (action.intent === 'thanks') return thanks(l); // the phone question is optional: "dhanyawaad" simply ends it
      return run(l, { ...pending.work, action: { ...pending.work.action, phone: action.phone } }, ctx);
    }
  }
}

function addNewCustomer(l: Ledger, info: NewCustomerInfo, work: Work, ctx: StepContext): StepResult {
  const customer = newCustomer(info, ctx.now);
  const ops: LedgerOp[] = [{ op: 'add_customer', customer }];
  const after = applyOps(l, ops);
  const next: Work = { ...work, customerId: work.customerId ?? customer.id };
  if (work.customerId && !work.toCustomerId) next.toCustomerId = customer.id;
  if (work.action.intent === 'new_customer') {
    const added = { ops, card: { type: 'saved' as const, entryId: null, customerId: customer.id }, view: { screen: 'khata' as const, customerId: customer.id } };
    if (customer.phone) return result(say(`${customer.name} jud gaye.`, `${customer.nameHi} जुड़ गए।`), added);
    return result(say(`${customer.name} jud gaye. ${PHONE_ASK.text}`, `${customer.nameHi} जुड़ गए। ${PHONE_ASK.speak}`), { ...added, pending: { kind: 'ask_phone', work: phoneWork(customer.id) } });
  }
  const r = run(after, next, ctx);
  return { ...r, ops: [...ops, ...r.ops] };
}

/** A tap on a customer chip, or a spoken answer that picked one. */
export function choose(l: Ledger, pending: Pending, customerId: string, ctx: StepContext): StepResult {
  if (pending.kind !== 'choose_customer') return unclear();
  const work: Work = pending.role === 'customer' ? { ...pending.work, customerId } : { ...pending.work, toCustomerId: customerId };
  return run(l, work, ctx);
}

/** The "Naya customer" chip. */
export function chooseNew(l: Ledger, pending: Pending, ctx: StepContext): StepResult {
  if (pending.kind !== 'choose_customer' || !pending.newInfo) return unclear();
  return addNewCustomer(l, pending.newInfo, pending.work, ctx);
}

export const confirmAction = (): Action => emptyAction('confirm');
export const denyAction = (): Action => emptyAction('deny');

/** What the server's model is told about the open question, so "haan" or "block 2 waale" make sense. */
export function pendingSummary(l: Ledger, pending: Pending | null): PendingSummary | null {
  if (!pending) return null;
  switch (pending.kind) {
    case 'confirm':
      return { kind: 'confirm', summary: `Waiting for yes/no on: ${readBack(l, pending.draft).text}` };
    case 'choose_customer': {
      const options = l.customers.filter((c) => pending.optionIds.includes(c.id)).map(displayName);
      return { kind: 'choose_customer', summary: 'Asked which customer was meant.', options };
    }
    case 'new_customer':
      return { kind: 'new_customer', summary: `Asked whether to add a new customer: ${pending.info.name}` };
    case 'ask_amount':
      return { kind: 'ask_amount', summary: pending.work.action.intent === 'sale' ? 'Asked for the bill total in rupees.' : pending.work.action.intent === 'return' ? 'Asked how many rupees to take off for the returned goods.' : 'Asked how many rupees were paid.' };
    case 'ask_customer':
      return { kind: 'ask_customer', summary: 'Asked whose khata this is for.' };
    case 'ask_phone':
      return { kind: 'ask_phone', summary: 'Asked for the customer\'s 10-digit phone number. It is optional: "baad mein", "nahi hai", "abhi nahi" = deny.' };
  }
}
