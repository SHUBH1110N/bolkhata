// The ledger's data. Money is whole paise everywhere, so 0.25 kg at ₹45 never loses a paisa.
// A customer's balance is never stored: it is always worked out from the entries (see ledger.ts).

export interface Customer {
  id: string;
  name: string; // "Sharma ji"
  nameHi: string; // "शर्मा जी", for the spoken read-back
  aliases: string[]; // how the shopkeeper describes them: "2 number block waale", "Pinky ke papa"
  aliasesHi: string[]; // same order as aliases
  phone: string | null; // 10 digits
  createdAt: number;
}

export interface BillItem {
  name: string; // "Cheeni"
  nameHi: string; // "चीनी"
  qty: number | null;
  unit: string | null; // "kg", "packet"
  pricePaise: number | null; // this line's price, when it was said or the rate list has it
}

export type PayMode = 'cash' | 'upi';

export interface EntrySnapshot {
  at: number; // when this old version was replaced
  customerId: string;
  date: string;
  items: BillItem[];
  totalPaise: number;
  paidPaise: number;
  mode: PayMode | null;
}

export interface Entry {
  id: string;
  customerId: string;
  date: string; // yyyy-mm-dd in IST
  createdAt: number; // orders entries made on the same day; "last entry" = highest createdAt
  type: 'bill' | 'payment';
  items: BillItem[]; // bills only
  totalPaise: number; // bill: the bill total. payment: the money received.
  paidPaise: number; // bill: paid at the counter. payment: same as totalPaise.
  mode: PayMode | null; // how the paid part came in
  transcript: string | null; // what the shopkeeper said, kept as proof
  hasClip: boolean; // the original recording is in the clips table under this entry's id
  status: 'active' | 'deleted'; // deletes are soft, so a wrong delete can be brought back
  history: EntrySnapshot[]; // older versions of an edited entry, oldest first
}

export interface RateItem {
  name: string; // "Cheeni"
  nameHi: string;
  otherNames: string[]; // "sugar", "shakkar"
  unit: string; // the unit the price is for
  pricePaise: number;
}

export interface Shop {
  name: string;
  nameHi: string;
  /** The shop's UPI id, printed at the foot of every hisaab sent on WhatsApp so the customer can pay from the message. */
  upi?: string | null;
}

export interface Ledger {
  shop: Shop;
  customers: Customer[];
  entries: Entry[];
  rates: RateItem[];
}

/** Everything that can change the ledger. The voice engine returns these; the store applies and saves them. */
export type LedgerOp =
  | { op: 'add_customer'; customer: Customer }
  | { op: 'add_alias'; customerId: string; alias: string; aliasHi: string }
  | { op: 'set_phone'; customerId: string; phone: string }
  | { op: 'add_entry'; entry: Entry }
  | { op: 'replace_entry'; entry: Entry } // an edit: the caller has already pushed the old version into history
  | { op: 'set_status'; entryId: string; status: Entry['status'] };

/**
 * A sale with no customer named ("300 ki bikri, cash") is filed under this id. It counts in the day's sales but it is
 * nobody's khata: it is not in `customers`, so it never shows in the customer list, balances or name matching.
 */
export const WALKIN_ID = 'walk-in';
export const WALKIN: Customer = { id: WALKIN_ID, name: 'Cash bikri', nameHi: 'नकद बिक्री', aliases: [], aliasesHi: [], phone: null, createdAt: 0 };

/** Goods brought back are stored as a bill with a negative total, so balances and sales totals go down with no special maths. */
export const isReturn = (e: Pick<Entry, 'type' | 'totalPaise'>): boolean => e.type === 'bill' && e.totalPaise < 0;

export const udhaarPaise = (e: Entry): number => (e.type === 'bill' ? e.totalPaise - e.paidPaise : 0);
