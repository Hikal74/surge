import type { Tone } from '../ui';

type Map = Record<string, [string, Tone]>;

export const IDEA_STATUS: Map = { new: ['New', 'blue'], exploring: ['Exploring', 'amber'], validated: ['Validated', 'volt'], parked: ['Parked', 'grey'], killed: ['Killed', 'red'] };
export const CONTACT_STAGE: Map = { lead: ['Lead', 'grey'], interviewed: ['Interviewed', 'blue'], pilot: ['Pilot', 'amber'], customer: ['Customer', 'volt'], lost: ['Lost', 'red'] };
export const HYP_STATUS: Map = { untested: ['Untested', 'grey'], testing: ['Testing', 'amber'], validated: ['Validated', 'volt'], invalidated: ['Invalidated', 'red'] };
export const HYP_KIND: Record<string, string> = { problem: 'Problem', solution: 'Solution', pricing: 'Pricing', channel: 'Channel', other: 'Other' };
export const SIGNAL: Map = { strong: ['Strong signal', 'volt'], weak: ['Weak signal', 'amber'], none: ['No signal', 'grey'] };
export const CHANNEL: Record<string, string> = { call: 'Call', in_person: 'In person', video: 'Video', chat: 'Chat' };
export const EXP_STATUS: Map = { planned: ['Planned', 'grey'], running: ['Running', 'blue'], done: ['Done', 'green'] };
export const OUTCOME: Map = { win: ['Win', 'volt'], loss: ['Loss', 'red'], inconclusive: ['Inconclusive', 'amber'] };
export const MILESTONE: Map = { planned: ['Planned', 'grey'], active: ['Active', 'blue'], done: ['Done', 'green'] };
export const TASK_STATUS: Map = { todo: ['To do', 'grey'], doing: ['In progress', 'blue'], done: ['Done', 'green'] };
export const PRIORITY: [string, Tone][] = [
  ['None', 'grey'],
  ['Low', 'blue'],
  ['Medium', 'amber'],
  ['Urgent', 'red'],
];
export const EVENT_KIND: Map = { meeting: ['Meeting', 'blue'], deadline: ['Deadline', 'red'], launch: ['Launch', 'volt'], other: ['Other', 'grey'] };
export const INVESTOR_STAGE: Map = {
  target: ['Target', 'grey'],
  contacted: ['Contacted', 'blue'],
  meeting: ['Meeting', 'violet'],
  diligence: ['Diligence', 'amber'],
  committed: ['Committed', 'volt'],
  passed: ['Passed', 'red'],
};
export const INVESTOR_KIND: Record<string, string> = { angel: 'Angel', vc: 'VC fund', accelerator: 'Accelerator', grant: 'Grant', other: 'Other' };
export const STAGE: Map = { idea: ['Idea', 'grey'], validation: ['Validation', 'blue'], mvp: ['MVP', 'amber'], launch: ['Launch', 'violet'], growth: ['Growth', 'volt'] };
export const ROLE: Record<string, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };

export const opts = (m: Map | Record<string, string>) => Object.entries(m).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v] as [string, string]);
