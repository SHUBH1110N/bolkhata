// npm run convo:eval
// Plays whole conversations (tests/fixtures/conversations.ts) through the real model and the real engine, the same way
// the browser does it, and checks every reply. No sound, no browser, no speech-to-text: the sentences are already text.
//
// It mirrors src/voice/session.ts (which cannot run outside a browser): the context sent to the model, the yes/no
// shortcut, the customer in focus, the "previous request" note, and the open question carried between turns.
// Keep the two in step.
//
// Costs about 10 cents for the full set. `npm run convo:eval -- 2 9` runs only conversations 2 and 9.
// `npm run convo:eval -- -v` prints every turn, not only the failing conversations.

import { parseWithLlm } from '../server/llm.ts';
import { fastYesNo, parseWithRules } from '../server/rules.ts';
import type { Action, PastTurn, UnderstandContext } from '../shared/action.ts';
import { weekdayName } from '../src/ledger/dates.ts';
import { applyOps, balancePaise } from '../src/ledger/ledger.ts';
import { seedLedger } from '../src/ledger/seed.ts';
import type { Ledger } from '../src/ledger/types.ts';
import { type Pending, type StepResult, carriesPeriod, pendingSummary, step } from '../src/voice/engine.ts';
import { CONVERSATIONS, type Conversation } from '../tests/fixtures/conversations.ts';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.log('convo:eval skipped: OPENAI_API_KEY is not set. Put it in .env (see .env.example) and run again.');
  process.exit(0);
}

// A fixed day, so "30 Nov" in the expected replies stays true whenever this is run.
const TODAY = '2026-11-30';
const NOW = Date.parse('2026-11-30T12:00:00+05:30');

/** One browser session: the ledger and the short memory between turns. */
class Session {
  ledger: Ledger = seedLedger(TODAY, NOW);
  pending: Pending | null = null;
  private focus: string | null = null;
  private focusFresh = false;
  private history: PastTurn[] = [];
  private lastPeriod: { from: string | null; to: string | null } | null = null;
  private draftTranscript: string | null = null;
  private tick = 0;

  private context(): UnderstandContext {
    const items = new Set<string>();
    for (const r of this.ledger.rates) items.add(r.name);
    for (const e of this.ledger.entries) for (const it of e.items) items.add(it.name);
    return {
      today: TODAY,
      weekday: weekdayName(TODAY),
      shopName: this.ledger.shop.name,
      customers: this.ledger.customers.map((c) => ({ name: c.name, aliases: c.aliases })),
      items: [...items],
      pending: pendingSummary(this.ledger, this.pending),
      history: this.history,
    };
  }

  private static focusOf(r: StepResult): string | null | undefined {
    if (r.about) return r.about;
    if (r.view?.screen === 'khata') return r.view.customerId;
    const c = r.card;
    if (c?.type === 'saved' || c?.type === 'statement') return c.customerId;
    if (c?.type === 'draft' && 'customerId' in c.draft) return c.draft.customerId;
    if (r.pending && 'work' in r.pending && r.pending.work.customerId) return r.pending.work.customerId;
    return undefined;
  }

  async say(text: string): Promise<{ action: Action; source: string; result: StepResult }> {
    const context = this.context();
    // server/index.ts: the yes/no shortcut, else the model, else the rule parser.
    let source = 'fast';
    let action = fastYesNo(text, context.pending);
    if (!action) {
      const llm = await parseWithLlm(text, context);
      source = llm.ok ? 'llm' : 'rules';
      action = llm.ok ? llm.action : parseWithRules(text, context.pending);
    }
    // src/voice/session.ts act() and show().
    if (action.intent === 'sale' || action.intent === 'payment') this.draftTranscript = text;
    const result = step(this.ledger, this.pending, action, { today: TODAY, now: NOW + ++this.tick, transcript: this.draftTranscript ?? text, heard: text, focusCustomerId: this.focus, lastPeriod: this.lastPeriod, focusFresh: this.focusFresh });
    if (action.intent === 'report' && (action.periodFrom || action.periodTo) && !carriesPeriod(text)) this.lastPeriod = { from: action.periodFrom, to: action.periodTo };
    this.history = [...this.history, { said: text, reply: result.reply.text.replace(/−?₹\s?[\d,]+(\.\d+)?/g, '₹…').replace(/\d{6,}/g, '…') }].slice(-6);
    this.ledger = applyOps(this.ledger, result.ops);
    const about = Session.focusOf(result);
    if (about !== undefined) this.focus = about;
    this.focusFresh = about != null;
    if (!result.pending) this.draftTranscript = null;
    this.pending = result.pending;
    return { action, source, result };
  }
}

const brief = (a: Action): string =>
  JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k, v]) => k !== 'intent' && !k.endsWith('Hi') && v !== null && v !== false && !(Array.isArray(v) && v.length === 0)))).replace(/"nameHi":"[^"]*",?/g, '');

interface Outcome {
  index: number;
  conversation: Conversation;
  lines: string[];
  problems: string[];
}

async function play(conversation: Conversation, index: number): Promise<Outcome> {
  const session = new Session();
  const lines: string[] = [];
  const problems: string[] = [];
  for (const [i, turn] of conversation.turns.entries()) {
    const { action, source, result } = await session.say(turn.say);
    const reply = result.reply.text;
    const ok = turn.expect.test(reply) && !(turn.not && turn.not.test(reply));
    lines.push(`  ${ok ? ' ' : '✗'} ${i + 1}. "${turn.say}"`);
    lines.push(`       ${source} ${action.intent} ${brief(action)}`);
    lines.push(`       → ${reply}${result.pending ? `   [waiting: ${result.pending.kind}]` : ''}`);
    if (!ok) {
      lines.push(`       wanted ${turn.expect}${turn.not ? ` and not ${turn.not}` : ''}`);
      problems.push(`turn ${i + 1}`);
    }
  }
  for (const [id, rupees] of Object.entries(conversation.balances ?? {})) {
    const got = balancePaise(session.ledger, id) / 100;
    if (got !== rupees) {
      lines.push(`  ✗ balance of ${id}: wanted ₹${rupees}, got ₹${got}`);
      problems.push(`balance ${id}`);
    }
  }
  const extra = conversation.check?.(session.ledger);
  if (extra) {
    lines.push(`  ✗ ${extra}`);
    problems.push('check');
  }
  return { index, conversation, lines, problems };
}

const args = process.argv.slice(2);
const verbose = args.includes('-v');
const only = new Set(args.map(Number).filter(Number.isFinite));
const chosen = CONVERSATIONS.map((conversation, i) => ({ conversation, index: i + 1 })).filter((c) => !only.size || only.has(c.index));

// A few conversations at a time. The turns inside one conversation must run in order.
const PARALLEL = 5;
const outcomes: Outcome[] = [];
const queue = [...chosen];
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) outcomes.push(await play(next.conversation, next.index));
  }),
);
outcomes.sort((a, b) => a.index - b.index);

for (const o of outcomes) {
  const failed = o.problems.length > 0;
  console.log(`${failed ? 'FAIL' : 'pass'}  ${String(o.index).padStart(2)}. ${o.conversation.name}`);
  if (failed || verbose) console.log(o.lines.join('\n'));
}
const failed = outcomes.filter((o) => o.problems.length > 0);
const turns = outcomes.reduce((n, o) => n + o.conversation.turns.length, 0);
console.log(`\n${outcomes.length - failed.length}/${outcomes.length} conversations passed (${turns} turns).`);
process.exit(failed.length ? 1 : 0);
