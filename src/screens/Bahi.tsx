import type { Nav } from '../App.tsx';
import { monthEnd, monthName, monthStart, shortDate, todayIST } from '../ledger/dates.ts';
import { bahiRows, itemsLine, rupees } from '../ledger/ledger.ts';
import { useLedger } from '../store.ts';

/** The day book: every entry, newest day first. Naam = udhaar given, Jama = money received. */
export function BahiScreen({ nav }: { nav: Nav }) {
  const ledger = useLedger();
  const today = todayIST();
  const rows = bahiRows(ledger).reverse();
  const naam = rows.reduce((s, r) => s + r.naamPaise, 0);
  const jama = rows.reduce((s, r) => s + r.jamaPaise, 0);
  const days = [...new Set(rows.map((r) => r.entry.date))];

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Roz ka hisaab</p>
          <h1>Bahi khata</h1>
          <p className="sub">Naam matlab udhaar diya. Jama matlab paisa mila.</p>
        </div>
      </div>

      <div className="strip">
        <div>
          <span className="label">Naam</span>
          <b className="red">{rupees(naam)}</b>
        </div>
        <div>
          <span className="label">Jama</span>
          <b className="green">{rupees(jama)}</b>
        </div>
        <div>
          <span className="label">Baaki</span>
          <b>{rupees(rows[0]?.runningBaakiPaise ?? 0)}</b>
        </div>
      </div>

      <button className="wide-btn" onClick={() => nav.go({ screen: 'bills', from: monthStart(today), to: today < monthEnd(today) ? today : monthEnd(today) })}>
        {monthName(today)} ke bill dekhein
      </button>

      <div className="bahi-head">
        <span className="cols">
          <span>Naam</span>
          <span>Jama</span>
          <span>Baaki</span>
        </span>
      </div>
      {days.map((day) => (
        <section key={day} className="ledger-list bahi-day">
          <p className="day">{shortDate(day)}</p>
          {rows
            .filter((r) => r.entry.date === day)
            .map((r) => (
              <button key={r.entry.id} className="bahi-row" onClick={() => nav.go({ screen: 'khata', customerId: r.entry.customerId })}>
                <span className="who">
                  <b>{r.customer?.name ?? 'Customer'}</b>
                  <span>{r.customer?.aliases[0] ?? ''}</span>
                  <span>{r.entry.type === 'payment' ? 'Udhaar ki payment' : itemsLine({ items: r.entry.items.map((i) => ({ ...i, qty: null })) }) || 'Saaman'}</span>
                </span>
                <span className="cols">
                  <b className="red">{r.naamPaise !== 0 ? rupees(r.naamPaise) : '—'}</b>
                  <b className="green">{r.jamaPaise > 0 ? rupees(r.jamaPaise) : '—'}</b>
                  <span>{rupees(r.runningBaakiPaise)}</span>
                </span>
              </button>
            ))}
        </section>
      ))}
    </>
  );
}
