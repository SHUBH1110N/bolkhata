// npm run parse:eval
// Runs every sentence in tests/fixtures/pm-sentences.ts through the real model call and compares the fields each
// fixture names. Exits 1 if any sentence fails. Costs a few cents per run, so it is not part of `npm test`.
//
// Optional: `npm run parse:eval -- 5 21` runs only those ids.

import { parseWithLlm } from '../server/llm.ts';
import { FIXTURES, fixtureContext, mismatches, type Fixture } from '../tests/fixtures/pm-sentences.ts';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.log('parse:eval skipped: OPENAI_API_KEY is not set. Put it in .env (see .env.example) and run again.');
  process.exit(0);
}

const only = new Set(process.argv.slice(2).map(Number).filter(Number.isFinite));
const fixtures = only.size ? FIXTURES.filter((f) => only.has(f.id)) : FIXTURES;
// A few at a time: fast, without tripping a new key's rate limit.
const PARALLEL = 4;

interface Row {
  fixture: Fixture;
  ms: number;
  problems: string[];
}

async function runOne(fixture: Fixture): Promise<Row> {
  const started = Date.now();
  const result = await parseWithLlm(fixture.text, fixtureContext(fixture.pending ?? null, fixture.history ?? []));
  const ms = Date.now() - started;
  if (!result.ok) return { fixture, ms, problems: [`model call failed: ${result.error ?? 'unknown'}`] };
  return { fixture, ms, problems: mismatches(result.action, fixture.expect) };
}

const rows: Row[] = [];
const queue = [...fixtures];
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) rows.push(await runOne(next));
  }),
);
rows.sort((a, b) => a.fixture.id - b.fixture.id);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
console.log(`model: ${process.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini'}\n`);
console.log(' id  result  ms     group    sentence');
for (const { fixture, ms, problems } of rows) {
  const id = String(fixture.id).padStart(3);
  const result = problems.length ? 'FAIL' : 'pass';
  console.log(`${id}  ${result.padEnd(6)}  ${String(ms).padEnd(5)}  ${fixture.group.padEnd(7)}  ${clip(fixture.text, 80)}`);
  for (const problem of problems) console.log(`              - ${problem}`);
}

const failed = rows.filter((r) => r.problems.length).length;
const times = rows.map((r) => r.ms).sort((a, b) => a - b);
console.log(`\n${rows.length - failed}/${rows.length} passed. Median ${times[Math.floor(times.length / 2)] ?? 0} ms, slowest ${times.at(-1) ?? 0} ms.`);
process.exit(failed ? 1 : 0);
