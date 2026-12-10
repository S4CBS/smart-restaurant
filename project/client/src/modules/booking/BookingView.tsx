import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, CalendarDays, Clock3, LayoutGrid, List, MapPin, Minus, Plus, Users } from 'lucide-react';
import { api, ApiError } from '../../auth/api';
import { useAuth } from '../../auth/AuthContext';
import { FloorPlanSVG } from '../../components/FloorPlanSVG';
import { Dialog } from '../../components/Dialog';
import { guestMayCancel } from '../../../../shared/visit-rules';
import type { MockFloor, MockTable } from '../../../../shared/floor-plan';
import { errorMessage, seatCount, localDate, localTime, statusLabel, useLiveEvents, visitDate, visitSlot, type Availability, type Reservation } from '../../restaurant';

const availabilityLabel: Record<Availability, string> = { available: 'Свободен', occupied: 'Занят', not_suitable: 'Не подходит', disabled: 'Недоступен' };
const displayFloor = (name: string) => name.split('—')[0].trim();

export function BookingView({ onSignIn }: { onSignIn: () => void }) {
  const { user } = useAuth();
  const updates = useLiveEvents();
  const [floors, setFloors] = useState<MockFloor[]>([]);
  const [activeFloor, setActiveFloor] = useState('');
  const [date, setDate] = useState(() => localDate(Date.now() + 24 * 60 * 60_000));
  const [time, setTime] = useState('19:00');
  const [duration, setDuration] = useState(120);
  const [guests, setGuests] = useState(2);
  const [availability, setAvailability] = useState<Record<string, Availability>>({});
  const [availabilityKey, setAvailabilityKey] = useState('');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [personal, setPersonal] = useState(false);
  const [past, setPast] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [zoom, setZoom] = useState(1);
  const [hold, setHold] = useState<{ id: string; expiresAt: string; tableNumber: string; startTime: string; guests: number } | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [unconfirmedResponse, setUnconfirmedResponse] = useState(false);
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [confirmation, setConfirmation] = useState<Reservation | null>(null);
  const [cancel, setCancel] = useState<Reservation | null>(null);
  const [busy, setBusy] = useState(false);
  const [layoutError, setLayoutError] = useState('');
  const [slotError, setSlotError] = useState('');
  const [actionError, setActionError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const floor = floors.find(item => item.id === activeFloor) ?? floors[0];
  const tables = floor?.zones.flatMap(zone => zone.tables) ?? [];
  const selected = tables.find(table => table.id === selectedId);
  const selectedZone = floor?.zones.find(zone => zone.id === selected?.zoneId);
  const slot = date && time ? visitSlot(date, time, duration) : null;
  const query = slot ? new URLSearchParams({ ...slot, guests: String(guests) }).toString() : '';
  const shownAvailability = availabilityKey === query ? availability : {};

  useEffect(() => {
    let current = true;
    api<MockFloor[]>('/v1/layout/floors', { auth: false }).then(data => {
      if (current) { setFloors(data); setLayoutError(''); }
    }).catch(error => { if (current) setLayoutError(errorMessage(error)); });
    return () => { current = false; };
  }, [updates.layout, refresh]);

  useEffect(() => {
    if (!query) return;
    let current = true;
    const update = () => api<Record<string, Availability>>('/v1/booking/availability?' + query, { auth: false }).then(data => {
      if (current) { setAvailability(data); setAvailabilityKey(query); setSlotError(''); }
    }).catch(error => {
      if (current) { setAvailabilityKey(''); setSlotError(errorMessage(error)); }
    });
    void update();
    const timer = window.setInterval(update, 15_000);
    return () => { current = false; window.clearInterval(timer); };
  }, [query, updates.bookings, refresh]);

  useEffect(() => {
    if (user?.role !== 'guest') return;
    let current = true;
    api<Reservation[]>('/v1/booking/reservations').then(data => { if (current) setReservations(data); })
      .catch(error => { if (current) setActionError(errorMessage(error)); });
    return () => { current = false; };
  }, [user, updates.bookings, refresh]);

  useEffect(() => {
    if (!hold) return;
    const update = () => setRemaining(Math.max(0, Math.ceil((+new Date(hold.expiresAt) - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [hold]);

  function selectTable(table: MockTable) {
    setSelectedId(table.id);
    setActionError('');
  }

  async function beginBooking() {
    if (!selected || !slot || busy) return;
    if (!user) { onSignIn(); return; }
    setActionError('');
    setBusy(true);
    try {
      const result = await api<{ id: string; expiresAt: string }>('/v1/booking/holds', { method: 'POST', body: { ...slot, tableId: selected.id, guests } });
      setHold({ ...result, tableNumber: String(selected.number), startTime: slot.startTime, guests });
      setUnconfirmedResponse(false);
    } catch (error) {
      setActionError(errorMessage(error));
      setRefresh(value => value + 1);
    } finally { setBusy(false); }
  }

  async function closeHold() {
    if (!hold || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await api('/v1/booking/holds/' + hold.id, { method: 'DELETE' });
      setHold(null);
      setRefresh(value => value + 1);
    } catch (error) { setActionError(errorMessage(error)); } finally { setBusy(false); }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!hold || busy) return;
    setActionError('');
    setBusy(true);
    try {
      const result = await api<Reservation>('/v1/booking/reservations', { method: 'POST', body: { holdId: hold.id, guestPhone: phone, comment } });
      setHold(null);
      setConfirmation(result);
      setComment('');
      setRefresh(value => value + 1);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'HOLD_EXPIRED') {
        setHold(null);
        setRefresh(value => value + 1);
      }
      if (!(error instanceof ApiError) || error.status >= 500) {
        setUnconfirmedResponse(true);
        setActionError('Не удалось получить подтверждение. Повторите запрос, чтобы проверить бронь.');
      } else {
        setUnconfirmedResponse(false);
        setActionError(errorMessage(error));
      }
    } finally { setBusy(false); }
  }

  async function cancelVisit() {
    if (!cancel || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await api('/v1/booking/reservations/' + cancel.id + '/status', { method: 'PATCH', body: { status: 'cancelled' } });
      setCancel(null);
      setRefresh(value => value + 1);
    } catch (error) { setActionError(errorMessage(error)); } finally { setBusy(false); }
  }

  const availableCount = tables.filter(table => shownAvailability[table.id] === 'available').length;
  const showPersonal = personal && user?.role === 'guest';
  useEffect(() => {
    if (!showPersonal) return;
    const tick = () => setNow(Date.now());
    tick();
    window.addEventListener('focus', tick);
    const timer = window.setInterval(tick, 1000);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, [showPersonal]);
  const personalItems = reservations.filter(item => {
    const upcoming = ['confirmed', 'seated'].includes(item.status) && +new Date(item.endTime) > now;
    return past ? !upcoming : upcoming;
  }).sort((a, b) => past ? b.startTime.localeCompare(a.startTime) : a.startTime.localeCompare(b.startTime));

  return (
    <section aria-labelledby="booking-heading">
      <header className="booking-hero">
        <div>
          <div className="hero-location"><MapPin size={15} aria-hidden="true" /> Малая Бронная, 4 · Москва</div>
          <h1 id="booking-heading">Бронирование столика</h1>
          <p>Выберите время визита и стол на схеме ресторана.</p>
        </div>
        {user?.role === 'guest' && <button className="button button-outline" onClick={() => setPersonal(!personal)}>
          {showPersonal ? 'Вернуться к схеме' : 'Мои брони'} <ArrowRight size={17} aria-hidden="true" />
        </button>}
      </header>

      {showPersonal ? (
        <div className="surface personal-bookings">
          <div className="section-heading"><h2>Мои брони</h2><div className="segmented" role="group" aria-label="Фильтр личных броней">
            <button aria-pressed={!past} onClick={() => setPast(false)}>Предстоящие</button>
            <button aria-pressed={past} onClick={() => setPast(true)}>История</button>
          </div></div>
          {actionError && !cancel && <p role="alert" className="error-box">{actionError}</p>}
          {personalItems.length === 0 && <p className="muted">Здесь пока нет бронирований.</p>}
          {personalItems.map(item => <article key={item.id} className="reservation-row">
            <div><strong>Стол {item.tableNumber} · {item.guestsCount} чел.</strong><p>{visitDate(item.startTime)} — {localTime(item.endTime)}</p></div>
            <span className="status-pill">{statusLabel[item.status]}</span>
            {item.status === 'confirmed' && !past && (guestMayCancel(item.startTime, now)
              ? <button className="button button-outline" onClick={() => { setActionError(''); setCancel(item); }}>Отменить</button>
              : <span className="muted">Для отмены свяжитесь с рестораном.</span>)}
          </article>)}
        </div>
      ) : (
        <>
          <div className="surface visit-controls" aria-label="Параметры визита">
            <label><span><CalendarDays size={16} aria-hidden="true" /> Дата</span><input type="date" min={localDate()} value={date} onChange={event => { setDate(event.target.value); setSelectedId(''); }} /></label>
            <label><span><Clock3 size={16} aria-hidden="true" /> Время в Москве</span><input type="time" value={time} onChange={event => { setTime(event.target.value); setSelectedId(''); }} /></label>
            <label><span><Users size={16} aria-hidden="true" /> Гостей</span><select value={guests} onChange={event => { setGuests(+event.target.value); setSelectedId(''); }}>
              {Array.from({ length: 20 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
            </select></label>
            <label><span><Clock3 size={16} aria-hidden="true" /> Длительность</span><select value={duration} onChange={event => { setDuration(+event.target.value); setSelectedId(''); }}>
              {[60, 90, 120, 150, 180, 240].map(value => <option key={value} value={value}>{Math.floor(value / 60)} ч {value % 60 ? '30 мин' : ''}</option>)}
            </select></label>
          </div>
          {layoutError && <p className="error-box" role="alert">{layoutError} <button className="text-button" onClick={() => setRefresh(value => value + 1)}>Повторить</button></p>}
          {slotError && <p className="error-box" role="alert">{slotError}</p>}
          {!floor && !layoutError && <p role="status" className="muted">Загружаем схему зала…</p>}
          {floor && <div className="booking-workspace">
            <div className="surface plan-card">
              <div className="section-heading">
                <div><h2>Схема зала</h2><p aria-live="polite" className="muted">{availabilityKey === query && query ? 'Свободных столов: ' + availableCount : 'Выберите дату и время'}</p></div>
                <div className="segmented" role="group" aria-label="Вид зала">
                  <button aria-pressed={mode === 'map'} onClick={() => setMode('map')}><LayoutGrid size={15} aria-hidden="true" /> Схема</button>
                  <button aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List size={17} aria-hidden="true" /> Список</button>
                </div>
              </div>
              <div className="plan-toolbar">
                <div className="segmented" role="group" aria-label="Этаж">
                  {floors.map(item => <button key={item.id} aria-pressed={floor.id === item.id} onClick={() => { setActiveFloor(item.id); setSelectedId(''); setZoom(1); }}>
                    {displayFloor(item.name)}
                  </button>)}
                </div>
                {mode === 'map' && <div className="zoom-group">
                  <button className="icon-button" aria-label="Уменьшить масштаб" disabled={zoom <= 0.8} onClick={() => setZoom(value => Math.max(0.8, value - 0.2))}><Minus size={16} aria-hidden="true" /></button>
                  <button className="icon-button" aria-label="Увеличить масштаб" disabled={zoom >= 2} onClick={() => setZoom(value => Math.min(2, value + 0.2))}><Plus size={16} aria-hidden="true" /></button>
                </div>}
              </div>
              {mode === 'map' ? <div className="plan-viewport" tabIndex={0} aria-label="Прокручиваемая схема зала">
                <div style={{ width: `max(${Math.round(100 * zoom)}%, ${Math.round(520 * zoom)}px)` }}><FloorPlanSVG floor={floor} mode="booking" availabilityMap={shownAvailability} selectedTableId={selectedId} onTableClick={selectTable} /></div>
              </div> : <div className="table-list">
                {tables.map(table => {
                  const status = shownAvailability[table.id];
                  return <button key={table.id} className="table-row" aria-label={`Стол ${table.number}, ${seatCount(table.seats)}, ${status ? availabilityLabel[status] : 'Уточняем'}`} aria-pressed={selectedId === table.id} onClick={() => selectTable(table)}>
                    <strong>Стол {table.number}</strong><span>{seatCount(table.seats)}</span><span className={status ? 'state-' + status : 'muted'}>{status ? availabilityLabel[status] : 'Уточняем'}</span>
                  </button>;
                })}
              </div>}
              <ul className="plan-legend">{Object.entries(availabilityLabel).map(([key, label]) => <li key={key}><span className={'legend-dot state-' + key} />{label}</li>)}</ul>
            </div>

            <aside className="surface selection-card">
              <div className="selection-top">
                <span className="icon-tile"><Users size={24} aria-hidden="true" /></span>
                {selected && shownAvailability[selected.id] && (
                  <span className={'status-pill state-' + shownAvailability[selected.id]}>
                    {availabilityLabel[shownAvailability[selected.id]]}
                  </span>
                )}
              </div>
              <h2>{selected ? 'Стол ' + selected.number : 'Выберите стол'}</h2>
              {selected ? <>
                <p>{selectedZone?.name} · {seatCount(selected.seats)}</p>
                {selectedZone?.description && <p className="muted">{selectedZone.description}</p>}
                {selectedZone?.photoUrl && <img className="zone-image" src={selectedZone.photoUrl} alt={selectedZone.name} />}
                <dl><div><dt>Визит</dt><dd>{slot ? visitDate(slot.startTime) : 'Выберите время'}</dd></div><div><dt>Гостей</dt><dd>{guests}</dd></div></dl>
                <button className="button button-primary" disabled={shownAvailability[selected.id] !== 'available' || busy || Boolean(user && user.role !== 'guest')} onClick={() => void beginBooking()}>
                  {user ? 'Забронировать' : 'Войти и забронировать'} <ArrowRight size={17} aria-hidden="true" />
                </button>
                {user && user.role !== 'guest' && <p className="muted">Сотрудники оформляют брони в журнале зала.</p>}
              </> : <p className="muted">Нажмите на стол, чтобы узнать его расположение и вместимость.</p>}
              {actionError && !hold && <p role="alert" className="error-box">{actionError}</p>}
            </aside>
          </div>}
        </>
      )}

      {hold && <Dialog title={'Бронирование · стол ' + hold.tableNumber} onClose={closeHold}>
        {!unconfirmedResponse && <p className="muted">{remaining ? 'Стол удерживается ещё ' + Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0') : 'Время удержания истекло.'}</p>}
        <form className="stack-form" onSubmit={confirm}>
          <div className="reservation-summary">{visitDate(hold.startTime)} · {hold.guests} чел.</div>
          <label>Телефон для связи<input type="tel" autoComplete="tel" required minLength={8} maxLength={30} value={phone} readOnly={unconfirmedResponse || busy} onChange={event => setPhone(event.target.value)} /></label>
          <label>Пожелания<textarea maxLength={1000} rows={3} value={comment} readOnly={unconfirmedResponse || busy} onChange={event => setComment(event.target.value)} /></label>
          {actionError && <p role="alert" className="error-box">{actionError}</p>}
          {remaining > 0 || unconfirmedResponse
            ? <button className="button button-primary" disabled={busy}>{unconfirmedResponse ? 'Проверить бронь' : 'Подтвердить бронь'}</button>
            : <button type="button" className="button button-primary" disabled={busy} onClick={closeHold}>Вернуться к выбору стола</button>}
        </form>
      </Dialog>}
      {confirmation && <Dialog title={confirmation.status === 'confirmed' ? 'Бронь подтверждена' : statusLabel[confirmation.status]} onClose={() => setConfirmation(null)}>
        <p>Стол {confirmation.tableNumber} · {visitDate(confirmation.startTime)} · {confirmation.guestsCount} чел.</p>
        <button className="button button-primary mt-5" onClick={() => { setConfirmation(null); setPersonal(true); }}>Мои брони</button>
      </Dialog>}
      {cancel && <Dialog title="Отменить бронирование?" onClose={() => { if (!busy) { setCancel(null); setActionError(''); } }}>
        <p>Стол {cancel.tableNumber} · {visitDate(cancel.startTime)}</p>
        {actionError && <p role="alert" className="error-box">{actionError}</p>}
        {guestMayCancel(cancel.startTime, now)
          ? <button className="button button-danger mt-5" disabled={busy} onClick={() => void cancelVisit()}>Отменить бронь</button>
          : <p role="status">Время для онлайн-отмены истекло. Свяжитесь с рестораном.</p>}
      </Dialog>}
    </section>
  );
}
