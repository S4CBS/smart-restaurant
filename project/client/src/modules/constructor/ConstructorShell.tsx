import { useEffect, useState, type MutableRefObject } from 'react';
import { api } from '../../auth/api';
import { useAuth } from '../../auth/AuthContext';
import { FloorPlanSVG } from '../../components/FloorPlanSVG';
import { errorMessage, useLiveEvents } from '../../restaurant';
import { Editor } from './ConstructorView';
import type { MockFloor } from '../../../../shared/floor-plan';

export interface Draft { floors: MockFloor[]; version: number; revision: number; locked?: boolean }

export type LeaveEditor = MutableRefObject<(() => Promise<boolean>) | null>;

export function ConstructorView({ leaveEditor }: { leaveEditor: LeaveEditor }) {
  const { user } = useAuth();
  const { layout } = useLiveEvents();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [floorId, setFloorId] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (editing) return;
    let current = true;
    api<Draft>('/v1/layout/draft').then(value => {
      if (current) { setDraft(value); setError(''); }
    }).catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; };
  }, [layout, editing, reload]);

  useEffect(() => {
    if (editing || !draft?.locked) return;
    const timer = window.setInterval(() => setReload(value => value + 1), 15_000);
    return () => window.clearInterval(timer);
  }, [editing, draft?.locked]);

  async function begin() {
    if (busy) return;
    leaveEditor.current = async () => false;
    setBusy(true);
    setError('');
    let acquired = false;
    try {
      await api('/v1/layout/lock', { method: 'PUT' });
      acquired = true;
      setDraft(await api<Draft>('/v1/layout/draft'));
      setEditing(true);
    } catch (cause) {
      try {
        if (acquired) await api('/v1/layout/lock', { method: 'DELETE' });
        setError(errorMessage(cause));
      } catch (releaseError) {
        setError(errorMessage(cause) + ' ' + errorMessage(releaseError));
      }
      leaveEditor.current = null;
    } finally { setBusy(false); }
  }

  async function takeover() {
    if (busy) return;
    leaveEditor.current = async () => false;
    setBusy(true);
    setError('');
    try {
      await api('/v1/layout/lock/takeover', { method: 'POST' });
      setDraft(await api<Draft>('/v1/layout/draft'));
      setEditing(true);
    } catch (cause) {
      setError(errorMessage(cause));
      leaveEditor.current = null;
    } finally { setBusy(false); }
  }

  if (editing && draft) return <Editor draft={draft} leaveEditor={leaveEditor} onExit={() => setEditing(false)} />;
  const floor = draft?.floors.find(item => item.id === floorId) ?? draft?.floors[0];
  return <section className="staff-page">
    <header className="staff-heading">
      <div><h1>Конструктор зала</h1><p className="muted">{draft?.locked ? 'Другой сотрудник редактирует схему.' : 'Схема, этажи и ревизии планировки.'}</p></div>
      <div className="action-group">
        <button className="button button-primary" disabled={busy || draft?.locked} onClick={() => void begin()}>Редактировать схему</button>
        {draft?.locked && user?.role === 'admin' && (
          <button className="button button-outline" disabled={busy} onClick={() => void takeover()}>Перехватить блокировку</button>
        )}
      </div>
    </header>
    {error && <p className="error-box" role="alert">{error} <button className="text-button" onClick={() => setReload(value => value + 1)}>Повторить</button></p>}
    {draft && floor && <div className="surface plan-card">
      <div className="section-heading"><h2>Просмотр схемы</h2>
        <div className="segmented" aria-label="Этаж для просмотра">{draft.floors.map(item =>
          <button key={item.id} aria-pressed={floor.id === item.id} onClick={() => setFloorId(item.id)}>{item.name}</button>)}</div>
      </div>
      <div className="plan-viewport"><FloorPlanSVG floor={floor} mode="preview" /></div>
    </div>}
  </section>;
}
