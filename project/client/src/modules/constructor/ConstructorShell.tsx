import { useEffect, useState } from 'react';
import { api } from '../../auth/api';
import { FloorPlanSVG } from '../../components/FloorPlanSVG';
import { errorMessage, useLiveEvents } from '../../restaurant';
import { Editor } from './ConstructorView';
import type { MockFloor } from '../../../../shared/floor-plan';

export interface Draft { floors: MockFloor[]; version: number; revision: number; locked?: boolean }

export function ConstructorView() {
  const { layout } = useLiveEvents();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (editing) return;
    let current = true;
    api<Draft>('/v1/layout/draft').then(value => {
      if (current) { setDraft(value); setError(''); }
    }).catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; };
  }, [layout, editing]);

  async function begin() {
    setBusy(true);
    setError('');
    try {
      await api('/v1/layout/lock', { method: 'PUT' });
      setDraft(await api<Draft>('/v1/layout/draft'));
      setEditing(true);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  if (editing && draft) return <Editor draft={draft} onExit={() => setEditing(false)} />;
  return <section className="staff-page">
    <header className="staff-heading">
      <div><h1>Конструктор зала</h1><p className="muted">{draft?.locked ? 'Другой сотрудник редактирует схему.' : 'Схема, этажи и ревизии планировки.'}</p></div>
      <button className="button button-primary" disabled={busy} onClick={() => void begin()}>Редактировать схему</button>
    </header>
    {error && <p className="error-box" role="alert">{error}</p>}
    {draft && <div className="surface plan-card"><FloorPlanSVG floor={draft.floors[0]} mode="booking" /></div>}
  </section>;
}
