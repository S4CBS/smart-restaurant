export type TableShape = 'round' | 'square' | 'rect' | 'oval';

export interface MockTable {
  id: string;
  zoneId: string;
  number: string;
  seats: number;
  shape: TableShape;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  isReservable: boolean;
  minSeats?: number;
  chairSides?: 'all' | 'top' | 'bottom' | 'left' | 'right' | 'none';
}

export type DecorType =
  | 'bar'
  | 'door'
  | 'pillar'
  | 'stage'
  | 'partition'
  | 'sofa'
  | 'bench'
  | 'counter'
  | 'stove'
  | 'sink'
  | 'fridge'
  | 'wc'
  | 'basin'
  | 'plant'
  | 'chair';

export interface MockDecor {
  id: string;
  type: DecorType;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
}

export interface MockZone {
  id: string;
  floorId: string;
  name: string;
  type: 'main' | 'veranda' | 'vip' | 'service' | 'bar' | 'banquet' | 'entry';
  description?: string;
  photoUrl?: string;
  opacity?: number;
  color: string;
  polygon: { x: number; y: number }[];
  isActive: boolean;
  isReservable: boolean;
  tables: MockTable[];
  decors?: MockDecor[];
}

export interface WallSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MockFloor {
  id: string;
  number: number;
  name: string;
  zones: MockZone[];
  width?: number;
  height?: number;
  labels?: { id: string; x: number; y: number; text: string }[];
  walls?: WallSeg[];
  windows?: WallSeg[];
}
