import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db';
import { hashPassword } from './auth';
import { createWorkspace } from './access';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb(process.env.DB_PATH ?? path.join(root, 'data/surge.db'));
const email = (process.env.DEMO_EMAIL ?? 'demo@surge.local').toLowerCase();
const password = process.env.DEMO_PASSWORD ?? crypto.randomBytes(9).toString('base64url');

if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
  console.log(`${email} already exists`);
  process.exit(0);
}

const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const month = (back: number, dom: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - back);
  d.setUTCDate(dom);
  return d.toISOString().slice(0, 10);
};

db.transaction(() => {
  const me = Number(db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run(email, 'Aru Sapar', hashPassword(password)).lastInsertRowid);
  const mate = Number(
    db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)').run('timur@surge.local', 'Timur Bek', hashPassword(crypto.randomBytes(18).toString('base64url'))).lastInsertRowid,
  );
  const ws = createWorkspace(db, me, { name: 'Leftover', tagline: 'Cafes sell surplus food before closing, people save 50%', stage: 'mvp', currency: 'KZT', cash: 6_000_000, cash_on: month(6, 1) });
  db.prepare("INSERT INTO members (workspace_id, user_id, role) VALUES (?, ?, 'editor')").run(ws, mate);
  const ins = (table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    return Number(db.prepare(`INSERT INTO ${table} (workspace_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`).run(ws, ...Object.values(row)).lastInsertRowid);
  };

  ins('ideas', { title: 'Surplus food marketplace for cafes', problem: 'Cafes throw away 8–15% of prepared food every evening.', solution: 'Mystery bags at half price, picked up in the last hour.', audience: 'Students and office workers in Astana', status: 'validated', pain: 5, market: 4, edge: 3, feasibility: 4, passion: 5 });
  ins('ideas', { title: 'B2B waste analytics for restaurant chains', problem: 'Chains do not know which dishes become waste.', audience: 'Chains with 5+ locations', status: 'exploring', pain: 4, market: 3, edge: 4, feasibility: 2, passion: 3 });
  ins('ideas', { title: 'Grocery price tracker', problem: 'Prices differ 30% between stores.', status: 'parked', pain: 3, market: 4, edge: 1, feasibility: 4, passion: 2 });
  ins('ideas', { title: 'Corporate lunch subscription', status: 'new', pain: 3, market: 3, edge: 2, feasibility: 3, passion: 3 });

  ins('canvases', {
    kind: 'lean',
    title: 'Leftover — Lean Canvas',
    blocks: JSON.stringify({
      problem: 'Cafes waste food every evening\nNo simple channel to sell surplus\nDiscount apps take 30%+',
      segments: 'Cafes and bakeries in Astana\nStudents and young professionals',
      uvp: 'Good food at half price, zero waste for cafes',
      solution: 'Mystery bags listed in 30 seconds\nPickup window in the last hour\nWeekly waste report',
      channels: 'Campus ambassadors\nInstagram reels\nDirect sales to cafes',
      revenue: '15% commission per bag\nPro plan for chains',
      costs: 'Team salaries\nServers\nMarketing',
      metrics: 'Bags sold per week\nActive cafes\nRepeat buyers',
      advantage: 'Density of cafes in one city first',
    }),
  });

  const contacts = [
    ['Dana Ermek', 'Coffee Lab', 'Owner', 'customer', 'Cafe'],
    ['Ilyas Nur', 'Bread & Co', 'Manager', 'pilot', 'Bakery'],
    ['Saule Ali', 'Green Bowl', 'Owner', 'interviewed', 'Cafe'],
    ['Marat K.', 'Burger Town', 'Ops lead', 'interviewed', 'Fast food'],
    ['Aigerim T.', 'NU student', 'Student', 'customer', 'Buyer'],
    ['Erlan S.', 'Sushi One', 'Owner', 'lost', 'Restaurant'],
    ['Zarina M.', 'Pastry House', 'Owner', 'lead', 'Bakery'],
  ].map(([name, company, title, stage, segment]) => ins('contacts', { name, company, title, stage, segment }));

  const hyp = [
    ['Cafes throw away at least 5% of food daily', 'problem', 'validated'],
    ['Students will pick up food in a 1-hour window', 'solution', 'validated'],
    ['Cafes accept a 15% commission', 'pricing', 'testing'],
    ['Instagram reels bring buyers cheaper than ads', 'channel', 'untested'],
    ['Restaurants want waste analytics', 'problem', 'invalidated'],
  ].map(([statement, kind, status]) => ins('hypotheses', { statement, kind, status }));

  const interviews = [
    [0, 40, 'in_person', 'strong', 'Throws away 6–10 pastries a day. Would list them if it takes under a minute.', 'Staff time, guilt about waste', '“I would rather sell at 50% than bin it.”', [[0, 'supports'], [2, 'supports']]],
    [1, 33, 'call', 'strong', 'Bakery closes at 21:00, bread left every day.', 'Waste, no channel', '“Evening bread is our biggest loss.”', [[0, 'supports']]],
    [2, 25, 'video', 'weak', 'Interested but worried about brand image.', 'Brand dilution', '“Discounts make us look cheap.”', [[2, 'refutes']]],
    [3, 20, 'in_person', 'none', 'Chain already tracks waste in Excel.', null, null, [[4, 'refutes']]],
    [4, 12, 'chat', 'strong', 'Would come after classes, 18:00–20:00.', 'Expensive lunches', '“Half price and I am there.”', [[1, 'supports']]],
  ] as const;
  for (const [c, ago, channel, signal, summary, pains, quotes, ev] of interviews) {
    const id = ins('interviews', { contact_id: contacts[c], held_on: day(-ago), channel, signal, summary, pains, quotes });
    for (const [h, verdict] of ev) db.prepare('INSERT INTO evidence (interview_id, hypothesis_id, verdict) VALUES (?, ?, ?)').run(id, hyp[h], verdict);
  }

  ins('experiments', { hypothesis_id: hyp[1], title: 'Pickup window test at 3 cafes', method: 'Manual bags listed in a Telegram channel', metric: 'Bags picked up', target: 60, result: 74, status: 'done', outcome: 'win', starts_on: day(-30), ends_on: day(-16), learnings: 'Pickup rate 92%. Students come in groups.' });
  ins('experiments', { hypothesis_id: hyp[2], title: '15% commission with 5 cafes', method: 'Invoice weekly, track churn', metric: 'Cafes still active after 4 weeks', target: 4, status: 'running', starts_on: day(-10), ends_on: day(18) });
  ins('experiments', { hypothesis_id: hyp[3], title: 'Reels vs paid ads', method: '5 reels vs 50,000 KZT ads', metric: 'Cost per first order', status: 'planned', starts_on: day(5), ends_on: day(26) });

  const m1 = ins('milestones', { title: 'MVP live in 10 cafes', due_on: day(12), status: 'active', description: 'Self-serve listing, pickup codes, weekly payouts.' });
  const m2 = ins('milestones', { title: 'Pre-seed round', due_on: day(60), status: 'planned' });
  ins('milestones', { title: 'Pilot with 3 cafes', due_on: day(-15), status: 'done' });
  const tasks: [string, string, number, number | null, number | null, number | null][] = [
    ['Pickup code screen', 'done', 2, -3, m1, me],
    ['Cafe onboarding flow', 'doing', 3, 2, m1, me],
    ['Weekly payout report', 'todo', 2, 6, m1, mate],
    ['Sign Zarina from Pastry House', 'todo', 1, 4, m1, mate],
    ['Push notifications for new bags', 'todo', 1, 10, m1, null],
    ['Finish pitch deck', 'doing', 3, 7, m2, me],
    ['List of 30 angels', 'todo', 2, 14, m2, mate],
    ['Fix overdue invoice to Coffee Lab', 'todo', 3, -1, null, me],
  ];
  tasks.forEach(([title, status, priority, due, milestone, assignee], i) =>
    ins('tasks', { title, status, priority, due_on: due === null ? null : day(due), milestone_id: milestone, assignee_id: assignee, position: i + 1, done_at: status === 'done' ? `${day(-2)} 12:00:00` : null }),
  );

  ins('events', { title: 'Demo for Astana Hub', kind: 'meeting', starts_at: `${day(3)}T15:00`, ends_at: `${day(3)}T16:00`, location: 'Astana Hub, Mangilik El 55/8' });
  ins('events', { title: 'Grant application deadline', kind: 'deadline', starts_at: `${day(9)}T18:00` });
  ins('events', { title: 'Public launch', kind: 'launch', starts_at: `${day(21)}T12:00`, location: 'Online' });

  const metric = (name: string, unit: string, goal: number, values: number[]) => {
    const id = ins('metrics', { name, unit, goal, direction: 'up' });
    values.forEach((v, i) => db.prepare('INSERT INTO metric_points (metric_id, on_date, value) VALUES (?, ?, ?)').run(id, day(-7 * (values.length - 1 - i)), v));
  };
  metric('Bags sold per week', 'count', 500, [12, 18, 25, 31, 44, 61, 78, 96, 120, 151]);
  metric('Active cafes', 'count', 30, [2, 3, 3, 4, 5, 6, 7, 9, 10, 12]);
  metric('Weekly GMV', 'currency', 1_000_000, [18_000, 27_000, 38_000, 47_000, 66_000, 92_000, 117_000, 144_000, 180_000, 226_000]);
  metric('Repeat buyers', 'percent', 40, [10, 14, 15, 19, 22, 24, 27, 29, 31, 34]);

  for (let b = 5; b >= 0; b--) {
    ins('transactions', { on_date: month(b, 1), kind: 'expense', amount: 450_000, category: 'Salaries', recurring: 1 });
    ins('transactions', { on_date: month(b, 3), kind: 'expense', amount: 38_000, category: 'Servers', recurring: 1 });
    ins('transactions', { on_date: month(b, 12), kind: 'expense', amount: 60_000 + b * 5_000, category: 'Marketing' });
    if (b < 4) ins('transactions', { on_date: month(b, 20), kind: 'income', amount: [160_000, 95_000, 52_000, 21_000][b], category: 'Commission' });
  }
  ins('transactions', { on_date: month(4, 8), kind: 'expense', amount: 120_000, category: 'Legal', note: 'LLP registration and charter' });

  const investors: [string, string, string, string, number | null, string | null, number | null][] = [
    ['Astana Angels', 'Club', 'angel', 'meeting', 15_000_000, 'Send traction update', 4],
    ['Most Ventures', 'Most', 'vc', 'contacted', 40_000_000, 'Follow up on intro', 6],
    ['QazInnovations', 'Grant', 'grant', 'diligence', 20_000_000, 'Submit budget annex', 9],
    ['Tech Garden', 'Accelerator', 'accelerator', 'target', null, null, null],
    ['Daniyar A.', null as any, 'angel', 'committed', 5_000_000, 'Sign SAFE', 2],
    ['Big Sky Capital', 'Big Sky', 'vc', 'passed', null, null, null],
  ];
  for (const [name, firm, kind, stage, amount, next_step, next] of investors) ins('investors', { name, firm, kind, stage, amount, next_step, next_on: next === null ? null : day(next) });

  const slides: [string, string][] = [
    ['problem', 'Cafes in Astana throw away 8–15% of food every evening. There is no fast way to sell it.'],
    ['solution', 'Leftover lets a cafe list a surplus bag in 30 seconds. Buyers pay half price and pick it up before closing.'],
    ['why_now', 'Food prices up 12% this year, students hunt for deals, cafes look for any extra revenue.'],
    ['market', '4,000 cafes and bakeries in Astana and Almaty. 1.2M students in Kazakhstan.'],
    ['traction', '151 bags last week, 12 active cafes, 34% repeat buyers, 226,000 KZT weekly GMV.'],
    ['model', '15% commission per bag. Pro plan with waste analytics for chains.'],
    ['team', 'Aru: product and code. Timur: sales, signed the first 12 cafes.'],
    ['ask', '60M KZT pre-seed for 18 months: Almaty launch and 150 cafes.'],
  ];
  const order = ['problem', 'solution', 'why_now', 'market', 'product', 'model', 'traction', 'competition', 'team', 'ask'];
  for (const [key, body] of slides) db.prepare('INSERT INTO slides (workspace_id, key, body, position) VALUES (?, ?, ?, ?)').run(ws, key, body, order.indexOf(key));

  for (const [pb, step] of [['validate', 'segment'], ['validate', 'hypotheses'], ['validate', 'interviews'], ['validate', 'synthesis'], ['validate', 'smoke'], ['mvp', 'scope'], ['mvp', 'milestone'], ['mvp', 'metric'], ['llp', 'name'], ['llp', 'charter'], ['llp', 'register'], ['llp', 'bin']])
    db.prepare('INSERT INTO playbook_steps (workspace_id, playbook, step, done_by) VALUES (?, ?, ?, ?)').run(ws, pb, step, me);

  const handbook = ins('docs', { title: 'Company handbook', emoji: '📘', position: 1, updated_by: me, body: '## Mission\nNo good food goes in the bin.\n\n## How we work\n- Talk to a customer every week\n- Ship on Fridays\n- Write decisions down here' });
  ins('docs', { parent_id: handbook, title: 'Cafe onboarding script', emoji: '☕', position: 2, updated_by: mate, body: '1. Ask how much they throw away\n2. Show a listing in 30 seconds\n3. Offer the first month free' });
  ins('docs', { title: 'Weekly notes', emoji: '🗒️', position: 3, updated_by: me, body: '## This week\n- 151 bags, best week so far\n- Pastry House wants a call\n- Grant budget due soon' });

  const log = db.prepare('INSERT INTO activity (workspace_id, user_id, entity, action, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  [
    [mate, 'contact', 'update', 'Moved Ilyas Nur to pilot', 3],
    [me, 'experiment', 'update', 'Marked “Pickup window test at 3 cafes” as a win', 2],
    [me, 'metric', 'update', 'Recorded 151 for Bags sold per week', 1],
    [mate, 'investor', 'update', 'Daniyar A. committed 5,000,000 KZT', 0],
  ].forEach(([u, e, a, s, ago]) => log.run(ws, u, e, a, s, `${day(-(ago as number))} 10:00:00`));
})();

console.log(`Demo ready\n  email:    ${email}\n  password: ${password}`);
