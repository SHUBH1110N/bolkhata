// The contract between the browser app and the server.
//
// The model only fills in an Action: what the shopkeeper wants, with the details as spoken. It never matches
// customers, never adds up money and never writes to the ledger. The browser (src/voice/engine.ts) does all of that.

export const INTENTS = [
  'sale', // a bill: items and/or a total, with how much was paid now and how much is udhaar
  'payment', // money coming back against old udhaar
  'return', // goods brought back: the customer's udhaar (and the day's sales) go down
  'new_customer', // only adding a customer, no bill
  'report', // a question; see REPORTS
  'update_customer', // save or change a customer's phone number
  'cancel_entry', // delete a bill or payment (the last one, or one on a date)
  'edit_entry', // fix a saved bill or payment (the last one, or one on a date)
  'move_entry', // a saved bill belongs to another customer
  'send_statement', // send one customer their udhaar bill / reminder on WhatsApp
  'send_bills', // month-end bills to everyone with dues
  'show_khata', // open one customer's khata
  'navigate', // open a screen
  'confirm', // yes to the pending question
  'deny', // no to the pending question, with no correction
  'correction', // "nahi, 450 tha": changes one field of the draft being confirmed
  'answer', // the reply to a question the app asked (which customer, phone number, an amount)
  'thanks', // "theek hai, dhanyawaad", "bas itna hi": the shopkeeper is done; the app answers politely
  'greeting', // "namaste", "hello"
  'unsupported', // heard clearly, but it is something the app cannot do or a question no report answers
  'unclear', // noise, or nothing the app can act on
] as const;
export type Intent = (typeof INTENTS)[number];

export const REPORTS = [
  'customer_balance', // "Sharma ji ka kitna baaki hai?"
  'all_balances', // "Kiska kitna baaki hai?"
  'top_debtor', // "Sabse zyada udhaar kiska baaki hai?"
  'total_sales', // "Pichle mahine kitne ki sale hui?"
  'top_item', // "Sabse zyada kaunsa item bika?"
  'udhaar_given', // "November mein kitne ka samaan udhaar pe gaya?"
  'cash_vs_udhaar', // "Aaj kitna cash aaya aur kitna udhaar gaya?"
  'customer_bills', // "Sharma ji ne is mahine kya kya liya?"
  'compare_periods', // "Is hafte ka hisaab, pichle hafte se zyada ya kam?"
  'count_above', // "Kitne logon ka 1,000 se upar udhaar hai?"
  'last_payment', // "Gupta ji ne last payment kab kiya?"
  'last_bill', // "Sathvik ne last time kya liya tha? Udhaar pe liya tha?"
  'payments_received', // "Is hafte kitna udhaar wapas aaya?"
  'customer_phone', // "Gupta ji ka phone number kya hai?"
  'no_payment', // "Kisne pichle 4 mahine mein ek bhi baar paise nahi diye?"
] as const;
export type Report = (typeof REPORTS)[number];

export const CORRECTION_FIELDS = ['bill_total', 'paid_amount', 'udhaar_amount', 'payment_amount', 'item_qty', 'customer', 'mode'] as const;
export type CorrectionField = (typeof CORRECTION_FIELDS)[number];

export const SCREENS = ['home', 'customers', 'bahi', 'bills'] as const;
export type Screen = (typeof SCREENS)[number];

export interface ActionItem {
  name: string; // Roman script, the word the shopkeeper used: "cheeni", "Surf"
  nameHi: string; // the same in Devanagari, English brand names left in Latin: "चीनी", "Surf"
  qty: number | null; // 2, 0.25 for "paav", null if not said
  unit: string | null; // "kg", "packet", "litre", "piece", or null
  price: number | null; // rupees for this whole line, only if the shopkeeper said it
}

export interface Action {
  intent: Intent;

  // Who. The model splits what was said into the name and the describing words, and never matches it to the list.
  customerName: string | null; // "Sharma ji", "Sathvik"
  customerNameHi: string | null; // "शर्मा जी"
  customerDescriptor: string | null; // "2 number block waale", "F202", "Pinky ke papa"
  customerDescriptorHi: string | null; // "दो नंबर ब्लॉक वाले"
  toCustomerName: string | null; // move_entry: the customer the bill really belongs to
  toCustomerDescriptor: string | null;
  phone: string | null; // digits only, 10 digits when complete

  // Money. Rupees, whole numbers. null = not said. The model never works one out from another.
  items: ActionItem[];
  billTotal: number | null; // "total bill 500 ka hai"
  paidAmount: number | null; // "200 diye", "200 abhi de rahe hain"
  udhaarAmount: number | null; // "200 udhaar mein likho", "300 kal denge"
  payKind: 'full_paid' | 'full_udhaar' | 'part' | null; // "poora pay kar diya" / "poora udhaar" / a split
  mode: 'cash' | 'upi' | null; // PhonePe, GPay, Paytm, online = upi
  amount: number | null; // payment: rupees received. return: rupees to take off. count_above: the limit. answer: an amount that was asked for.
  settleAll: boolean; // payment: "poora hisaab saaf kar diya"

  // Questions.
  report: Report | null;
  order: 'most' | 'least' | null; // top_debtor, top_item: "sabse zyada" = most, "sabse kam" = least
  limit: number | null; // top_debtor: "top 5" = 5. null = just the first one
  periodFrom: string | null; // yyyy-mm-dd, inclusive, worked out from "today" in the context
  periodTo: string | null; // yyyy-mm-dd, inclusive

  // Which saved entry (cancel_entry, edit_entry, move_entry).
  entryWhich: 'last' | 'date' | null; // "abhi wali / pichli entry" = last; "28 tareekh wala", "kal wala" = date
  entryDate: string | null; // yyyy-mm-dd

  // What to change (correction while confirming, or edit_entry).
  correctionField: CorrectionField | null;
  correctionItem: string | null; // item_qty: which item, Roman script
  correctionValue: number | null; // the new number (rupees or quantity)

  screen: Screen | null; // navigate
}

/** An Action with nothing in it. Rules and tests start from this. */
export function emptyAction(intent: Intent = 'unclear'): Action {
  return {
    intent,
    customerName: null,
    customerNameHi: null,
    customerDescriptor: null,
    customerDescriptorHi: null,
    toCustomerName: null,
    toCustomerDescriptor: null,
    phone: null,
    items: [],
    billTotal: null,
    paidAmount: null,
    udhaarAmount: null,
    payKind: null,
    mode: null,
    amount: null,
    settleAll: false,
    report: null,
    order: null,
    limit: null,
    periodFrom: null,
    periodTo: null,
    entryWhich: null,
    entryDate: null,
    correctionField: null,
    correctionItem: null,
    correctionValue: null,
    screen: null,
  };
}

/** What the app is waiting for. Sent with every request so "haan", "block 2 waale" or a phone number make sense. */
export interface PendingSummary {
  kind: 'confirm' | 'choose_customer' | 'new_customer' | 'ask_phone' | 'ask_amount' | 'ask_customer';
  /** One plain line for the model, e.g. "Draft bill: Sharma ji (2 number block waale), total 180, paid 0, udhaar 180". */
  summary: string;
  /** choose_customer: the choices on screen, e.g. ["Sharma ji (2 number block waale)", "Sharma ji (dairy waale)"]. */
  options?: string[];
}

export interface PastTurn {
  said: string;
  reply: string;
}

export interface UnderstandContext {
  today: string; // yyyy-mm-dd in IST
  weekday: string; // "Sunday"
  shopName: string;
  customers: { name: string; aliases: string[] }[];
  items: string[]; // rate-list names plus items seen on past bills
  pending: PendingSummary | null;
  /**
   * The last few turns of this visit, oldest first: what the shopkeeper said and what the app answered. This is the
   * model's conversation history, so "inme se", "aur October mein?" or "unka?" can be understood. Amounts and phone
   * numbers in the replies are hidden before they leave the browser ("₹…"): the model never needs them.
   */
  history: PastTurn[];
}

export interface UnderstandRequest {
  /** Base64 of a 16 kHz mono WAV. Either this or `text`. */
  audio?: string;
  /** A typed sentence (demo chips, the text box, tests). Skips speech-to-text. */
  text?: string;
  context: UnderstandContext;
}

export interface UnderstandResponse {
  transcript: string;
  action: Action;
  /** Where the action came from: the model, the yes/no shortcut, or the no-key rule parser. */
  source: 'llm' | 'fast' | 'rules';
  timings: { sttMs: number | null; parseMs: number | null };
}

export interface SpeakRequest {
  /** Devanagari Hindi, English words in Latin, amounts already written as Hindi words. */
  text: string;
}

export interface SpeakResponse {
  /** Base64 audio, or null when no text-to-speech key is set (the browser then uses its own Hindi voice). */
  audio: string | null;
  mime: string | null;
}

export interface HealthResponse {
  ok: true;
  stt: boolean;
  llm: boolean;
  tts: boolean;
}
