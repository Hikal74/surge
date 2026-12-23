import {
  Broadcast,
  ChartLine,
  ChartLineUp,
  ChatCircleDots,
  CheckSquare,
  Database,
  Image,
  ListBullets,
  MagnifyingGlassPlus,
  NoteBlank,
  PaperPlaneTilt,
  Plugs,
  Table,
  AppWindow,
  PuzzlePiece,
} from '@phosphor-icons/react';

export type Point = { on: string; value: number };
export type Series = { id?: number; name: string; unit?: string; points: Point[] };
export type TableData = { name?: string; columns: string[]; rows: (string | number | null)[][] };
export type Bundle = { series: Series[]; table: TableData | null; text: string | null; image: string | null };
export const EMPTY: Bundle = { series: [], table: null, text: null, image: null };

export type Kind = 'metrics' | 'connection' | 'list' | 'chart' | 'table' | 'analysis' | 'ai' | 'image' | 'telegram' | 'tasks' | 'note' | 'page' | 'tool';
export type Win = { id: string; kind: Kind; title?: string; x: number; y: number; w: number; h: number; min?: boolean; props: Record<string, any> };
export type Wire = { id: string; from: string; to: string };
export type Layout = { windows: Win[]; wires: Wire[]; view?: { x: number; y: number; z: number } };
export type Space = { id: number; name: string; layout: Layout; updated_at: string };

export type Group = 'Sources' | 'See' | 'Think' | 'Make' | 'Act';
export const KINDS: Record<Kind, { label: string; group: Group; icon: typeof Plugs; w: number; h: number; input: boolean; output: boolean; hint: string }> = {
  connection: { label: 'Connected tool', group: 'Sources', icon: Plugs, w: 340, h: 300, input: false, output: true, hint: 'Stripe, GitHub, Sheets, Telegram or any API' },
  metrics: { label: 'Metrics', group: 'Sources', icon: ChartLineUp, w: 320, h: 280, input: false, output: true, hint: 'Pick metrics to send on' },
  list: { label: 'Records', group: 'Sources', icon: Database, w: 360, h: 300, input: false, output: true, hint: 'Ideas, tasks, people or any app table' },
  note: { label: 'Note', group: 'Sources', icon: NoteBlank, w: 280, h: 220, input: false, output: true, hint: 'Your own text, sent on as a prompt' },
  chart: { label: 'Chart', group: 'See', icon: ChartLine, w: 460, h: 300, input: true, output: true, hint: 'Every wired series on one chart' },
  table: { label: 'Table', group: 'See', icon: Table, w: 460, h: 300, input: true, output: true, hint: 'Filter a wired table' },
  page: { label: 'Surge page', group: 'See', icon: AppWindow, w: 640, h: 460, input: false, output: false, hint: 'Any screen of Surge in a window' },
  analysis: { label: 'Analysis', group: 'Think', icon: MagnifyingGlassPlus, w: 380, h: 320, input: true, output: true, hint: 'Trends, outliers and what leads what' },
  ai: { label: 'Assistant', group: 'Think', icon: ChatCircleDots, w: 420, h: 420, input: true, output: true, hint: 'Claude, ChatGPT or the built-in analyst' },
  image: { label: 'Image', group: 'Make', icon: Image, w: 340, h: 400, input: true, output: true, hint: 'Higgsfield images from wired text' },
  tasks: { label: 'Make tasks', group: 'Act', icon: CheckSquare, w: 320, h: 280, input: true, output: false, hint: 'Next steps become tasks' },
  tool: { label: 'Any app', group: 'Act', icon: PuzzlePiece, w: 400, h: 400, input: true, output: true, hint: 'Run an action in any connected app' },
  telegram: { label: 'Send to Telegram', group: 'Act', icon: PaperPlaneTilt, w: 320, h: 260, input: true, output: false, hint: 'Send wired text to your chat' },
};
export const GROUPS: Group[] = ['Sources', 'See', 'Think', 'Make', 'Act'];
export const ICON_FOR = { broadcast: Broadcast, list: ListBullets };

export const uid = () => Math.random().toString(36).slice(2, 10);

export function merge(list: Bundle[]): Bundle {
  const seen = new Set<string>();
  const series: Series[] = [];
  for (const b of list)
    for (const s of b.series)
      if (!seen.has(s.name) && series.length < 12) {
        seen.add(s.name);
        series.push(s);
      }
  const tables = list.map((b) => b.table).filter((t): t is TableData => !!t);
  const texts = list.map((b) => b.text).filter((t): t is string => !!t);
  return { series, table: tables[0] ?? null, text: texts.length ? texts.join('\n\n').slice(0, 20_000) : null, image: list.map((b) => b.image).find(Boolean) ?? null };
}

export const describe = (b: Bundle) =>
  [b.series.length ? `${b.series.length} series` : '', b.table ? `${b.table.rows.length} rows` : '', b.text ? 'text' : '', b.image ? 'image' : ''].filter(Boolean).join(' · ');

export const flavour = (b: Bundle | undefined) => (!b ? 'none' : b.image ? 'image' : b.text && !b.series.length && !b.table ? 'text' : b.table && !b.series.length ? 'table' : b.series.length ? 'series' : b.text ? 'text' : 'none');

export const sig = (b: Bundle) => JSON.stringify([b.series.map((s) => [s.name, s.points.length, s.points.at(-1)?.value, s.points.at(-1)?.on]), b.table?.rows.length, b.table?.rows[0], b.text, b.image]);

export function createsLoop(wires: Wire[], from: string, to: string) {
  const next = new Map<string, string[]>();
  for (const w of [...wires, { id: '', from, to }]) next.set(w.from, [...(next.get(w.from) ?? []), w.to]);
  const stack = [to];
  const seen = new Set<string>();
  while (stack.length) {
    const n = stack.pop()!;
    if (n === from) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...(next.get(n) ?? []));
  }
  return false;
}

export const toContext = (b: Bundle) => ({
  series: b.series.slice(0, 12).map((s) => ({ name: s.name.slice(0, 120), unit: s.unit, points: s.points.slice(-400) })),
  table: b.table ? { name: b.table.name?.slice(0, 120), columns: b.table.columns.slice(0, 40).map((c) => c.slice(0, 80)), rows: b.table.rows.slice(0, 300).map((r) => r.slice(0, 40).map((v) => (typeof v === 'string' ? v.slice(0, 500) : v))) } : null,
  text: b.text?.slice(0, 20_000) ?? null,
});

export const steps = (text: string | null) =>
  (text ?? '')
    .split('\n')
    .map((l) => /^\s*[-*]\s+(.{3,200})/.exec(l)?.[1]?.trim())
    .filter((l): l is string => !!l)
    .slice(0, 10);
