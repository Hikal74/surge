import { tr } from './lib/i18n';
import { useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Plus } from '@phosphor-icons/react';
import { Badge, spring, type Tone } from './ui';

type Lane = { key: string; label: string; tone: Tone };

export function Board<T extends { id: number }>({
  lanes,
  items,
  laneOf,
  onMove,
  render,
  onOpen,
  onAdd,
  footer,
  disabled,
}: {
  lanes: Lane[];
  items: T[];
  laneOf: (t: T) => string;
  onMove: (t: T, lane: string, before: T | null) => void;
  render: (t: T) => ReactNode;
  onOpen: (t: T) => void;
  onAdd?: (lane: string) => void;
  footer?: (lane: string, items: T[]) => ReactNode;
  disabled?: boolean;
}) {
  const [drag, setDrag] = useState<T | null>(null);
  const [over, setOver] = useState<{ lane: string; before: number | null } | null>(null);
  const drop = () => {
    if (drag && over) {
      const target = items.find((i) => i.id === over.before) ?? null;
      if (laneOf(drag) !== over.lane || (target && target.id !== drag.id)) onMove(drag, over.lane, target);
    }
    setDrag(null);
    setOver(null);
  };
  return (
    <div className="board" onDragEnd={() => (setDrag(null), setOver(null))}>
      {lanes.map((lane) => {
        const inLane = items.filter((i) => laneOf(i) === lane.key);
        return (
          <section
            key={lane.key}
            className={`lane${over?.lane === lane.key && drag ? ' over' : ''}`}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (over?.lane !== lane.key || (e.target as HTMLElement) === e.currentTarget) setOver({ lane: lane.key, before: over?.lane === lane.key ? over.before : null });
            }}
            onDrop={(e) => (e.preventDefault(), drop())}
            aria-label={lane.label}
          >
            <div className="lane-head">
              <Badge tone={lane.tone}>{lane.label}</Badge>
              <span className="n">{inLane.length}</span>
              <span className="grow" />
              {onAdd && !disabled && (
                <button className="btn btn-ghost btn-sm btn-icon" onClick={() => onAdd(lane.key)} aria-label={tr('Add to {0}', lane.label)}>
                  <Plus size={13} />
                </button>
              )}
            </div>
            <AnimatePresence initial={false}>
              {inLane.map((t) => (
                <motion.div
                  layout
                  layoutId={`tile-${t.id}`}
                  key={t.id}
                  transition={spring}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  onDragOver={(e: React.DragEvent) => {
                    if (!drag) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setOver({ lane: lane.key, before: t.id });
                  }}
                  style={{ position: 'relative' }}
                >
                  {over?.before === t.id && drag && drag.id !== t.id && <motion.div layoutId="drop-line" style={{ height: 2, borderRadius: 2, background: 'var(--accent)', margin: '-1px 4px 5px' }} />}
                  <div
                    className={`tile${drag?.id === t.id ? ' dragging' : ''}`}
                    draggable={!disabled}
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(t.id));
                      setDrag(t);
                    }}
                    onClick={() => onOpen(t)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && onOpen(t)}
                  >
                    {render(t)}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
            {footer?.(lane.key, inLane)}
          </section>
        );
      })}
    </div>
  );
}

export function positionBetween<T extends { id: number; position: number }>(list: T[], before: T | null) {
  if (!before) return (list.at(-1)?.position ?? 0) + 1000;
  const idx = list.findIndex((x) => x.id === before.id);
  const prev = idx > 0 ? list[idx - 1].position : before.position - 2000;
  return (prev + before.position) / 2;
}
