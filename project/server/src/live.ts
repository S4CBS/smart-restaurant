import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { config } from './config';

let channel: Server | undefined;

export function attachLive(server: HttpServer) {
  channel = new Server(server, { cors: { origin: config.webOrigins } });
  channel.on('connection', socket => {
    void socket.join(['booking:updates', 'layout:edit']);
  });
  return channel;
}

export const bookingChanged = () => channel?.to('booking:updates').emit('booking:changed');
export const layoutChanged = () => channel?.to('layout:edit').emit('layout:changed');
