import { useState } from 'react';
import type { Nav } from '../App.tsx';
import { type KhataRow, type RojmelRow, bahiTotals, khataVahi, rojmel } from '../ledger/bahi.ts';
import { RANGE_LABELS, type RangeKey, monthEnd, monthName, monthStart, presetRange, rangeLabel, shortDate, todayIST } from '../ledger/dates.ts';
import { rupees } from '../ledger/ledger.ts';
import { WALKIN_ID } from '../ledger/types.ts';
import { useLedger } from '../store.ts';
import { BookIcon, PlusIcon } from '../ui/icons.tsx';

type Page = 'rojmel' | 'khata';

/**
 * The bahi khata, laid out like the PM's design (claude.ai/artifact/T9fjPPVi6xQ9iR3L9sSWQe, copied 2026-11-30):
 * Rojmel = the day book with a Jama side and an Udhaar side; Khata = one line per customer.
 * The figures come from src/ledger/bahi.ts.
 */
export function BahiScreen({ nav }: { nav: Nav }) {
  const ledger = useLedger();
  const today = todayIST();
  // Last 30 days, like Home: "This month" would show an almost empty book on the 1st.
  const [rangeKey, setRangeKey] = useState<RangeKey>('last30');
  const [page, setPage] = useState<Page>('rojmel');
  const range = presetRange(rangeKey, today);
  const label = rangeLabel(range, today);
  const totals = bahiTotals(ledger, range);

  const open = (customerId: string) => {
    if (customerId !== WALKIN_ID) nav.go({ screen: 'khata', customerId });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Roz ka bahi khata</p>
          <h1>Bahi khata</h1>
          <p className="sub">Rojmel mein roz ka len-den, Khata mein har grahak ka hisaab.</p>
        </div>
        <button className="square-btn" aria-label="Haath se entry likhein" onClick={() => nav.open({ type: 'entry' })}>
          <PlusIcon size={22} />
        </button>
      </div>

      <section className="card range-card">
        <div className="row">
          <span className="label">Date range</span>
          <span className="select-pill">
            <select value={rangeKey} onChange={(e) => setRangeKey(e.target.value as RangeKey)} aria-label="Date range">
              {(Object.keys(RANGE_LABELS) as RangeKey[]).map((k) => (
                <option key={k} value={k}>
                  {RANGE_LABELS[k]}
                </option>
              ))}
            </select>
          </span>
        </div>
        <p className="small">
          {label} <span className="muted">IST</span>
        </p>
      </section>

      <div className="tabs2" role="tablist">
        <button role="tab" aria-selected={page === 'rojmel'} className={page === 'rojmel' ? 'on' : ''} onClick={() => setPage('rojmel')}>
          <b>Rojmel</b>
          <span>Roz ka len-den</span>
        </button>
        <button role="tab" aria-selected={page === 'khata'} className={page === 'khata' ? 'on' : ''} onClick={() => setPage('khata')}>
          <b>Khata</b>
          <span>Har grahak ka hisaab</span>
        </button>
      </div>

      <section className="bahi">
        <header className="bahi-top">
          <BookIcon size={22} />
          <div>
            <b>{ledger.shop.name}</b>
            <span>
              {page === 'rojmel' ? 'Rojmel' : 'Khata-vahi'} · {label}
            </span>
          </div>
        </header>

        <div className="bahi-stats">
          <div>
            <span className="label">Pichla baaki</span>
            <b>{rupees(totals.openingPaise)}</b>
          </div>
          <div>
            <span className="label">+ Udhaar diya</span>
            <b className="red">{rupees(totals.udhaarPaise)}</b>
          </div>
          <div>
            <span className="label">− Udhaar wapas</span>
            <b className="green">{rupees(totals.jamaPaise)}</b>
          </div>
          <div className="result">
            <span className="label">= Bazaar mein baaki</span>
            <b className="red">{rupees(totals.baakiPaise)}</b>
          </div>
        </div>

        {page === 'rojmel' ? <Rojmel days={rojmel(ledger, range)} open={open} /> : <KhataVahi rows={khataVahi(ledger, range)} open={open} />}
      </section>

      <button className="wide-btn" onClick={() => nav.go({ screen: 'bills', from: monthStart(today), to: today < monthEnd(today) ? today : monthEnd(today) })}>
        {monthName(today)} ke bill dekhein
      </button>
    </>
  );
}

function Entry({ row, tone, open }: { row: RojmelRow; tone: 'green' | 'red'; open: (customerId: string) => void }) {
  return (
    <button className="roj-entry" onClick={() => open(row.entry.customerId)}>
      <span className="row top">
        <b>{row.customer?.name ?? 'Customer'}</b>
        <b className={tone}>{rupees(row.amountPaise)}</b>
      </span>
      {row.customer?.aliases[0] && <span>{row.customer.aliases[0]}</span>}
      <span>{row.detail}</span>
    </button>
  );
}

function Rojmel({ days, open }: { days: ReturnType<typeof rojmel>; open: (customerId: string) => void }) {
  if (days.length === 0) return <p className="empty">Is date range mein koi entry nahi hai.</p>;
  return (
    <>
      {days.map((day) => (
        <div key={day.date} className="roj-day">
          <div className="roj-date">
            <b>{shortDate(day.date)}</b>
            <span>Kul bikri {rupees(day.salesPaise)}</span>
          </div>
          <div className="roj-cols">
            <div>
              <p className="roj-side">
                <b className="green">Jama</b> paise aaye
              </p>
              {day.jama.length === 0 ? <p className="roj-none">—</p> : day.jama.map((r) => <Entry key={r.entry.id} row={r} tone="green" open={open} />)}
            </div>
            <div>
              <p className="roj-side">
                <b className="red">Udhaar</b> maal diya
              </p>
              {day.udhaar.length === 0 ? <p className="roj-none">—</p> : day.udhaar.map((r) => <Entry key={r.entry.id} row={r} tone="red" open={open} />)}
            </div>
          </div>
          <div className="roj-cols roj-sum">
            <div className="row">
              <span>Jama</span>
              <b className="green">{rupees(day.jamaPaise)}</b>
            </div>
            <div className="row">
              <span>Udhaar</span>
              <b className="red">{rupees(day.udhaarPaise)}</b>
            </div>
          </div>
          <p className="roj-galla">
            <b>Galle mein aaya</b>
            <span>
              Cash <b>{rupees(day.cashPaise)}</b>
            </span>
            <span>
              UPI <b>{rupees(day.upiPaise)}</b>
            </span>
          </p>
        </div>
      ))}
      <p className="bahi-note">Jama mein woh paise hain jo aaye: nakad ya UPI bikri, aur udhaar wapas. Udhaar mein sirf woh maal hai jo khate mein likha gaya. Poori nakad bikri khate mein nahi jaati.</p>
    </>
  );
}

function KhataVahi({ rows, open }: { rows: KhataRow[]; open: (customerId: string) => void }) {
  const sum = (pick: (r: KhataRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
  return (
    <>
      <div className="vahi-row vahi-head">
        <span>Grahak</span>
        <span>Pichla</span>
        <span>+ Udhaar</span>
        <span>− Jama</span>
        <span>Baaki</span>
      </div>
      {rows.length === 0 && <p className="empty">Is date range mein kisi ka khata nahi chala.</p>}
      {rows.map((r) => (
        <button key={r.customer.id} className="vahi-row" onClick={() => open(r.customer.id)}>
          <span className="vahi-who">
            <b>{r.customer.name}</b>
            <span>{r.customer.aliases[0] ?? ''}</span>
          </span>
          <span>{rupees(r.openingPaise)}</span>
          <span className="red">{r.udhaarPaise !== 0 ? rupees(r.udhaarPaise) : '—'}</span>
          <span className="green">{r.jamaPaise !== 0 ? rupees(r.jamaPaise) : '—'}</span>
          <b className={r.baakiPaise > 0 ? 'red' : ''}>{rupees(r.baakiPaise)}</b>
        </button>
      ))}
      {rows.length > 0 && (
        <div className="vahi-row vahi-total">
          <b>Kul</b>
          <b>{rupees(sum((r) => r.openingPaise))}</b>
          <b className="red">{rupees(sum((r) => r.udhaarPaise))}</b>
          <b className="green">{rupees(sum((r) => r.jamaPaise))}</b>
          <b>{rupees(sum((r) => r.baakiPaise))}</b>
        </div>
      )}
      <p className="bahi-note">Har grahak ka panna: pichla baaki + is samay ka udhaar − udhaar wapas = baaki. Naam dabaiye, poora khata khulega.</p>
    </>
  );
}
