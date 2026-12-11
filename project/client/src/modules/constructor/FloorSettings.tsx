import type { MockFloor, MockZone } from '../../../../shared/floor-plan';
type Props = {
  floor: MockFloor;
  update: (patch: Partial<MockFloor>) => void;
  addFloor: () => void;
  reorder: (step: number) => void;
  zone: MockZone | undefined;
  selectZone: (id: string) => void;
};

export function FloorSettings({ floor, update, addFloor, reorder, zone, selectZone }: Props) {
  const patchZone = (patch: Partial<MockZone>) => update({ zones: floor.zones.map(area => area.id === zone?.id ? { ...area, ...patch } : area) });
  return <div className="surface staff-card stack-form">
    <div className="action-group">
      <button className="button button-outline" onClick={addFloor}>Добавить этаж</button>
      <button className="button button-outline" onClick={() => reorder(-1)}>Этаж раньше</button>
      <button className="button button-outline" onClick={() => reorder(1)}>Этаж позже</button>
    </div>
    <div className="form-grid">
      <label>Название этажа<input value={floor.name} onChange={event => update({ name: event.target.value })} /></label>
      <label>Номер этажа<input type="number" value={floor.number} onChange={event => update({ number: +event.target.value })} /></label>
      <label>Ширина полотна<input type="number" min={10} value={floor.width ?? 960} onChange={event => update({ width: +event.target.value || 10 })} /></label>
      <label>Высота полотна<input type="number" min={10} value={floor.height ?? 560} onChange={event => update({ height: +event.target.value || 10 })} /></label>
    </div>
    <label>Зона<select value={zone?.id ?? ''} onChange={event => selectZone(event.target.value)}>{floor.zones.map(area => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
    {zone && <>
      <div className="form-grid">
        <label>Название зоны<input value={zone.name} onChange={event => patchZone({ name: event.target.value })} /></label>
        <label>Тип<select value={zone.type} onChange={event => patchZone({ type: event.target.value as MockZone['type'] })}>
          {Object.entries({ main: 'Основной зал', veranda: 'Веранда', vip: 'VIP', service: 'Служебная', bar: 'Бар', banquet: 'Банкет', entry: 'Вход' }).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
        <label>Цвет<input type="color" value={zone.color} onChange={event => patchZone({ color: event.target.value })} /></label>
        <label>Непрозрачность<input type="range" min={0} max={1} step={0.05} value={zone.opacity ?? 1} onChange={event => patchZone({ opacity: +event.target.value })} /></label>
        <label>Описание<input value={zone.description ?? ''} onChange={event => patchZone({ description: event.target.value })} /></label>
        <label>Ссылка на фото<input type="url" value={zone.photoUrl ?? ''} onChange={event => patchZone({ photoUrl: event.target.value || undefined })} /></label>
      </div>
      <div className="action-group">
        <label>Зона активна<input type="checkbox" className="!w-auto !min-h-0" checked={zone.isActive} onChange={event => patchZone({ isActive: event.target.checked })} /></label>
        <label>Доступна онлайн<input type="checkbox" className="!w-auto !min-h-0" checked={zone.isReservable} onChange={event => patchZone({ isReservable: event.target.checked })} /></label>
        <button className="button button-outline" onClick={() => update({ zones: floor.zones.filter(area => area.id !== zone.id) })}>Удалить зону</button>
      </div>
      <details><summary>Координаты вершин</summary>
        {zone.polygon.map((point, index) => <div key={index} className="form-grid">
          {(['x','y'] as const).map(axis => <label key={axis}>Вершина {index + 1} · {axis}
            <input type="number" value={point[axis]} onChange={event => patchZone({ polygon: zone.polygon.map((vertex, i) => i === index ? { ...vertex, [axis]: +event.target.value } : vertex) })} />
          </label>)}
        </div>)}
      </details>
    </>}
  </div>;
}
