import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Dialog } from '../components/Dialog';

type Session = {
  id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
};

const format = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const deviceName = (ua: string) => {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Браузер';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : 'устройство';
  return `${browser} · ${os}`;
};

export const SessionsPanel: React.FC<{ logoutError: string; onClose: () => void; onSignOut: () => Promise<void> }> = ({ logoutError, onClose, onSignOut }) => {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ sessions: Session[] }>('/auth/sessions');
      setSessions(data.sessions);
      setError(null);
    } catch {
      setError('Не удалось получить список сессий');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const revoke = async (id: string) => {
    setBusy(id);
    try {
      await api(`/auth/sessions/${id}`, { method: 'DELETE' });
      await load();
    } catch {
      setError('Не удалось завершить сессию');
    } finally {
      setBusy(null);
    }
  };

  const revokeOthers = async () => {
    setBusy('others');
    try {
      await api('/auth/sessions/revoke-others', { method: 'POST' });
      await load();
    } catch {
      setError('Не удалось завершить остальные сессии');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog title="Активные сессии" onClose={onClose}>
        {logoutError && <p role="alert" className="error-box">{logoutError}</p>}

        <div className="max-h-[60vh] overflow-auto px-6 py-4">
          {error && <p role="alert" className="error-box">{error} <button className="text-button" onClick={load}>Повторить</button></p>}

          {sessions === null && !error && <p role="status" className="muted">Загружаем сессии…</p>}

          {sessions?.length === 0 && <p className="py-6 text-center text-[12.5px] text-stone-500">Активных сессий нет.</p>}

          <ul className="divide-y divide-stone-200">
            {sessions?.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] text-ink">
                    <span className="truncate">{deviceName(s.userAgent)}</span>
                    {s.current && <span className="rounded-[2px] bg-emerald-50 px-1.5 py-0.5 text-[10.5px] text-emerald-800">это устройство</span>}
                  </div>
                  <div className="mt-1 text-[11.5px] text-stone-500">
                    IP {s.ip} · вход {format(s.createdAt)} · активность {format(s.lastUsedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => s.current ? onSignOut() : revoke(s.id)}
                  className="shrink-0 rounded-[2px] border border-stone-300 px-2.5 py-1 text-[11.5px] text-stone-700 transition-colors hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50"
                >
                  {s.current ? 'Выйти' : busy === s.id ? '…' : 'Завершить'}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-stone-200 px-6 py-4">
          <button
            type="button"
            onClick={revokeOthers}
            disabled={busy !== null || !sessions || sessions.length < 2}
            className="rounded-[2px] border border-stone-300 px-3 py-2 text-[12.5px] text-stone-700 transition-colors hover:bg-stone-100 disabled:opacity-40"
          >
            Завершить другие сессии
          </button>
          <button type="button" onClick={onClose} className="rounded-[2px] bg-stone-900 px-4 py-2 text-[12.5px] font-medium text-stone-50 hover:bg-black">
            Готово
          </button>
        </div>
    </Dialog>
  );
};
