import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarRange, LayoutGrid, List, Plus } from 'lucide-react';
import type { MockFloor } from '../../../../shared/floor-plan';
import { api } from '../../auth/api';
import { Dialog } from '../../components/Dialog';
import { mayMarkNoShow } from '../../../../shared/visit-rules';
import { FloorPlanSVG } from '../../components/FloorPlanSVG';
import { errorMessage, localDate, localTime, statusLabel, toInstant, useLiveEvents, visitDate, visitSlot, type Availability, type Reservation, type ReservationStatus } from '../../restaurant';

type Mode = 'timeline' | 'list' | 'map';
type Edit = 'create' | 'move' | 'cancel';
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0') + ':00');
const occupancyLabels = { available: 'Свободен', reserved: 'Забронирован', held: 'Гость оформляет бронь', cleaning: 'Время на уборку', disabled: 'Недоступен' };
type TableOccupancy = { state: keyof typeof occupancyLabels; reservation?: Reservation };

export function ManagerView() {
  const updates = useLiveEvents();
  const [floors, setFloors] = useState<MockFloor[]>([]);
  const [floorId, setFloorId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [date, setDate] = useState(localDate);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<Mode>('timeline');
  const [at, setAt] = useState('19:00');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [error, setError] = useState('');
  const [operationError, setOperationError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [snapshot, setSnapshot] = useState<{ query: string; tables: Record<string, TableOccupancy> }>();
  const [mapError, setMapError] = useState('');
  const [mapTable, setMapTable] = useState('');

  const floor = floors.find(item => item.id === floorId) ?? floors[0];
  const tables = floor?.zones.filter(zone => !zoneId || zone.id === zoneId).flatMap(zone => zone.tables) ?? [];
  const allTables = floors.flatMap(item => item.zones.filter(zone => zone.isActive && !['entry', 'service'].includes(zone.type))
    .flatMap(zone => zone.tables.filter(table => table.isReservable).map(table => ({ ...table, floor: item.name, zone: zone.name }))));
  const initialTable = allTables.find(table => tables.some(current => current.id === table.id)) ?? allTables[0];
  const positionTimeline = useCallback((element: HTMLDivElement | null) => {
    if (element) element.scrollLeft = 600;
  }, []);
  const dayStart = date ? +toInstant(date, '00:00') : 0;
  const dayEnd = dayStart + 86_400_000;
  const depicted = +toInstant(date, at);
  const mapQuery = mode === 'map' && floor && date && at && Number.isFinite(depicted)
    ? new URLSearchParams({ floorId: floor.id, at: new Date(depicted).toISOString() }).toString() : '';
  const mapTables = snapshot?.query === mapQuery ? snapshot.tables : {};
  const selected = mode === 'map' ? Object.values(mapTables).find(item => item.reservation?.id === selectedId)?.reservation
    : reservations.find(item => item.id === selectedId);
  const filters = date ? new URLSearchParams({ from: new Date(dayStart).toISOString(), to: new Date(dayEnd).toISOString(),
    ...(floor ? { floorId: floor.id } : {}), ...(zoneId ? { zoneId } : {}), ...(status ? { status } : {}),
  }).toString() : '';
  const shown = reservations.filter(item => (item.guestName + ' ' + item.guestPhone + ' ' + item.tableNumber).toLowerCase().includes(search.toLowerCase().trim()));
  const late = (item: Reservation) => item.status === 'confirmed' && mayMarkNoShow(item.startTime, now);
  const occupancy: Record<string, Availability> = Object.fromEntries(Object.entries(mapTables).map(([id, item]) =>
    [id, item.state === 'available' || item.state === 'disabled' ? item.state : 'occupied']));
  const inspectedTable = tables.find(table => table.id === mapTable);

  useEffect(() => {
    if (!mapQuery) return;
    let current = true;
    let timer: number;
    async function update() {
      try {
        const data = await api<Record<string, TableOccupancy>>('/v1/booking/occupancy?' + mapQuery);
        if (current) { setSnapshot({ query: mapQuery, tables: data }); setMapError(''); }
      } catch (cause) {
        if (current) { setSnapshot(undefined); setMapError(errorMessage(cause)); }
      } finally {
        if (current) timer = window.setTimeout(update, 15_000);
      }
    }
    void update();
    return () => { current = false; window.clearTimeout(timer); };
  }, [mapQuery, updates.bookings, updates.layout, reload]);

  useEffect(() => {
    let current = true;
    api<MockFloor[]>('/v1/layout/staff-floors').then(data => { if (current) { setFloors(data); setError(''); } })
      .catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; };
  }, [updates.layout, reload]);

  useEffect(() => {
    if (!filters) return;
    let current = true;
    api<Reservation[]>('/v1/booking/reservations?' + filters).then(data => { if (current) { setReservations(data); setError(''); } })
      .catch(cause => { if (current) setError(errorMessage(cause)); });
    return () => { current = false; };
  }, [filters, updates.bookings, reload]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  function openReservation(item: Reservation) {
    setOperationError('');
    setSelectedId(item.id);
  }

  async function mutate(path: string, method: string, body: object) {
    if (busy) return;
    setBusy(true);
    setOperationError('');
    try {
      await api('/v1/booking/reservations' + path, { method, body });
      setEdit(null);
      setSelectedId('');
      setReload(value => value + 1);
    } catch (cause) { setOperationError(errorMessage(cause)); } finally { setBusy(false); }
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (edit === 'cancel' && selected) {
      void mutate('/' + selected.id + '/status', 'PATCH', { status: 'cancelled', reason: form.get('reason') });
      return;
    }
    const body = { tableId: form.get('table'), ...visitSlot(String(form.get('date')), String(form.get('time')), Number(form.get('duration'))) };
    if (edit === 'move' && selected) void mutate('/' + selected.id + '/move', 'PATCH', body);
    if (edit === 'create') void mutate('', 'POST', { ...body, guests: Number(form.get('guests')),
      guestName: form.get('name'), guestPhone: form.get('phone'), comment: form.get('comment') });
  }

  const close = () => { if (!busy) { setEdit(null); setSelectedId(''); setOperationError(''); } };

  return <section className="staff-page">
    <header className="staff-heading">
      <div><h1>Журнал зала</h1><p className="muted">Управляйте бронированиями и посадкой гостей.</p></div>
      <button className="button button-primary" disabled={!allTables.length} onClick={() => { setOperationError(''); setEdit('create'); }}><Plus size={18} /> Новая бронь</button>
    </header>
    <div className="surface staff-card">
      <div className="visit-controls staff-filters">
        <label><span>Дата</span><input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label><span>Этаж</span><select value={floor?.id ?? ''} onChange={event => { setFloorId(event.target.value); setZoneId(''); }}>
          {floors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label><span>Зона</span><select value={zoneId} onChange={event => setZoneId(event.target.value)}><option value="">Все зоны</option>
          {floor?.zones.map(zone => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
        </select></label>
        {mode !== 'map' && <label><span>Статус</span><select value={status} onChange={event => setStatus(event.target.value)}><option value="">Все статусы</option>
          {Object.entries(statusLabel).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>}
      </div>
      <div className="section-heading staff-view-bar">
        <div className="segmented" aria-label="Вид журнала">
          <button aria-pressed={mode === 'timeline'} onClick={() => setMode('timeline')}><CalendarRange size={16} /> Шахматка</button>
          <button aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List size={16} /> Список</button>
          <button aria-pressed={mode === 'map'} onClick={() => setMode('map')}><LayoutGrid size={16} /> Схема</button>
        </div>
        {mode !== 'map' && <input aria-label="Поиск по броням" placeholder="Имя, телефон, стол" value={search} onChange={event => setSearch(event.target.value)} />}
      </div>
      {error && <p className="error-box" role="alert">{error} <button className="text-button" onClick={() => setReload(value => value + 1)}>Повторить</button></p>}
      {mode === 'timeline' && <div className="timeline-scroll" tabIndex={0} aria-label="Шахматка на 24 часа" ref={positionTimeline}>
        <div className="timeline">
          <div className="timeline-line timeline-head"><strong>Стол</strong><div className="timeline-hours">{hours.map(hour => <span key={hour}>{hour}</span>)}</div></div>
          {tables.map(table => <div key={table.id} className="timeline-line"><strong>{table.number} <small>{table.seats} мест</small></strong>
            <div className="timeline-track">{shown.filter(item => item.tableId === table.id).map(item => {
              const start = Math.max(0, +new Date(item.startTime) - dayStart);
              const end = Math.min(dayEnd, +new Date(item.endTime)) - dayStart;
              if (end <= start) return null;
              return <button key={item.id} className={'timeline-reservation status-' + item.status + (late(item) ? ' is-late' : '')}
                style={{ left: 100 * start / 86_400_000 + '%', width: 100 * (end - start) / 86_400_000 + '%' }}
                onClick={() => openReservation(item)} aria-label={item.guestName + ', стол ' + item.tableNumber + ', ' + localTime(item.startTime)}
                title={late(item) ? 'Гость опаздывает' : item.guestName}>{item.guestName}</button>;
            })}</div>
          </div>)}
        </div>
      </div>}
      {mode === 'list' && <div>
        {shown.length === 0 && <p className="muted">Брони не найдены.</p>}
        {shown.map(item => <button key={item.id} className="reservation-row manager-row" onClick={() => openReservation(item)}>
          <div><strong>{item.guestName}</strong><p>Стол {item.tableNumber} · {item.guestsCount} чел. · {localTime(item.startTime)}—{localTime(item.endTime)}</p></div>
          <span className={'status-pill status-' + item.status + (late(item) ? ' is-late' : '')}>{late(item) ? 'Опаздывает' : statusLabel[item.status]}</span>
        </button>)}
      </div>}
      {mode === 'map' && floor && <>
        <label className="map-time">Время на схеме <input type="time" value={at} onChange={event => setAt(event.target.value)} /></label>
        {mapError && <p role="alert" className="error-box">{mapError}</p>}
        {inspectedTable && mapTables[mapTable] && <p role="status">Стол {inspectedTable.number} · {occupancyLabels[mapTables[mapTable].state]}</p>}
        <div className="plan-viewport"><FloorPlanSVG floor={{ ...floor, zones: floor.zones.filter(zone => !zoneId || zone.id === zoneId) }} mode="manager" availabilityMap={occupancy} onTableClick={table => {
          setMapTable(table.id);
          const item = mapTables[table.id]?.reservation;
          if (item) openReservation(item);
        }} /></div>
      </>}
    </div>

    {(edit || selected) && <Dialog title={edit === 'create' ? 'Новая бронь' : edit === 'move' ? 'Перенести бронь' : edit === 'cancel' ? 'Отменить бронь' : 'Бронирование'} onClose={close}>
      {operationError && <p className="error-box" role="alert">{operationError}</p>}
      {edit && <form className="stack-form" onSubmit={submitEdit} key={edit}>
        {edit === 'cancel' ? <label>Причина отмены<textarea name="reason" required minLength={2} maxLength={500} rows={3} /></label> : <>
          <label>Стол<select name="table" defaultValue={selected?.tableId ?? initialTable?.id} required>
            {allTables.map(table => <option key={table.id} value={table.id}>{table.number} · {table.zone} · {table.floor}</option>)}
          </select></label>
          <div className="form-grid">
            <label>Дата<input name="date" type="date" min={localDate()} defaultValue={selected ? localDate(+new Date(selected.startTime)) : date} required /></label>
            <label>Время<input name="time" type="time" defaultValue={selected ? localTime(selected.startTime) : '19:00'} required /></label>
          </div>
          <label>Длительность, мин<input name="duration" type="number" min={30} max={480} defaultValue={selected ? (+new Date(selected.endTime) - +new Date(selected.startTime)) / 60_000 : 120} required /></label>
          {edit === 'create' && <>
            <label>Имя гостя<input name="name" required minLength={2} maxLength={120} /></label>
            <label>Телефон гостя<input name="phone" type="tel" required minLength={8} maxLength={30} /></label>
            <label>Гостей<input name="guests" type="number" min={1} max={100} defaultValue={2} required /></label>
            <label>Пожелания<textarea name="comment" rows={2} maxLength={1000} /></label>
          </>}
        </>}
        <button className={'button ' + (edit === 'cancel' ? 'button-danger' : 'button-primary')} disabled={busy}>{edit === 'cancel' ? 'Подтвердить отмену' : 'Сохранить'}</button>
      </form>}
      {!edit && selected && <>
        <dl className="detail-list">
          <div><dt>Гость</dt><dd>{selected.guestName}</dd></div><div><dt>Телефон</dt><dd>{selected.guestPhone}</dd></div>
          <div><dt>Стол</dt><dd>{selected.tableNumber} · {selected.guestsCount} чел.</dd></div>
          <div><dt>Визит</dt><dd>{visitDate(selected.startTime)} — {localTime(selected.endTime)}</dd></div>
          <div><dt>Статус</dt><dd>{statusLabel[selected.status]}</dd></div>
          {selected.comment && <div><dt>Пожелания</dt><dd>{selected.comment}</dd></div>}
          {selected.cancellationReason && <div><dt>Причина отмены</dt><dd>{selected.cancellationReason}</dd></div>}
        </dl>
        <div className="action-group">
          {selected.status === 'confirmed' && <>
            <button className="button button-primary" disabled={busy} onClick={() => void mutate('/' + selected.id + '/status', 'PATCH', { status: 'seated' })}>Гости за столом</button>
            <button className="button button-outline" onClick={() => setEdit('move')}>Перенести</button>
            <button className="button button-outline" onClick={() => setEdit('cancel')}>Отменить</button>
            {late(selected) && <button className="button button-danger" disabled={busy} onClick={() => void mutate('/' + selected.id + '/status', 'PATCH', { status: 'no_show' as ReservationStatus })}>Неявка</button>}
          </>}
          {selected.status === 'seated' && <button className="button button-primary" disabled={busy} onClick={() => void mutate('/' + selected.id + '/status', 'PATCH', { status: 'completed' })}>Завершить визит</button>}
        </div>
      </>}
    </Dialog>}
  </section>;
}
