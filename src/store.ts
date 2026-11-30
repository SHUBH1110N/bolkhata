// The ledger as the screens see it, saved in the browser's IndexedDB.
// Each visitor gets their own copy of the demo shop, so two judges trying the link never see each other's entries.

import Dexie, { type Table } from 'dexie';
import { useSyncExternalStore } from 'react';
import { todayIST } from './ledger/dates.ts';
import { applyOps } from './ledger/ledger.ts';
import { DEMO_UPI, seedLedger } from './ledger/seed.ts';
import type { Ledger, LedgerOp } from './ledger/types.ts';

interface KV {
  key: string;
  value: unknown;
}
interface Clip {
  entryId: string;
  wav: Blob;
}

class BolKhataDB extends Dexie {
  kv!: Table<KV, string>;
  clips!: Table<Clip, string>;
  constructor() {
    super('bolkhata');
    this.version(1).stores({ kv: 'key', clips: 'entryId' });
  }
}

const db = new BolKhataDB();
const LEDGER_KEY = 'ledger-v1';

let ledger: Ledger = seedLedger(todayIST());
let ready = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

async function save(): Promise<void> {
  try {
    await db.kv.put({ key: LEDGER_KEY, value: ledger });
  } catch (err) {
    // Private browsing can refuse IndexedDB. The app still works for this visit; it just will not remember.
    console.warn('BolKhata could not save to this browser', err);
  }
}

export async function loadLedger(): Promise<void> {
  try {
    const row = await db.kv.get(LEDGER_KEY);
    if (row?.value) ledger = row.value as Ledger;
    // A demo shop saved before the shop had a UPI id (added 2026-11-30) gets it now, so its WhatsApp messages have the UPI line.
    if (ledger.shop.name === 'Gupta Kirana' && ledger.shop.upi == null) ledger = { ...ledger, shop: { ...ledger.shop, upi: DEMO_UPI } };
    else await save();
  } catch (err) {
    console.warn('BolKhata could not read saved data', err);
  }
  ready = true;
  emit();
}

export const getLedger = (): Ledger => ledger;

// Browsers may clear a site's saved data when the phone runs low on space. Asking for "persistent" storage stops that.
// Asked once, after the first real change, so a visitor who only looks around is never shown a permission prompt.
let askedToPersist = false;
function askToPersist(): void {
  if (askedToPersist) return;
  askedToPersist = true;
  void navigator.storage?.persist?.().catch(() => false);
}

export function apply(ops: LedgerOp[]): void {
  if (ops.length === 0) return;
  ledger = applyOps(ledger, ops);
  emit();
  void save();
  askToPersist();
}

/** Back to the fresh demo shop. Recordings go too. */
export async function resetDemo(): Promise<void> {
  ledger = seedLedger(todayIST());
  emit();
  await save();
  try {
    await db.clips.clear();
  } catch {
    /* nothing to clear */
  }
}

/** Files the original recording under the entry it created, as proof if the customer disputes it. */
export async function saveClip(entryId: string, wav: Blob): Promise<void> {
  try {
    await db.clips.put({ entryId, wav });
    const entry = ledger.entries.find((e) => e.id === entryId);
    if (entry) apply([{ op: 'replace_entry', entry: { ...entry, hasClip: true } }]);
  } catch (err) {
    console.warn('BolKhata could not keep the recording', err);
  }
}

export async function getClip(entryId: string): Promise<Blob | null> {
  try {
    return (await db.clips.get(entryId))?.wav ?? null;
  } catch {
    return null;
  }
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useLedger = (): Ledger => useSyncExternalStore(subscribe, getLedger);
export const useReady = (): boolean => useSyncExternalStore(subscribe, () => ready);
