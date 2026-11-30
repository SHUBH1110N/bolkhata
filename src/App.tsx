import { useEffect, useState } from 'react';
import { BillsScreen } from './screens/Bills.tsx';
import { BahiScreen } from './screens/Bahi.tsx';
import { CustomersScreen } from './screens/Customers.tsx';
import { HomeScreen } from './screens/Home.tsx';
import { KhataScreen } from './screens/Khata.tsx';
import { loadLedger, useLedger, useReady } from './store.ts';
import { DeleteConfirm, EntryForm } from './ui/EntryForm.tsx';
import { BookIcon, HomeIcon, MicIcon, UsersIcon } from './ui/icons.tsx';
import { VoiceSheet } from './ui/VoiceSheet.tsx';
import type { View } from './voice/engine.ts';
import { fetchHealth, setNavigator, useVoice, voice } from './voice/session.ts';

export type Route = View;
export type Modal = null | { type: 'entry'; entryId?: string; customerId?: string } | { type: 'delete'; entryId: string };

export interface Nav {
  go: (route: Route) => void;
  open: (modal: Modal) => void;
}

/** Hold to talk. Pointer capture keeps the release event even if the finger slides off the button. */
export function holdToTalk() {
  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      void voice.pressStart();
    },
    onPointerUp: () => void voice.pressEnd(),
    onPointerCancel: () => void voice.pressEnd(),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

export function App() {
  const ready = useReady();
  const ledger = useLedger();
  const v = useVoice();
  const [route, setRoute] = useState<Route>({ screen: 'home' });
  const [modal, setModal] = useState<Modal>(null);
  const [demo, setDemo] = useState(false); // true when the server has no model key and typed sentences use the small rule parser
  const [noMic, setNoMic] = useState(false); // true when the server has no speech-to-text key

  useEffect(() => {
    void loadLedger();
    void fetchHealth().then((h) => {
      setDemo(h ? !h.llm : false);
      setNoMic(h ? !h.stt : false);
    });
  }, []);

  const go = (r: Route) => {
    setRoute(r);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => setNavigator(go), []);
  const nav: Nav = { go, open: setModal };

  if (!ready) return <div className="app loading">Khata khul raha hai…</div>;

  const onBahi = route.screen === 'bahi' || route.screen === 'bills';
  const onCustomers = route.screen === 'customers' || route.screen === 'khata';

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => go({ screen: 'home' })}>
          <span className="logo">b</span>
          <span>
            <strong>BolKhata</strong>
            <small>{ledger.shop.name}</small>
          </span>
        </button>
        {demo && <span className="tag">DEMO</span>}
        <button className={`bahi-btn ${onBahi ? 'on' : ''}`} onClick={() => go({ screen: 'bahi' })}>
          <BookIcon size={18} /> Bahi khata
        </button>
      </header>

      {/* Laptop and desktop only (see the last block of styles.css). On a phone the top bar and bottom bar do this job. */}
      <aside className="sidebar">
        <button className="brand" onClick={() => go({ screen: 'home' })}>
          <span className="logo">b</span>
          <span>
            <strong>BolKhata</strong>
            <small>{ledger.shop.name}</small>
          </span>
        </button>
        {demo && <span className="tag">DEMO</span>}
        <nav className="side-nav">
          <button className={route.screen === 'home' ? 'on' : ''} onClick={() => go({ screen: 'home' })}>
            <HomeIcon size={20} /> Home
          </button>
          <button className={onCustomers ? 'on' : ''} onClick={() => go({ screen: 'customers' })}>
            <UsersIcon size={20} /> Customers
          </button>
          <button className={onBahi ? 'on' : ''} onClick={() => go({ screen: 'bahi' })}>
            <BookIcon size={20} /> Bahi khata
          </button>
        </nav>
        <div className="side-mic">
          <button className={`mic ${v.phase === 'listening' ? 'live' : ''}`} aria-label="Mic daba ke boliye" {...holdToTalk()}>
            <MicIcon size={30} />
          </button>
          <p>
            <b>Daba ke rakhein, boliye</b>
            <span>Haan bole bina save nahi hoga.</span>
          </p>
        </div>
      </aside>

      <main className="content">
        {(demo || noMic) && (
          <p className="keys-note">
            <b>Demo mode: API keys are not set.</b> The screens, the demo buttons and typed sentences work{demo ? ' (a small rule-based reader stands in for the AI)' : ''}.
            {noMic ? ' The microphone needs SARVAM_API_KEY.' : ''}
            {demo ? ' Free speech needs OPENAI_API_KEY.' : ''} See .env.example. Full voice version: <a href="https://bolkhata.fly.dev">bolkhata.fly.dev</a>
          </p>
        )}
        {route.screen === 'home' && <HomeScreen nav={nav} />}
        {route.screen === 'customers' && <CustomersScreen nav={nav} />}
        {route.screen === 'khata' && <KhataScreen nav={nav} customerId={route.customerId} />}
        {route.screen === 'bahi' && <BahiScreen nav={nav} />}
        {route.screen === 'bills' && <BillsScreen nav={nav} from={route.from} to={route.to} />}
      </main>

      {v.open && <VoiceSheet />}
      {modal?.type === 'entry' && <EntryForm entryId={modal.entryId} customerId={modal.customerId} onClose={() => setModal(null)} />}
      {modal?.type === 'delete' && <DeleteConfirm entryId={modal.entryId} onClose={() => setModal(null)} />}

      <nav className="bottombar">
        <button className={route.screen === 'home' ? 'on' : ''} onClick={() => go({ screen: 'home' })}>
          <HomeIcon size={22} />
          Home
        </button>
        <button className={`mic ${v.phase === 'listening' ? 'live' : ''}`} aria-label="Mic daba ke boliye" {...holdToTalk()}>
          <MicIcon size={26} />
        </button>
        <button className={onCustomers ? 'on' : ''} onClick={() => go({ screen: 'customers' })}>
          <UsersIcon size={22} />
          Customers
        </button>
      </nav>
    </div>
  );
}
