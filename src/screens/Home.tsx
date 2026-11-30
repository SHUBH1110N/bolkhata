import { useState } from 'react';
import { type Nav, holdToTalk } from '../App.tsx';
import { RANGE_LABELS, type RangeKey, presetRange, rangeLabel, shortDate, todayIST } from '../ledger/dates.ts';
import { active, byNewest, findCustomer, itemsLine, rupees, summary, totalBaakiPaise } from '../ledger/ledger.ts';
import { isReturn, udhaarPaise } from '../ledger/types.ts';
import { resetDemo, useLedger } from '../store.ts';
import { ArrowDown, ArrowUp, ChevronRight, MicIcon, PlusIcon } from '../ui/icons.tsx';
import { readBack } from '../voice/engine.ts';
import { useVoice, voice } from '../voice/session.ts';

// Typed versions of what a shopkeeper would say. They go through the same understand → read back → haan path as speech,
// so someone without a microphone (or in a quiet room) can still see the whole flow.
const DEMOS: { label: string; text: string }[] = [
  { label: '₹180 udhaar sale', text: 'Woh 2 number block waale Sharma ji, 3 kilo cheeni, nahi 2 kilo, aur ek Surf, udhaar' },
  { label: '₹500 payment', text: 'Sharma ji ne 500 diye, UPI se' },
  { label: '₹500 bill, ₹200 udhaar', text: '2 number block waale Sharma ji ka note karo, 3 kg suji 2 kg chawal, total bill 500 ka hai, 200 udhaar mein likho' },
  { label: 'Kiska kitna baaki?', text: 'Kiska kitna baaki hai?' },
  { label: 'Aaj ka hisaab', text: 'Aaj din bhar mein kitna cash aaya aur kitna udhaar gaya?' },
  { label: 'Pichli entry hatao', text: 'Pichli entry hata do' },
];

// Shown under the mic for a first-time visitor. The names match the demo shop in src/ledger/seed.ts.
const SAY_THIS: { title: string; lines: string[] }[] = [
  { title: 'Sale likhna', lines: ['"Verma ji ko 2 kilo cheeni aur ek Surf, poora udhaar"', '"Gupta ji ka 500 ka bill, 200 diye, baaki udhaar"'] },
  { title: 'Paisa wapas aaya', lines: ['"Gupta ji ne 300 diye, UPI se"'] },
  { title: 'Sawaal poochna', lines: ['"Sabse zyada udhaar kiska hai?"', '"Aaj kitna cash aaya aur kitna udhaar gaya?"', '"Verma ji ne last time kya liya tha?"'] },
  { title: 'Galti theek karna', lines: ['"Pichli entry hata do"', 'Read-back ke baad: "Nahi, 450 tha"'] },
];

export function HomeScreen({ nav }: { nav: Nav }) {
  const ledger = useLedger();
  const v = useVoice();
  const today = todayIST();
  const [rangeKey, setRangeKey] = useState<RangeKey>('last30'); // not 'month': on the 1st that would show an almost empty shop
  const range = presetRange(rangeKey, today);
  const s = summary(ledger, range);
  const rows = active(ledger)
    .filter((e) => (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to))
    .sort(byNewest);

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Dukaan ka hisaab</p>
          <h1>Home</h1>
          <p className="sub">Har sale, har rupaye ka hisaab.</p>
        </div>
        <button className="square-btn" aria-label="Haath se entry likhein" onClick={() => nav.open({ type: 'entry' })}>
          <PlusIcon size={22} />
        </button>
      </div>

      {v.pending?.kind === 'confirm' && !v.open && (
        <button className="pending-card" onClick={() => voice.open()}>
          <span className="eyebrow">Pending · haan bole bina save nahi hua</span>
          <span>{readBack(ledger, v.pending.draft).text}</span>
        </button>
      )}

      <div className="home-cols">
        <div className="home-main">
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
          {rangeLabel(range, today)} <span className="muted">IST</span>
        </p>
      </section>

      <section className="card total-card">
        <p className="label">Total transaction amount</p>
        <p className="big">{rupees(s.salesPaise)}</p>
        <p className="small">{s.sales} sales · upfront + udhaar purchases</p>
        <div className="split">
          <div className="row">
            <span className="dot green" /> Paid upfront <b className="green">{rupees(s.paidUpfrontPaise)}</b>
          </div>
          <div className="row">
            <span className="dot red" /> Amount in udhaar <b className="red">{rupees(s.udhaarPaise)}</b>
          </div>
        </div>
      </section>
      <p className="note">Udhaar is credit sold in this date range. Repayments are recorded separately.</p>

      <div className="tiles">
        <div className="tile recovered">
          <p className="label">Udhaar recovered</p>
          <p className="amount green">{rupees(s.recoveredPaise)}</p>
          <p className="small">Payments in this range</p>
        </div>
        <div className="tile baaki">
          <p className="label">Total baaki</p>
          <p className="amount">{rupees(totalBaakiPaise(ledger))}</p>
          <p className="small">As of {shortDate(today)}</p>
        </div>
      </div>

      <section className="speak-card">
        <div>
          <p className="eyebrow">Bol ke likho</p>
          <h2>Bas bolo. Khata ready.</h2>
          <p className="small">
            Mic daba ke rakhein.
            <br />
            Haan bole bina save nahi hoga.
          </p>
        </div>
        <button className={`mic big-mic ${v.phase === 'listening' ? 'live' : ''}`} aria-label="Mic daba ke boliye" {...holdToTalk()}>
          <MicIcon size={28} />
        </button>
      </section>

      <details className="say-guide">
        <summary>Kya bol sakte hain?</summary>
        <p className="small">Mic daba ke rakhein, boliye, chhod dein. App wapas padh ke sunayega. "Haan" bolne par hi save hoga.</p>
        {SAY_THIS.map((g) => (
          <div key={g.title} className="say-group">
            <b>{g.title}</b>
            {g.lines.map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
        ))}
        <p className="small">Do Sharma ji hain. Sirf "Sharma ji" bolne par app poochega kaun se.</p>
      </details>

      <div className="demo-row">
        <span className="small">Try a demo</span>
        {DEMOS.map((d) => (
          <button key={d.label} className="chip" onClick={() => voice.sendText(d.text)}>
            {d.label}
          </button>
        ))}
      </div>

        </div>
        <div className="home-side">
      <div className="section-head">
        <h3>Transactions</h3>
        <button className="link" onClick={() => nav.go({ screen: 'bahi' })}>
          Bahi khata <ChevronRight size={16} />
        </button>
      </div>
      <section className="ledger-list">
        {rows.length === 0 && <p className="empty">Is date range mein koi entry nahi hai.</p>}
        {rows.map((e) => {
          const c = findCustomer(ledger, e.customerId);
          const udhaar = udhaarPaise(e);
          const back = isReturn(e); // goods brought back
          const moneyIn = e.type === 'payment' || back;
          const kind = back ? 'Saaman wapas' : e.type === 'payment' ? 'Received' : udhaar === 0 ? 'Paid upfront' : e.paidPaise > 0 ? 'Part udhaar' : 'Udhaar';
          const shown = e.type === 'payment' || udhaar === 0 || back ? e.totalPaise : e.paidPaise > 0 ? udhaar : e.totalPaise;
          return (
            <button key={e.id} className="ledger-row" onClick={() => nav.go({ screen: 'khata', customerId: e.customerId })}>
              <span className={`dir ${moneyIn ? 'in' : 'out'}`}>{moneyIn ? <ArrowDown size={16} /> : <ArrowUp size={16} />}</span>
              <span className="who">
                <b>{c?.name ?? 'Customer'}</b>
                <span>
                  {c?.aliases[0] ? `${c.aliases[0]} · ` : ''}
                  {shortDate(e.date)}
                </span>
                <span>{e.type === 'payment' ? 'Udhaar payment' : itemsLine({ items: e.items.map((i) => ({ ...i, qty: null })) }) || 'Saaman'}</span>
              </span>
              <span className="amt">
                <b className={moneyIn ? 'green' : udhaar > 0 ? 'red' : ''}>{rupees(shown)}</b>
                <span>{kind}</span>
              </span>
            </button>
          );
        })}
      </section>
        </div>
      </div>

      <button
        className="reset"
        onClick={() => {
          if (window.confirm('Demo data wapas shuru se? Aapki saari entries hat jayengi.')) void resetDemo();
        }}
      >
        Demo reset karein
      </button>
    </>
  );
}
