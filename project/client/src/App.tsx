import { useState } from 'react';
import { ArrowLeft, ArrowRight, LogOut, Shield } from 'lucide-react';
import { ConstructorView } from './modules/constructor/ConstructorShell';
import { BookingView } from './modules/booking/BookingView';
import { ManagerView } from './modules/manager/ManagerView';
import { AdminView } from './modules/admin/AdminView';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { AuthScreen } from './auth/AuthScreen';
import { SessionsPanel } from './auth/SessionsPanel';
import './restaurant.css';

type Tab = 'booking' | 'manager' | 'constructor' | 'admin';
const labels: Record<Tab, string> = { booking: 'Бронирование', manager: 'Журнал зала', constructor: 'Конструктор', admin: 'Доступ и аудит' };
const permissions = new Map<string, Tab[]>([
  ['admin', ['booking', 'manager', 'constructor', 'admin']],
  ['constructor', ['booking', 'constructor']],
  ['manager', ['booking', 'manager', 'admin']],
]);

function Brand() {
  return <div className="brand">
    <span className="brand-mark" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 32 32" fill="none" stroke="currentColor">
        <circle cx="16" cy="16" r="13" strokeWidth="1.1" />
        <path d="M10 22V10l6 8 6-8v12M8 22h4m8 0h4" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    </span>
    <div><strong>Maison Lumière</strong><small>Ресторан на Патриарших</small></div>
  </div>;
}

function Shell() {
  const { user, ready, logout } = useAuth();
  const [tab, setTab] = useState<Tab>('booking');
  const [signIn, setSignIn] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const tabs: Tab[] = permissions.get(user?.role ?? '') ?? ['booking'];
  const current = tabs.includes(tab) ? tab : 'booking';
  const showAuth = ready && !user && signIn;

  function signOut() {
    setTab('booking');
    setSignIn(false);
    void logout();
  }

  return <>
    <div className="restaurant-shell" hidden={showAuth}>
      <a href="#main" className="skip-link">Перейти к содержимому</a>
      <header className="site-header">
        <div className="shell-wrap header-content">
          <button type="button" className="brand-button" onClick={() => setTab('booking')}><Brand /></button>
          {tabs.length > 1 && <nav aria-label="Разделы ресторана" className="site-nav">
            {tabs.map(section => <button key={section} aria-current={current === section ? 'page' : undefined} onClick={() => setTab(section)}>{labels[section]}</button>)}
          </nav>}
          <div className="account-actions">
            {user ? <>
              <span className="account-name">{user.name}</span>
              <button className="icon-button" aria-label="Сессии" title="Сессии" onClick={() => setSessionsOpen(true)}><Shield size={17} /></button>
              <button className="icon-button" aria-label="Выйти" title="Выйти" onClick={signOut}><LogOut size={17} /></button>
            </> : <button className="button button-outline" onClick={() => setSignIn(true)}>Войти <ArrowRight size={16} /></button>}
          </div>
        </div>
      </header>
      <main id="main" className="shell-wrap shell-main">
        {current === 'booking' && <BookingView onSignIn={() => setSignIn(true)} />}
        {current === 'manager' && <ManagerView />}
        {current === 'constructor' && <ConstructorView />}
        {current === 'admin' && <AdminView />}
      </main>
      <footer className="site-footer"><div className="shell-wrap"><span>Maison Lumière</span><span>Малая Бронная, 4 · Москва</span></div></footer>
      {user && <SessionsPanel open={sessionsOpen} onClose={() => setSessionsOpen(false)} />}
    </div>
    {showAuth && <>
      <button className="button button-outline auth-back" onClick={() => setSignIn(false)}><ArrowLeft size={17} /> К бронированию</button>
      <AuthScreen />
    </>}
  </>;
}

export default function App() {
  return <AuthProvider><Shell /></AuthProvider>;
}
