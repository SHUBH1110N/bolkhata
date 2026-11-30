import { useState } from 'react';
import { shortDate } from '../ledger/dates.ts';
import { balancePaise, findCustomer, itemsLine, monthBills, rupees } from '../ledger/ledger.ts';
import { type Ledger, WALKIN_ID } from '../ledger/types.ts';
import { whatsappLink } from '../screens/Customers.tsx';
import { useLedger } from '../store.ts';
import type { Card, Draft } from '../voice/engine.ts';
import { useVoice, voice } from '../voice/session.ts';
import { holdToTalk } from '../App.tsx';
import { ChatIcon, CheckIcon, CloseIcon, MicIcon, PlayIcon, SendIcon } from './icons.tsx';

const STATUS = { idle: 'Mic daba ke boliye', listening: 'Sun raha hoon…', thinking: 'Samajh raha hoon…', speaking: 'Bol raha hoon…' } as const;

/** The panel that slides up while talking: what was heard, what the app says back, and the draft waiting for "haan". */
export function VoiceSheet() {
  const v = useVoice();
  const ledger = useLedger();
  const [typed, setTyped] = useState('');
  const waiting = v.pending?.kind === 'confirm' || v.pending?.kind === 'new_customer';
  // The yes button says what yes will do, so "haan" on a delete is never mistaken for a save.
  const op = v.pending?.kind === 'confirm' ? v.pending.draft.op : null;
  const yesLabel =
    v.pending?.kind === 'new_customer' ? 'Haan, jod do' : op === 'delete' ? 'Haan, hata do' : op === 'edit' ? 'Haan, badal do' : op === 'send_bills' ? 'Haan, bhejo' : op === 'phone' ? 'Haan, save karo' : 'Haan, likh do';

  return (
    <div className="sheet-wrap" onClick={() => voice.close()}>
      <section className="sheet" onClick={(e) => e.stopPropagation()} aria-live="polite">
        <div className="sheet-head">
          <span className={`pulse ${v.phase}`} />
          <b>{STATUS[v.phase]}</b>
          <button className="icon-btn" aria-label="Band karein" onClick={() => voice.close()}>
            <CloseIcon size={20} />
          </button>
        </div>

        {v.heard && (
          <p className="heard">
            <span className="label">Aapne kaha</span>
            {v.heard}
          </p>
        )}
        {v.error && <p className="error">{v.error}</p>}
        {v.reply && <p className="reply">{v.reply.text}</p>}
        {v.card && <CardView card={v.card} ledger={ledger} />}

        {waiting && (
          <div className="yesno">
            <button className="no" onClick={() => voice.deny()}>
              Nahi
            </button>
            <button className={`yes ${op === 'delete' ? 'danger' : ''}`} onClick={() => voice.confirm()}>
              <CheckIcon size={18} /> {yesLabel}
            </button>
          </div>
        )}

        {!v.reply && !v.error && v.phase === 'idle' && (
          <p className="hint">
            Neeche mic daba ke rakhiye aur boliye, jaise:
            <br />
            “Sharma ji 2 number block waale, 500 ka saaman, 200 diye, baaki udhaar.”
          </p>
        )}

        <form
          className="type-row"
          onSubmit={(e) => {
            e.preventDefault();
            voice.sendText(typed);
            setTyped('');
          }}
        >
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Ya yahan likh ke bhejiye" aria-label="Likh ke bhejiye" />
          <button className="icon-btn solid" aria-label="Bhejein" disabled={!typed.trim()}>
            <SendIcon size={18} />
          </button>
        </form>

        {/* Laptop and desktop only. On a phone the bottom bar's mic stays on top of this sheet. */}
        <div className="sheet-mic">
          <button className={`mic ${v.phase === 'listening' ? 'live' : ''}`} aria-label="Mic daba ke boliye" {...holdToTalk()}>
            <MicIcon size={26} />
          </button>
          <span>Mic daba ke rakhein aur boliye</span>
        </div>
      </section>
    </div>
  );
}

function CardView({ card, ledger }: { card: Card; ledger: Ledger }) {
  switch (card.type) {
    case 'draft':
      return <DraftCard draft={card.draft} ledger={ledger} />;
    case 'choices':
      return (
        <div className="choices">
          {card.options.map((o) => (
            <button key={o.id} className="choice" onClick={() => voice.choose(o.id)}>
              <b>{o.label}</b>
              <span>{o.sub}</span>
            </button>
          ))}
          {card.allowNew && (
            <button className="choice new" onClick={() => voice.chooseNew()}>
              <b>Naya customer</b>
              <span>Naya khata kholein</span>
            </button>
          )}
        </div>
      );
    case 'list':
      return (
        <div className="mini-card">
          <p className="label">{card.title}</p>
          {card.rows.map((r, i) => (
            <div key={i} className="row">
              <span className="who">
                <b>{r.label}</b>
                {r.sub && <span>{r.sub}</span>}
              </span>
              <b className={r.tone ?? ''}>{r.value}</b>
            </div>
          ))}
        </div>
      );
    case 'statement': {
      const c = ledger.customers.find((x) => x.id === card.customerId);
      return (
        <div className="mini-card">
          <p className="label">{card.title}</p>
          <pre>{card.text}</pre>
          <div className="btn-row">
            <button className="ghost-btn" onClick={() => voice.say(card.speak)}>
              <PlayIcon size={14} /> Suniye
            </button>
            <a className="wa-btn" href={whatsappLink(c?.phone ?? null, card.text)} target="_blank" rel="noreferrer">
              <ChatIcon size={16} /> WhatsApp pe bhejein
            </a>
          </div>
        </div>
      );
    }
    case 'saved':
      return (
        <p className="saved">
          <CheckIcon size={18} /> Khata update ho gaya
        </p>
      );
  }
}

function DraftCard({ draft, ledger }: { draft: Draft; ledger: Ledger }) {
  const name = (id: string) => {
    const c = findCustomer(ledger, id);
    return c ? { name: c.name, alias: c.aliases[0] ?? '' } : { name: 'Customer', alias: '' };
  };
  const head = (id: string, tag: string) => (
    <div className="row top">
      <div>
        <b>{name(id).name}</b>
        <p className="small">{name(id).alias}</p>
      </div>
      <span className="draft-tag">{tag}</span>
    </div>
  );

  switch (draft.op) {
    case 'bill': {
      const udhaar = draft.totalPaise - draft.paidPaise;
      const before = balancePaise(ledger, draft.customerId);
      return (
        <div className="mini-card draft">
          {head(draft.customerId, 'Naya bill')}
          {draft.items.length > 0 && <p className="items">{itemsLine(draft)}</p>}
          <div className="three">
            <div>
              <span className="label">Bill</span>
              <b>{rupees(draft.totalPaise)}</b>
            </div>
            <div>
              <span className="label">Diya{draft.paidPaise > 0 && draft.mode ? ` · ${draft.mode.toUpperCase()}` : ''}</span>
              <b className="green">{rupees(draft.paidPaise)}</b>
            </div>
            <div>
              <span className="label">Udhaar</span>
              <b className={udhaar > 0 ? 'red' : ''}>{rupees(udhaar)}</b>
            </div>
          </div>
          {draft.rateTotalPaise != null && draft.rateTotalPaise !== draft.totalPaise && <p className="warn">Rate list se {rupees(draft.rateTotalPaise)} banta hai, aapne {rupees(draft.totalPaise)} bola.</p>}
          {draft.customerId !== WALKIN_ID && (
            <p className="small">
              Kul baaki {rupees(before)} → <b>{rupees(before + udhaar)}</b>
            </p>
          )}
        </div>
      );
    }
    case 'return': {
      const before = balancePaise(ledger, draft.customerId);
      return (
        <div className="mini-card draft">
          {head(draft.customerId, 'Saaman wapas')}
          <p className="items">{itemsLine(draft) || 'Saaman'}</p>
          <div className="three">
            <div>
              <span className="label">Kam hoga</span>
              <b className="green">{rupees(draft.amountPaise)}</b>
            </div>
            <div>
              <span className="label">Pehle baaki</span>
              <b>{rupees(before)}</b>
            </div>
            <div>
              <span className="label">Ab baaki</span>
              <b className={before - draft.amountPaise > 0 ? 'red' : ''}>{rupees(before - draft.amountPaise)}</b>
            </div>
          </div>
        </div>
      );
    }
    case 'payment': {
      const before = balancePaise(ledger, draft.customerId);
      return (
        <div className="mini-card draft">
          {head(draft.customerId, 'Payment')}
          <div className="three">
            <div>
              <span className="label">Mile · {(draft.mode ?? 'cash').toUpperCase()}</span>
              <b className="green">{rupees(draft.amountPaise)}</b>
            </div>
            <div>
              <span className="label">Pehle baaki</span>
              <b>{rupees(before)}</b>
            </div>
            <div>
              <span className="label">Ab baaki</span>
              <b className={before - draft.amountPaise > 0 ? 'red' : ''}>{rupees(before - draft.amountPaise)}</b>
            </div>
          </div>
        </div>
      );
    }
    case 'edit':
    case 'delete': {
      const e = ledger.entries.find((x) => x.id === draft.entryId);
      if (!e) return null;
      const patch = draft.op === 'edit' ? draft.patch : {};
      const total = patch.totalPaise ?? e.totalPaise;
      const paid = e.type === 'payment' ? total : (patch.paidPaise ?? e.paidPaise);
      return (
        <div className="mini-card draft">
          {head(patch.customerId ?? e.customerId, draft.op === 'delete' ? 'Hatana hai' : 'Badalna hai')}
          <p className="items">
            {shortDate(e.date)} · {e.type === 'payment' ? 'Udhaar ki payment' : itemsLine(e) || 'Bill'}
          </p>
          <div className="three">
            <div>
              <span className="label">Pehle</span>
              <b className={draft.op === 'delete' ? 'strike' : ''}>{rupees(e.totalPaise)}</b>
            </div>
            {draft.op === 'edit' && (
              <>
                <div>
                  <span className="label">Ab</span>
                  <b>{rupees(total)}</b>
                </div>
                {e.type === 'bill' && (
                  <div>
                    <span className="label">Udhaar</span>
                    <b className="red">{rupees(total - paid)}</b>
                  </div>
                )}
              </>
            )}
          </div>
          {patch.customerId && patch.customerId !== e.customerId && <p className="small">{name(e.customerId).name} ({name(e.customerId).alias}) ke khate se hatega.</p>}
        </div>
      );
    }
    case 'phone':
      return (
        <div className="mini-card draft">
          {head(draft.customerId, 'Phone number')}
          <p className="items">+91 {draft.phone.slice(0, 5)} {draft.phone.slice(5)}</p>
        </div>
      );
    case 'send_bills': {
      const bills = monthBills(ledger, draft.from, draft.to);
      return (
        <div className="mini-card draft">
          <p className="label">
            {shortDate(draft.from)} – {shortDate(draft.to)} ke bill
          </p>
          {bills.map((b) => (
            <div key={b.customer.id} className="row">
              <span className="who">
                <b>{b.customer.name}</b>
                <span>{b.customer.aliases[0] ?? ''}</span>
              </span>
              <b className="red">{rupees(b.duePaise)}</b>
            </div>
          ))}
        </div>
      );
    }
  }
}
