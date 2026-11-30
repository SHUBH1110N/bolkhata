import { useState } from 'react';
import { shortDate, todayIST } from '../ledger/dates.ts';
import { balancePaise, displayName, editedEntry, itemsLine, rupees } from '../ledger/ledger.ts';
import { matchRate } from '../ledger/match.ts';
import { uid } from '../ledger/seed.ts';
import { type BillItem, type Customer, type Entry, type LedgerOp, type PayMode, type RateItem, udhaarPaise } from '../ledger/types.ts';
import { apply, useLedger } from '../store.ts';
import { CloseIcon } from './icons.tsx';

const NEW = '__new__';

/** "Cheeni 2 kg, Surf 1" → items. Typed by hand, so it only needs to be forgiving, not clever. */
function parseItems(text: string, rates: RateItem[]): BillItem[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^(.*?)(?:\s+(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?)?$/.exec(part);
      const name = (m?.[1] || part).trim();
      const qty = m?.[2] ? Number(m[2]) : null;
      const rate = matchRate(rates, name);
      return { name: rate?.name ?? name, nameHi: rate?.nameHi ?? name, qty, unit: m?.[3] ?? (qty != null ? (rate?.unit ?? null) : null), pricePaise: null };
    });
}

/** The by-hand form, for a new entry or to change a saved one. Bill-wise: total, paid now, and udhaar is the rest. */
export function EntryForm({ entryId, customerId, onClose }: { entryId?: string; customerId?: string; onClose: () => void }) {
  const ledger = useLedger();
  const old = entryId ? ledger.entries.find((e) => e.id === entryId) : undefined;
  const [type, setType] = useState<Entry['type']>(old?.type ?? 'bill');
  const [who, setWho] = useState(old?.customerId ?? customerId ?? ledger.customers[0]?.id ?? NEW);
  const [name, setName] = useState('');
  const [alias, setAlias] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(old?.date ?? todayIST());
  const [items, setItems] = useState(old ? itemsLine(old) : '');
  const [total, setTotal] = useState(old ? String(old.totalPaise / 100) : '');
  const [paid, setPaid] = useState(old && old.type === 'bill' ? String(old.paidPaise / 100) : '');
  const [mode, setMode] = useState<PayMode>(old?.mode ?? 'cash');

  const totalPaise = Math.round((Number(total) || 0) * 100);
  const paidPaise = type === 'payment' ? totalPaise : Math.min(Math.round((Number(paid) || 0) * 100), totalPaise);
  const udhaar = totalPaise - paidPaise;
  const cleanPhone = phone.replace(/\D/g, '').slice(-10);
  const valid = totalPaise > 0 && (who !== NEW || name.trim().length > 0) && date <= todayIST();

  const save = () => {
    if (!valid) return;
    const ops: LedgerOp[] = [];
    let id = who;
    if (who === NEW) {
      const c: Customer = { id: uid(), name: name.trim(), nameHi: name.trim(), aliases: alias.trim() ? [alias.trim()] : [], aliasesHi: alias.trim() ? [alias.trim()] : [], phone: cleanPhone.length === 10 ? cleanPhone : null, createdAt: Date.now() };
      ops.push({ op: 'add_customer', customer: c });
      id = c.id;
    }
    const fields = { customerId: id, date, items: type === 'bill' ? parseItems(items, ledger.rates) : [], totalPaise, paidPaise, mode: paidPaise > 0 ? mode : null };
    if (old) ops.push({ op: 'replace_entry', entry: editedEntry(old, fields, Date.now()) });
    else ops.push({ op: 'add_entry', entry: { id: uid(), createdAt: Date.now(), type, transcript: null, hasClip: false, status: 'active', history: [], ...fields } });
    apply(ops);
    onClose();
  };

  return (
    <div className="sheet-wrap modal" onClick={onClose}>
      <section className="sheet form" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <b>{old ? 'Entry badlein' : 'Haath se entry'}</b>
          <button className="icon-btn" aria-label="Band karein" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
        </div>

        {!old && (
          <div className="seg">
            <button className={type === 'bill' ? 'on' : ''} onClick={() => setType('bill')}>
              Bill (sale)
            </button>
            <button className={type === 'payment' ? 'on' : ''} onClick={() => setType('payment')}>
              Udhaar ki payment
            </button>
          </div>
        )}

        <label>
          Customer
          <span className="select-pill wide">
            <select value={who} onChange={(e) => setWho(e.target.value)}>
              {ledger.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {displayName(c)}
                </option>
              ))}
              {!old && <option value={NEW}>+ Naya customer</option>}
            </select>
          </span>
        </label>
        {who === NEW && (
          <div className="grid2">
            <label>
              Naam
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sharma ji" />
            </label>
            <label>
              Pehchaan
              <input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder="2 number block waale" />
            </label>
            <label className="span2">
              Phone (WhatsApp)
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="numeric" placeholder="98765 43210" />
            </label>
          </div>
        )}

        <label>
          Tareekh
          <input type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} />
        </label>

        {type === 'bill' && (
          <label>
            Saaman (comma se alag)
            <input value={items} onChange={(e) => setItems(e.target.value)} placeholder="Cheeni 2 kg, Surf 1 packet" />
          </label>
        )}

        <div className="grid2">
          <label>
            {type === 'bill' ? 'Bill total (₹)' : 'Kitne mile (₹)'}
            <input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" placeholder="500" />
          </label>
          {type === 'bill' && (
            <label>
              Abhi diya (₹)
              <input value={paid} onChange={(e) => setPaid(e.target.value)} inputMode="decimal" placeholder="0" />
            </label>
          )}
        </div>

        {paidPaise > 0 && (
          <div className="seg small">
            <button className={mode === 'cash' ? 'on' : ''} onClick={() => setMode('cash')}>
              Cash
            </button>
            <button className={mode === 'upi' ? 'on' : ''} onClick={() => setMode('upi')}>
              UPI
            </button>
          </div>
        )}

        {type === 'bill' && totalPaise > 0 && (
          <p className="calc">
            Udhaar mein jayega: <b className={udhaar > 0 ? 'red' : 'green'}>{rupees(udhaar)}</b>
          </p>
        )}

        <button className="primary" disabled={!valid} onClick={save}>
          {old ? 'Badli hui entry save karein' : 'Khate mein likh do'}
        </button>
      </section>
    </div>
  );
}

export function DeleteConfirm({ entryId, onClose }: { entryId: string; onClose: () => void }) {
  const ledger = useLedger();
  const e = ledger.entries.find((x) => x.id === entryId);
  if (!e) return null;
  const c = ledger.customers.find((x) => x.id === e.customerId);
  const before = balancePaise(ledger, e.customerId);
  const after = before - (e.type === 'bill' ? udhaarPaise(e) : -e.totalPaise);
  return (
    <div className="sheet-wrap modal" onClick={onClose}>
      <section className="sheet form" onClick={(ev) => ev.stopPropagation()}>
        <div className="sheet-head">
          <b>Yeh entry hatani hai?</b>
          <button className="icon-btn" aria-label="Band karein" onClick={onClose}>
            <CloseIcon size={20} />
          </button>
        </div>
        <div className="mini-card draft">
          <div className="row top">
            <div>
              <b>{c?.name}</b>
              <p className="small">
                {shortDate(e.date)} · {e.type === 'bill' ? itemsLine(e) || 'Bill' : 'Udhaar ki payment'}
              </p>
            </div>
            <b className="amount-sm">{rupees(e.totalPaise)}</b>
          </div>
          <p className="small">
            Kul baaki {rupees(before)} → <b>{rupees(after)}</b>
          </p>
        </div>
        <p className="note">Entry mitegi nahi. Khate mein kati hui dikhegi aur “Wapas laayein” se laut aayegi.</p>
        <div className="yesno">
          <button className="no" onClick={onClose}>
            Nahi
          </button>
          <button
            className="yes danger"
            onClick={() => {
              apply([{ op: 'set_status', entryId: e.id, status: 'deleted' }]);
              onClose();
            }}
          >
            Haan, hatao
          </button>
        </div>
      </section>
    </div>
  );
}
