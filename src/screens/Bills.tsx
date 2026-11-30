import type { Nav } from '../App.tsx';
import { monthName, monthNameHi, shortDate } from '../ledger/dates.ts';
import { hindiRupees } from '../ledger/hindi.ts';
import { type MonthBill, itemsLine, monthBills, rupees } from '../ledger/ledger.ts';
import { udhaarPaise } from '../ledger/types.ts';
import { useLedger } from '../store.ts';
import { ChatIcon, ChevronLeft, PlayIcon } from '../ui/icons.tsx';
import { voice } from '../voice/session.ts';
import { whatsappLink } from './Customers.tsx';

/** Month-end bills: one per customer who owes money. Opening + udhaar − payments = due, and the due carries forward. */
export function BillsScreen({ nav, from, to }: { nav: Nav; from: string; to: string }) {
  const ledger = useLedger();
  const bills = monthBills(ledger, from, to);
  const month = monthName(from);

  const text = (b: MonthBill): string =>
    [
      `${ledger.shop.name}, ${month} ka bill`,
      `${b.customer.name}${b.customer.aliases[0] ? ` (${b.customer.aliases[0]})` : ''}`,
      ...b.entries
        .slice()
        .reverse()
        .filter((e) => e.type === 'payment' || udhaarPaise(e) > 0)
        .map((e) => (e.type === 'payment' ? `${shortDate(e.date)}: ${rupees(e.totalPaise)} jama` : `${shortDate(e.date)}: ${itemsLine(e) || 'Saaman'}, ${rupees(udhaarPaise(e))} udhaar`)),
      `Pichla ${rupees(b.openingPaise)}, saaman ${rupees(b.purchasesPaise)}, diye ${rupees(b.paidPaise)}, baaki ${rupees(b.duePaise)}.`,
      'Dhanyavaad!',
    ].join('\n');

  const spoken = (b: MonthBill): string =>
    `${ledger.shop.nameHi}, ${monthNameHi(from)} का बिल। ${b.customer.nameHi}। पिछला ${hindiRupees(b.openingPaise)}, सामान ${hindiRupees(b.purchasesPaise)}, दिए ${hindiRupees(b.paidPaise)}, बाकी ${hindiRupees(b.duePaise)}।`;

  return (
    <>
      <button className="back" onClick={() => nav.go({ screen: 'bahi' })}>
        <ChevronLeft size={18} /> Bahi khata
      </button>
      <div className="page-head">
        <div>
          <p className="eyebrow">Mahine ka bill</p>
          <h1>{month} ke bill</h1>
          <p className="sub">
            {shortDate(from)} – {shortDate(to)} · {bills.length} customers ka baaki hai
          </p>
        </div>
      </div>
      <p className="note">Pichla baaki + is mahine ka udhaar − payments = baaki. Jo baaki rahega woh agle mahine ka pichla baaki banega.</p>

      {bills.length === 0 && <p className="empty">Is mahine kisi ka baaki nahi hai.</p>}
      <div className="card-grid">
      {bills.map((b) => (
        <section key={b.customer.id} className="card bill">
          <div className="row top">
            <div>
              <b>{b.customer.name}</b>
              <p className="small">{b.customer.aliases[0] ?? ''}</p>
            </div>
            <b className="amount-sm red">{rupees(b.duePaise)}</b>
          </div>
          <div className="four">
            <div>
              <span className="label">Pichla</span>
              <b>{rupees(b.openingPaise)}</b>
            </div>
            <div>
              <span className="label">Saaman</span>
              <b>{rupees(b.purchasesPaise)}</b>
            </div>
            <div>
              <span className="label">Diye</span>
              <b className="green">{rupees(b.paidPaise)}</b>
            </div>
            <div>
              <span className="label">Baaki</span>
              <b className="red">{rupees(b.duePaise)}</b>
            </div>
          </div>
          <div className="btn-row end">
            <button className="ghost-btn" onClick={() => voice.say(spoken(b))}>
              <PlayIcon size={14} /> Bill suniye
            </button>
            <a className="wa-btn" href={whatsappLink(b.customer.phone, text(b))} target="_blank" rel="noreferrer">
              <ChatIcon size={16} /> WhatsApp
            </a>
          </div>
        </section>
      ))}
      </div>
    </>
  );
}
