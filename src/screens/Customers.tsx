import { useState } from 'react';
import type { Nav } from '../App.tsx';
import { monthStart, shortDate, todayIST } from '../ledger/dates.ts';
import { allBalances, rupees, totalBaakiPaise } from '../ledger/ledger.ts';
import { hisaabMessage } from '../ledger/message.ts';
import type { Customer, Ledger } from '../ledger/types.ts';
import { useLedger } from '../store.ts';
import { ChatIcon, ChevronRight, SearchIcon } from '../ui/icons.tsx';

/** Opens WhatsApp with the message typed. The shopkeeper still taps Send: a web page cannot send for them. */
export function whatsappLink(phone: string | null, text: string): string {
  return `https://wa.me/${phone ? `91${phone}` : ''}?text=${encodeURIComponent(text)}`;
}

/** The reminder a customer gets: this month's hisaab up to today (src/ledger/message.ts). */
export function reminderText(l: Ledger, c: Customer, today: string): string {
  return hisaabMessage(l, c, monthStart(today), today, 'reminder');
}

export function CustomersScreen({ nav }: { nav: Nav }) {
  const ledger = useLedger();
  const today = todayIST();
  const [q, setQ] = useState('');
  const all = allBalances(ledger);
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((b) => [b.customer.name, ...b.customer.aliases, b.customer.phone ?? ''].some((t) => t.toLowerCase().includes(needle))) : all;
  const owing = all.filter((b) => b.balancePaise > 0).length;

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Udhaar khata</p>
          <h1>Customers</h1>
          <p className="sub">Har customer ka alag khata.</p>
        </div>
      </div>

      <section className="hero-card">
        <p className="label">Customers se lena hai</p>
        <p className="big">{rupees(totalBaakiPaise(ledger))}</p>
        <p className="small">{owing} customers · all time</p>
      </section>

      <label className="search">
        <SearchIcon size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Naam, phone ya pehchaan se dhoondhein" />
      </label>

      <div className="section-head">
        <h3>All customers</h3>
        <span className="small">{all.length} customers</span>
      </div>

      <section className="list-card">
        {shown.length === 0 && <p className="empty">Koi customer nahi mila.</p>}
        {shown.map((b) => (
          <div key={b.customer.id} className="customer">
            <button className="customer-main" onClick={() => nav.go({ screen: 'khata', customerId: b.customer.id })}>
              <span className="avatar">{b.customer.name[0]}</span>
              <span className="who">
                <b>{b.customer.name}</b>
                <span>{b.customer.aliases[0] ?? b.customer.phone ?? ''}</span>
              </span>
              <span className="amt">
                <b className={b.balancePaise > 0 ? 'red' : ''}>{rupees(Math.abs(b.balancePaise))}</b>
                <span>{b.balancePaise > 0 ? 'Baaki' : b.balancePaise < 0 ? 'Advance' : 'Settled'}</span>
              </span>
              <ChevronRight size={18} />
            </button>
            <div className="customer-foot">
              <span className="small">
                {b.bills} purchases · Items aur payments dekhein
              </span>
              {b.balancePaise > 0 && (
                <a className="wa-pill" href={whatsappLink(b.customer.phone, reminderText(ledger, b.customer, today))} target="_blank" rel="noreferrer">
                  <ChatIcon size={14} /> Reminder
                </a>
              )}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
