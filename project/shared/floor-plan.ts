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

export interface Point2D {
  x: number;
  y: number;
}

export function polygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const onSeg = (p: Point2D, q: Point2D, r: Point2D) =>
    Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  if (d1 === 0 && onSeg(a, b, c)) return true;
  if (d2 === 0 && onSeg(a, b, d)) return true;
  if (d3 === 0 && onSeg(c, d, a)) return true;
  if (d4 === 0 && onSeg(c, d, b)) return true;
  return false;
}

export function hasPolygonSelfIntersection(points: Point2D[]): boolean {
  // Collapse consecutive duplicate vertices so zero-length edges don't trigger false positives
  const clean: Point2D[] = [];
  for (const pt of points) {
    const prev = clean[clean.length - 1];
    if (!prev || prev.x !== pt.x || prev.y !== pt.y) clean.push(pt);
  }
  if (clean.length > 1 && clean[0].x === clean[clean.length - 1].x && clean[0].y === clean[clean.length - 1].y) {
    clean.pop();
  }
  const n = clean.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    const c = clean[(i + 2) % n];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const scale = Math.hypot(abx, aby) * Math.hypot(bcx, bcy);
    if (scale > 0 && Math.abs(abx * bcy - aby * bcx) <= 1e-9 * scale && abx * bcx + aby * bcy < 0) return true;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const p1 = clean[j];
      const p2 = clean[(j + 1) % n];
      if (segmentsIntersect(a, b, p1, p2)) return true;
    }
  }
  return false;
}
