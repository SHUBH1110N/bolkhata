import { useState } from 'react';
import type { Nav } from '../App.tsx';
import { shortDate, todayIST } from '../ledger/dates.ts';
import { balancePaise, byNewest, findCustomer, itemsLine, rupees } from '../ledger/ledger.ts';
import { type Entry, isReturn, udhaarPaise } from '../ledger/types.ts';
import { apply, getClip, useLedger } from '../store.ts';
import { ChatIcon, CheckIcon, ChevronLeft, PencilIcon, PlayIcon, PlusIcon, TrashIcon, UndoIcon } from '../ui/icons.tsx';
import { playAudio } from '../voice/audio.ts';
import { statementFor } from '../voice/engine.ts';
import { voice } from '../voice/session.ts';
import { whatsappLink } from './Customers.tsx';

type Filter = 'all' | 'paid' | 'udhaar' | 'payments';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'paid', label: 'Poora paid' },
  { key: 'udhaar', label: 'Udhaar wale' },
  { key: 'payments', label: 'Payments' },
];

export function KhataScreen({ nav, customerId }: { nav: Nav; customerId: string }) {
  const ledger = useLedger();
  const today = todayIST();
  const [filter, setFilter] = useState<Filter>('all');
  const [showStatement, setShowStatement] = useState(false);
  const c = findCustomer(ledger, customerId);
  if (!c) return <p className="empty">Yeh customer nahi mila.</p>;

  const mine = ledger.entries.filter((e) => e.customerId === c.id).sort(byNewest);
  const live = mine.filter((e) => e.status === 'active');
  const bills = live.filter((e) => e.type === 'bill');
  const baaki = balancePaise(ledger, c.id);
  const shown = mine.filter((e) => {
    if (filter === 'paid') return e.type === 'bill' && udhaarPaise(e) === 0;
    if (filter === 'udhaar') return e.type === 'bill' && udhaarPaise(e) > 0;
    if (filter === 'payments') return e.type === 'payment';
    return true;
  });
  const statement = statementFor(ledger, c, { from: null, to: null }, today);

  return (
    <>
      <button className="back" onClick={() => nav.go({ screen: 'customers' })}>
        <ChevronLeft size={18} /> Customers
      </button>
      <div className="page-head">
        <div>
          <p className="eyebrow">{c.aliases.join(' · ') || 'Khata'}</p>
          <h1>{c.name}</h1>
          <p className="sub">{c.phone ? `+91 ${c.phone.slice(0, 5)} ${c.phone.slice(5)}` : 'Phone number save nahi hai'}</p>
        </div>
      </div>

      <section className="hero-card striped">
        <p className="label">{baaki < 0 ? 'Customer ka advance' : 'Kul baaki'}</p>
        <p className="big">{rupees(Math.abs(baaki))}</p>
        <p className="small">All time · saari purchases aur payments ke baad</p>
      </section>

      <div className="two-stats">
        <div>
          <p className="label">Total purchases</p>
          <p className="amount">{rupees(bills.reduce((s, e) => s + e.totalPaise, 0))}</p>
        </div>
        <div>
          <p className="label">Paid upfront</p>
          <p className="amount">{rupees(bills.reduce((s, e) => s + e.paidPaise, 0))}</p>
        </div>
      </div>

      <div className="section-head">
        <h3>Purchases &amp; payments</h3>
        <button className="link" onClick={() => nav.open({ type: 'entry', customerId: c.id })}>
          <PlusIcon size={16} /> Entry
        </button>
      </div>
      <div className="filters">
        {FILTERS.map((f) => (
          <button key={f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>
      <p className="note">Har bill par likha hai kitna diya aur kitna udhaar raha. Baad ki payments kul baaki kam karti hain.</p>

      {shown.length === 0 && <p className="empty">Yahan abhi koi entry nahi hai.</p>}
      <div className="card-grid">
        {shown.map((e) => (
          <EntryCard key={e.id} e={e} nav={nav} />
        ))}
      </div>

      <button className="wide-btn" onClick={() => setShowStatement((s) => !s)}>
        Khata statement {showStatement ? 'band karein' : 'dekhein'}
      </button>
      {showStatement && (
        <section className="card statement">
          <pre>{statement.text}</pre>
          <div className="btn-row">
            <button className="ghost-btn" onClick={() => voice.say(statement.speak)}>
              <PlayIcon size={14} /> Suniye
            </button>
            <a className="wa-btn" href={whatsappLink(c.phone, statement.text)} target="_blank" rel="noreferrer">
              <ChatIcon size={16} /> WhatsApp pe bhejein
            </a>
          </div>
        </section>
      )}
    </>
  );
}

function EntryCard({ e, nav }: { e: Entry; nav: Nav }) {
  const deleted = e.status === 'deleted';
  const udhaar = udhaarPaise(e);
  const play = async () => {
    const clip = await getClip(e.id);
    if (clip) void playAudio(clip);
  };
  return (
    <section className={`card entry ${deleted ? 'deleted' : ''}`}>
      <div className="row top">
        <div>
          <b>{isReturn(e) ? 'Saaman wapas' : e.type === 'bill' ? 'Bill' : 'Udhaar ki payment'}</b>
          <p className="small">
            {shortDate(e.date)}
            {deleted ? ' · Hata di gayi' : e.history.length > 0 ? ' · Badli gayi entry' : ''}
          </p>
        </div>
        <b className="amount-sm">{rupees(e.totalPaise)}</b>
      </div>

      {isReturn(e) ? (
        <div className="items">
          <p>{itemsLine(e) || 'Saaman'}</p>
          <p className="green tick">
            <CheckIcon size={16} /> {rupees(-e.totalPaise)} udhaar se kam hua
          </p>
        </div>
      ) : e.type === 'bill' ? (
        <>
          <p className="items">{itemsLine(e) || 'Saaman'}</p>
          <div className="three">
            <div>
              <span className="label">Bill</span>
              <b>{rupees(e.totalPaise)}</b>
            </div>
            <div>
              <span className="label">Diya{e.paidPaise > 0 && e.mode ? ` · ${e.mode.toUpperCase()}` : ''}</span>
              <b className="green">{rupees(e.paidPaise)}</b>
            </div>
            <div>
              <span className="label">Udhaar</span>
              <b className={udhaar > 0 ? 'red' : ''}>{rupees(udhaar)}</b>
            </div>
          </div>
        </>
      ) : (
        <div className="items">
          <p className="green tick">
            <CheckIcon size={16} /> {e.mode === 'upi' ? 'UPI' : 'Cash'} se mile · baaki kam hua
          </p>
          <p className="small">Purane udhaar ki payment</p>
        </div>
      )}

      {e.transcript && <p className="said">“{e.transcript}”</p>}

      <div className="btn-row end">
        {e.hasClip && (
          <button className="ghost-btn" onClick={() => void play()}>
            <PlayIcon size={14} /> Recording
          </button>
        )}
        {deleted ? (
          <button className="ghost-btn" onClick={() => apply([{ op: 'set_status', entryId: e.id, status: 'active' }])}>
            <UndoIcon size={14} /> Wapas laayein
          </button>
        ) : (
          <>
            {!isReturn(e) && (
              <button className="ghost-btn" onClick={() => nav.open({ type: 'entry', entryId: e.id })}>
                <PencilIcon size={14} /> Badlein
              </button>
            )}
            <button className="ghost-btn danger" onClick={() => nav.open({ type: 'delete', entryId: e.id })}>
              <TrashIcon size={14} /> Hatayein
            </button>
          </>
        )}
      </div>
    </section>
  );
}
