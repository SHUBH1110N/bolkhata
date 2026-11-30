// Munshi ji: the voice BolKhata speaks in. The old, trusted munshi of the shop: warm, respectful, quick.
//
// Where this sits, and why it is code and not a prompt: the model never writes what the app says. It only fills in a
// form (shared/action.ts); the engine (engine.ts) works out the facts and a plain sentence with the exact numbers.
// This file takes that plain sentence and says it the way Munshi ji would: a small word at the start ("Ji", "Achha"),
// "Gupta ji" every second or third line, "Likh doon?" before saving, "Aur kuch karna hai?" when a job is done.
// So the character costs no extra model call (no delay) and can never change a number or a name.
//
// The engine and its tests are untouched: this runs after it, in the browser session only.

import type { Action } from '../../shared/action.ts';
import { balancePaise } from '../ledger/ledger.ts';
import type { Ledger } from '../ledger/types.ts';
import type { Pending, Reply, StepResult } from './engine.ts';

/** What Munshi ji remembers between lines, so he does not start two lines the same way or say "Gupta ji" every time. */
export interface MunshiMemory {
  lines: number;
  lastOpener: string;
  sinceName: number; // lines spoken since he last said the shopkeeper's name
}

/** The first line he speaks names the shopkeeper. */
export const freshMunshi = (): MunshiMemory => ({ lines: 0, lastOpener: '', sinceName: 2 });

export interface MunshiTurn {
  result: StepResult;
  action: Action | null; // null for a tap on a customer choice
  before: Pending | null; // what the app was waiting for when this turn started
  ledgerBefore: Ledger;
  ledgerAfter: Ledger;
  today: string;
}

type Pair = readonly [text: string, speak: string];

// The small words people start with. Each list is walked in order, skipping the one used on the line before.
const BEFORE_SAVING: Pair[] = [['Ji', 'जी'], ['Achha', 'अच्छा'], ['Haan', 'हाँ'], ['Theek hai', 'ठीक है']];
const ANSWERING: Pair[] = [['Haan', 'हाँ'], ['Ji', 'जी'], ['Achha', 'अच्छा']];
const JOB_DONE: Pair[] = [['Ji', 'जी'], ['Theek hai', 'ठीक है'], ['Haan ji', 'हाँ जी']];

const ANYTHING_ELSE: Pair = ['Aur kuch karna hai?', 'और कुछ करना है?'];
// Past this length an answer is already long; the extra question would make it drag.
const LONG_ANSWER = 120;

/** "Gupta Kirana" -> "Gupta ji". */
function owner(l: Ledger): Pair {
  const first = l.shop.name.trim().split(/\s+/)[0] ?? '';
  const firstHi = l.shop.nameHi.trim().split(/\s+/)[0] ?? first;
  return first ? [`${first} ji`, `${firstHi} जी`] : ['', ''];
}

/** After "Haan, " a sentence should not shout its first word: "Haan, aaj ₹565 ki sale hui." Names keep their capital. */
const COMMON_FIRST_WORDS = /^(Aaj|Abhi|Sabse|Kisi|Sab|Likh|Badal|Hata|Wapsi|Khol)\b/;
const soften = (text: string): string => (COMMON_FIRST_WORDS.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

const swapEnd = (reply: Reply, from: Pair, to: Pair): Reply => ({
  text: reply.text.endsWith(from[0]) ? reply.text.slice(0, -from[0].length) + to[0] : reply.text,
  speak: reply.speak.endsWith(from[1]) ? reply.speak.slice(0, -from[1].length) + to[1] : reply.speak,
});
const add = (reply: Reply, more: Pair): Reply => ({ text: `${reply.text} ${more[0]}`, speak: `${reply.speak} ${more[1]}` });
const SAHI_HAI: Pair = ['Sahi hai?', 'सही है?'];

export function inMunshiVoice(turn: MunshiTurn, memory: MunshiMemory): { reply: Reply; memory: MunshiMemory } {
  const { result, action, before } = turn;
  const plain = result.reply;
  const name = owner(turn.ledgerAfter);
  const intent = action?.intent ?? null;
  const pending = result.pending;
  let next: MunshiMemory = { ...memory, lines: memory.lines + 1 };

  /** A line that names the shopkeeper itself: the count starts again. */
  const named = (reply: Reply): { reply: Reply; memory: MunshiMemory } => ({ reply, memory: { ...next, sinceName: 0, lastOpener: '' } });
  /** A line left as the engine wrote it. */
  const asIs = (reply: Reply = plain): { reply: Reply; memory: MunshiMemory } => ({ reply, memory: { ...next, sinceName: next.sinceName + 1, lastOpener: '' } });

  /** "Ji, ..." / "Achha Gupta ji, ...": a small word first, never the same one twice running, the name every third line. */
  const open = (reply: Reply, openers: Pair[], fixed?: Pair): { reply: Reply; memory: MunshiMemory } => {
    const start = memory.lines % openers.length;
    const order = [...openers.slice(start), ...openers.slice(0, start)];
    const word = fixed ?? order.find((o) => o[0] !== memory.lastOpener) ?? order[0]!;
    const withName = memory.sinceName >= 2 && name[0] !== '';
    const lead: Pair = withName ? [`${word[0]} ${name[0]}`, `${word[1]} ${name[1]}`] : word;
    next = { ...next, lastOpener: word[0], sinceName: withName ? 0 : memory.sinceName + 1 };
    return { reply: { text: `${lead[0]}, ${soften(reply.text)}`, speak: `${lead[1]}, ${reply.speak}` }, memory: next };
  };

  // --- Lines that are wholly his own ---
  if (intent === 'thanks' && !pending) return named(plain); // the engine already says "Ji, dhanyawaad Gupta ji." and asks nothing more
  if (intent === 'greeting' && !pending) {
    return named({ text: `Ram Ram ${name[0]}! Boliye, aaj kya likhna hai?`, speak: `राम राम ${name[1]}! बोलिए, आज क्या लिखना है?` });
  }
  if (plain.text.startsWith('Awaaz saaf nahi aayi')) {
    return named({ text: `Maaf kijiye ${name[0]}, awaaz saaf nahi aayi. Thoda phir se boliye?`, speak: `माफ़ कीजिए ${name[1]}, आवाज़ साफ़ नहीं आई। थोड़ा फिर से बोलिए?` });
  }
  if (plain.text.startsWith('Samajh nahi aaya')) {
    return named({ text: `Maaf kijiye ${name[0]}, samajh nahi aaya. Thoda alag tarah se boliye?`, speak: `माफ़ कीजिए ${name[1]}, समझ नहीं आया। थोड़ा अलग तरह से बोलिए?` });
  }
  if (intent === 'unsupported' && !pending) {
    return named({
      text: `${name[0]}, yeh hisaab hum nahi rakhte. Hum bas bikri, udhaar aur payment ka hisaab rakhte hain.`,
      speak: `${name[1]}, यह हिसाब हम नहीं रखते। हम बस बिक्री, उधार और पेमेंट का हिसाब रखते हैं।`,
    });
  }

  // --- Reading an entry back before saving: he asks once ---
  if (pending?.kind === 'confirm' && plain.text !== 'Haan ya nahi?') {
    const op = pending.draft.op;
    const corrected = before?.kind === 'confirm'; // "nahi, 450 tha": the draft was just changed
    if (op === 'bill' || op === 'payment') {
      const ask: Pair = corrected ? ['Ab sahi hai?', 'अब सही है?'] : op === 'bill' ? ['Likh doon?', 'लिख दूँ?'] : ['Jama kar doon?', 'जमा कर दूँ?'];
      return open(swapEnd(plain, SAHI_HAI, ask), BEFORE_SAVING, corrected ? ['Achha achha', 'अच्छा अच्छा'] : undefined);
    }
    if (op === 'delete') return asIs(add(plain, ['Pakka?', 'पक्का?']));
    return asIs();
  }

  // --- A job is done: something was written ---
  const wrote = result.ops.length > 0 && result.card?.type === 'saved';
  if (wrote) {
    let done = plain;
    let lead: Pair | undefined;
    const draft = before?.kind === 'confirm' ? before.draft : null;
    if (draft?.op === 'bill') {
      // The first sale of the day is the bohni, and a shopkeeper likes to hear it.
      const earlierToday = turn.ledgerBefore.entries.some((e) => e.status === 'active' && e.type === 'bill' && e.totalPaise > 0 && e.date === turn.today);
      if (!earlierToday && name[0]) {
        const made = named({ text: `Bohni ho gayi ${name[0]}! ${plain.text}`, speak: `बोहनी हो गई ${name[1]}! ${plain.speak}` });
        return pending ? made : { reply: add(made.reply, ANYTHING_ELSE), memory: made.memory };
      }
    }
    if (draft?.op === 'payment' && balancePaise(turn.ledgerAfter, draft.customerId) === 0) {
      const c = turn.ledgerAfter.customers.find((x) => x.id === draft.customerId);
      if (c) {
        done = { text: `${c.name} ka khata saaf ho gaya.`, speak: `${c.nameHi} का खाता साफ़ हो गया।` };
        lead = ['Waah', 'वाह'];
      }
    }
    const said = open(done, JOB_DONE, lead);
    // A question already hangs on the end (the phone number): do not ask a second one.
    return pending ? said : { reply: add(said.reply, ANYTHING_ELSE), memory: said.memory };
  }

  // --- Answering a question, opening a khata, getting a reminder ready ---
  if (!pending && (intent === 'report' || intent === 'show_khata' || intent === 'send_statement' || intent === 'navigate')) {
    const said = open(plain, ANSWERING, intent === 'send_statement' ? ['Theek hai', 'ठीक है'] : undefined);
    return plain.text.length <= LONG_ANSWER && intent !== 'send_statement' ? { reply: add(said.reply, ANYTHING_ELSE), memory: said.memory } : said;
  }

  // Everything else is already a short question or a short "theek hai": which customer, how much, what number.
  return asIs();
}
