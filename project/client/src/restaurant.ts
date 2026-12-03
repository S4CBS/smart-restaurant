import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

export type Availability = 'available' | 'occupied' | 'not_suitable' | 'disabled';
export type ReservationStatus = 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'no_show';
export interface Reservation {
  id: string;
  tableId: string;
  tableNumber: string;
  floorId: string;
  zoneId: string;
  guestName: string;
  guestPhone: string;
  startTime: string;
  endTime: string;
  guestsCount: number;
  status: ReservationStatus;
  comment: string | null;
  cancellationReason: string | null;
}

export const statusLabel: Record<ReservationStatus, string> = {
  confirmed: 'Подтверждена', seated: 'Гости за столом', completed: 'Завершена', cancelled: 'Отменена', no_show: 'Неявка',
};

const timeZone = 'Europe/Moscow';
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' });
const visitFormat = new Intl.DateTimeFormat('ru-RU', { timeZone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

export const localDate = (time = Date.now()) => dateFormat.format(time);
export const localTime = (time: number | string) => timeFormat.format(new Date(time));
export const visitDate = (time: string) => visitFormat.format(new Date(time));
export const toInstant = (date: string, time: string) => new Date(date + 'T' + time + ':00+03:00');
export const visitSlot = (date: string, time: string, minutes: number) => {
  const start = toInstant(date, time);
  return { startTime: start.toISOString(), endTime: new Date(+start + minutes * 60_000).toISOString() };
};
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить операцию.';

export function useLiveEvents() {
  const [updates, setUpdates] = useState({ bookings: 0, layout: 0 });
  useEffect(() => {
    const base = import.meta.env.VITE_API_URL as string | undefined;
    const origin = base?.startsWith('http') ? new URL(base).origin : undefined;
    const socket = io(origin);
    const booking = () => setUpdates(value => ({ ...value, bookings: value.bookings + 1 }));
    const layout = () => setUpdates(value => ({ ...value, layout: value.layout + 1 }));
    socket.on('booking:changed', booking);
    socket.on('layout:changed', layout);
    socket.on('connect', () => { booking(); layout(); });
    return () => { socket.disconnect(); };
  }, []);
  return updates;
}

const seatPlural = new Intl.PluralRules('ru-RU');
export const seatCount = (seats: number) => seats + ' ' + ({ one: 'место', few: 'места', many: 'мест', other: 'места' })[seatPlural.select(seats) as 'one' | 'few' | 'many' | 'other'];
