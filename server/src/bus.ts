import { EventEmitter } from 'node:events';
import type { DB } from './db';

export type Change = {
  id: number;
  ws: number;
  user: number | null;
  entity: string;
  entityId: number | null;
  action: string;
  summary: string;
  source: string;
  at: string;
  to?: number;
  ref?: string;
  data?: any;
  depth?: number;
  automation?: number;
};

const emitters = new WeakMap<DB, EventEmitter>();
const of = (db: DB) => {
  let e = emitters.get(db);
  if (!e) {
    e = new EventEmitter();
    e.setMaxListeners(0);
    emitters.set(db, e);
  }
  return e;
};

export const bus = {
  emit: (db: DB, c: Change) => of(db).emit('change', c),
  on: (db: DB, fn: (c: Change) => void) => {
    of(db).on('change', fn);
    return () => of(db).off('change', fn);
  },
};
