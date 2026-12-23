import { tr } from './i18n';
import type { Tone } from '../ui';

type Map = Record<string, [string, Tone]>;

export const IDEA_STATUS: Map = { new: [tr('New'), 'blue'], exploring: [tr('Exploring'), 'amber'], validated: [tr('Validated'), 'volt'], parked: [tr('Parked'), 'grey'], killed: [tr('Killed'), 'red'] };
export const CONTACT_STAGE: Map = { lead: [tr('Lead'), 'grey'], interviewed: [tr('Interviewed'), 'blue'], pilot: [tr('Pilot'), 'amber'], customer: [tr('Customer'), 'volt'], lost: [tr('Lost'), 'red'] };
export const HYP_STATUS: Map = { untested: [tr('Untested'), 'grey'], testing: [tr('Testing'), 'amber'], validated: [tr('Validated'), 'volt'], invalidated: [tr('Invalidated'), 'red'] };
export const HYP_KIND: Record<string, string> = { problem: tr('Problem'), solution: tr('Solution'), pricing: tr('Pricing'), channel: tr('Channel'), other: tr('Other') };
export const SIGNAL: Map = { strong: [tr('Strong signal'), 'volt'], weak: [tr('Weak signal'), 'amber'], none: [tr('No signal'), 'grey'] };
export const CHANNEL: Record<string, string> = { call: tr('Call'), in_person: tr('In person'), video: tr('Video'), chat: tr('Chat') };
export const EXP_STATUS: Map = { planned: [tr('Planned'), 'grey'], running: [tr('Running'), 'blue'], done: [tr('Done'), 'green'] };
export const OUTCOME: Map = { win: [tr('Win'), 'volt'], loss: [tr('Loss'), 'red'], inconclusive: [tr('Inconclusive'), 'amber'] };
export const MILESTONE: Map = { planned: [tr('Planned'), 'grey'], active: [tr('Active'), 'blue'], done: [tr('Done'), 'green'] };
export const TASK_STATUS: Map = { todo: [tr('To do'), 'grey'], doing: [tr('In progress'), 'blue'], done: [tr('Done'), 'green'] };
export const PRIORITY: [string, Tone][] = [
  [tr('None'), 'grey'],
  [tr('Low'), 'blue'],
  [tr('Medium'), 'amber'],
  [tr('Urgent'), 'red'],
];
export const EVENT_KIND: Map = { meeting: [tr('Meeting'), 'blue'], deadline: [tr('Deadline'), 'red'], launch: [tr('Launch'), 'volt'], other: [tr('Other'), 'grey'] };
export const INVESTOR_STAGE: Map = {
  target: [tr('Target'), 'grey'],
  contacted: [tr('Contacted'), 'blue'],
  meeting: [tr('Meeting'), 'violet'],
  diligence: [tr('Diligence'), 'amber'],
  committed: [tr('Committed'), 'volt'],
  passed: [tr('Passed'), 'red'],
};
export const INVESTOR_KIND: Record<string, string> = { angel: tr('Angel'), vc: tr('VC fund'), accelerator: tr('Accelerator'), grant: tr('Grant'), other: tr('Other') };
export const STAGE: Map = { idea: [tr('Idea'), 'grey'], validation: [tr('Validation'), 'blue'], mvp: ['MVP', 'amber'], launch: [tr('Launch'), 'violet'], growth: [tr('Growth'), 'volt'] };
export const ROLE: Record<string, string> = { owner: tr('Owner'), editor: tr('Editor'), viewer: tr('Viewer') };

export const opts = (m: Map | Record<string, string>) => Object.entries(m).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v] as [string, string]);
