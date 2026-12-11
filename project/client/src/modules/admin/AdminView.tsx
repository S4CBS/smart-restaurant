import { useEffect, useState } from 'react';
import { api } from '../../auth/api';
import { useAuth } from '../../auth/AuthContext';
import { errorMessage, visitDate } from '../../restaurant';

const roles = { guest: 'Гость', manager: 'Менеджер', constructor: 'Конструктор', admin: 'Администратор' };
type Role = keyof typeof roles;
interface Account { id: string; name: string; email: string; role: Role; isBlocked: boolean; _count: { reservations: number } }
interface Audit { id: string; action: string; entityType: string; entityId: string; payload?: { error?: string; comment?: string } | null; createdAt: string; user: { name: string } | null }
const auditLabel: Record<string, string> = {
  PUBLISH_LAYOUT: 'Публикация планировки', UPDATE_USER: 'Изменение прав пользователя', CREATE_RESERVATION: 'Новая бронь',
  MOVE_RESERVATION: 'Перенос брони', RESERVATION_CANCELLED: 'Отмена брони', RESERVATION_NO_SHOW: 'Неявка',
  RESERVATION_SEATED: 'Посадка гостей', RESERVATION_COMPLETED: 'Визит завершён',
  BOOKING_EMAIL_FAILED: 'Ошибка отправки письма', TAKEOVER_LAYOUT_LOCK: 'Перехват блокировки схемы',
};

export function AdminView() {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [view, setView] = useState(user?.role === 'admin' ? 'users' : 'audit');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    const fetchData = view === 'users'
      ? api<Account[]>('/v1/admin/users').then(data => { if (current) setAccounts(data); })
      : api<Audit[]>('/v1/admin/audit').then(data => { if (current) setAudit(data); });
    fetchData.then(() => { if (current) setError(''); }).catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; };
  }, [view, revision]);

  async function update(account: Account, body: { role?: Role; isBlocked?: boolean }) {
    setBusy(account.id);
    setError('');
    try {
      await api('/v1/admin/users/' + account.id, { method: 'PATCH', body });
      setRevision(value => value + 1);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(''); }
  }

  return <section className="staff-page">
    <header className="staff-heading"><div><h1>{user?.role === 'admin' ? 'Администрирование' : 'Журнал действий'}</h1>
      <p className="muted">Права доступа и история операций ресторана.</p></div></header>
    <div className="surface staff-card">
      {user?.role === 'admin' && <div className="segmented mb-4">
        <button aria-pressed={view === 'users'} onClick={() => setView('users')}>Пользователи</button>
        <button aria-pressed={view === 'audit'} onClick={() => setView('audit')}>Журнал действий</button>
      </div>}
      {error && <p role="alert" className="error-box">{error}</p>}
      {view === 'users' ? accounts.map(account => <article className="reservation-row" key={account.id}>
        <div><strong>{account.name}</strong><p>{account.email}</p></div>
        <span className={'status-pill' + (account._count.reservations >= 3 ? ' is-late' : '')}>
          Неявок: {account._count.reservations}{account._count.reservations >= 3 ? ' · порог ≥ 3' : ''}
        </span>
        <select aria-label={'Роль: ' + account.email} value={account.role} disabled={account.id === user?.id || Boolean(busy)}
          onChange={event => void update(account, { role: event.target.value as Role })}>
          {Object.entries(roles).map(([role, label]) => <option key={role} value={role}>{label}</option>)}
        </select>
        <button className="button button-outline" disabled={account.id === user?.id || Boolean(busy)}
          onClick={() => void update(account, { isBlocked: !account.isBlocked })}>{account.isBlocked ? 'Разблокировать' : 'Заблокировать'}</button>
      </article>) : audit.map(item => <article className="reservation-row" key={item.id}>
        <div>
          <strong>{auditLabel[item.action] ?? item.action}</strong>
          <p>{item.user?.name ?? 'Система'} · {item.entityId?.slice(0, 8)}{item.payload?.error ? ' · ' + item.payload.error : ''}</p>
        </div>
        <span>{visitDate(item.createdAt)}</span>
      </article>)}
      {!(view === 'users' ? accounts : audit).length && <p className="muted">Записей пока нет.</p>}
    </div>
  </section>;
}
