import { EventEmitter } from 'node:events';

export type Change = { id: number; ws: number; user: number | null; entity: string; entityId: number | null; action: string; summary: string; source: string; at: string };

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

export const bus = {
  emit: (c: Change) => emitter.emit('change', c),
  on: (fn: (c: Change) => void) => {
    emitter.on('change', fn);
    return () => emitter.off('change', fn);
  },
};
