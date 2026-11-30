// Finding which customer (or rate-list item) the shopkeeper meant. Code decides this, never the model:
// with two Sharma jis in one lane, a confident wrong guess puts udhaar on the wrong family's khata.

import type { Customer, RateItem } from './types.ts';

// Words that carry no identity. "2 number block waale Sharma ji" and "Sharma ji block 2" should match.
const FILLER = new Set(['ji', 'jee', 'waale', 'wale', 'wala', 'wali', 'vale', 'vaale', 'ke', 'ka', 'ki', 'ko', 'se', 'number', 'no', 'woh', 'wo', 'ye', 'yeh', 'wahi', 'apne', 'the']);
const NUMBER_WORDS: Record<string, string> = { ek: '1', do: '2', teen: '3', char: '4', chaar: '4', paanch: '5', panch: '5', chhe: '6', saat: '7', aath: '8', nau: '9', das: '10' };

export function tokens(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !FILLER.has(t))
    .map((t) => NUMBER_WORDS[t] ?? t);
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length]!;
}

/** 1 = same, 0 = nothing alike. */
export const similarity = (a: string, b: string): number => (a === b ? 1 : 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1));

// From the submitted spec: 0.8 and up is the same word ("sarma" = "sharma"); 0.5 to 0.8 is close enough to ask.
const SAME = 0.8;
const MAYBE = 0.5;

/** A token "hits" a set if it is the same as one of them, allowing for a small mishearing. Digits must match exactly. */
const hits = (t: string, set: string[]): boolean => set.some((s) => (/^\d+$/.test(t) || /^\d+$/.test(s) ? s === t : similarity(s, t) >= SAME));
const allHit = (need: string[], have: string[]): boolean => need.length > 0 && need.every((t) => hits(t, have));

export type CustomerMatch =
  | { kind: 'one'; customer: Customer; newAlias: boolean } // newAlias: a describing phrase we had not heard for them before
  | { kind: 'many'; options: Customer[]; unsure: boolean } // unsure: none matched exactly, these only sound close
  | { kind: 'none' };

export function matchCustomer(customers: Customer[], name: string | null, descriptor: string | null): CustomerMatch {
  const qName = tokens(name);
  const qDesc = tokens(descriptor);
  if (qName.length === 0 && qDesc.length === 0) return { kind: 'none' };

  const info = customers.map((c) => ({ c, name: tokens(c.name), aliases: c.aliases.map((a) => tokens(a)) }));

  // Who could this be by name? The "name" may itself be a nickname we stored as an alias ("Pinky ke papa").
  let candidates = info;
  if (qName.length > 0) {
    candidates = info.filter((x) => allHit(qName, x.name) || x.aliases.some((a) => allHit(qName, a)));
  }

  if (qDesc.length > 0) {
    // A number alone is weak evidence: "2 maggi" must not match "2 number block waale" on the "2". When the phrase
    // has words too, at least one WORD has to match.
    const isNumber = (t: string) => /^\d+$/.test(t);
    const hasWords = qDesc.some((t) => !isNumber(t));
    const share = (alias: string[]): number => {
      const hit = qDesc.filter((t) => hits(t, alias));
      return hasWords && hit.every(isNumber) ? 0 : hit.length / qDesc.length;
    };
    const scored = candidates
      .map((x) => ({ x, score: Math.max(0, ...x.aliases.map(share)) }))
      .filter((s) => s.score >= 0.5)
      .sort((a, b) => b.score - a.score);
    const top = scored[0];
    if (top) {
      const tied = scored.filter((s) => s.score === top.score);
      if (tied.length === 1) return { kind: 'one', customer: top.x.c, newAlias: false };
      return { kind: 'many', options: tied.map((s) => s.x.c), unsure: false };
    }
    // Nobody is known by that description.
    if (qName.length === 0) return { kind: 'none' };
    if (candidates.length === 1) return { kind: 'one', customer: candidates[0]!.c, newAlias: true }; // the only Verma ji, described a new way
    if (candidates.length > 1) return { kind: 'many', options: candidates.map((x) => x.c), unsure: false };
  } else {
    if (candidates.length === 1) return { kind: 'one', customer: candidates[0]!.c, newAlias: false };
    if (candidates.length > 1) return { kind: 'many', options: candidates.map((x) => x.c), unsure: false };
  }

  // No exact candidate. Offer the ones that sound close ("Sharma ji ya Verma ji?") rather than opening a new khata.
  if (qName.length > 0) {
    const joined = qName.join(' ');
    const close = info.filter((x) => {
      const s = similarity(x.name.join(' '), joined);
      return s >= MAYBE && s < 1;
    });
    if (close.length > 0) return { kind: 'many', options: close.map((x) => x.c), unsure: true };
  }
  return { kind: 'none' };
}

/** A rate-list item by any of its names, allowing a small mishearing ("sarf" = "Surf"). */
export function matchRate(rates: RateItem[], spoken: string, spokenHi?: string | null): RateItem | null {
  // The model is told to write item names in Roman script. If it slips and writes Devanagari, the Hindi name still finds the rate.
  const hi = [spoken, spokenHi].map((t) => (t ?? '').trim()).filter((t) => /[\u0900-\u097F]/.test(t));
  const byHindi = rates.find((r) => hi.includes(r.nameHi));
  if (byHindi) return byHindi;
  const q = tokens(spoken).join(' ');
  if (!q) return null;
  let best: RateItem | null = null;
  let bestScore = 0;
  for (const r of rates) {
    for (const n of [r.name, ...r.otherNames]) {
      const s = similarity(tokens(n).join(' '), q);
      if (s > bestScore) {
        best = r;
        bestScore = s;
      }
    }
  }
  return bestScore >= SAME ? best : null;
}
