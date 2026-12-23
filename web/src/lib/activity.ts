import { lang, tr } from './i18n';

const KEYS = [
  'Removed a member',
  'Updated workspace settings',
  'Completed “{0}”',
  'Reopened “{0}”',
  'Turned on the automation “{0}”',
  'Paused the automation “{0}”',
  'Added the app “{0}”',
  'Added the table “{0}” to {1}',
  'Added “{0}” to {1}',
  'Changed a member role to {0}',
  'Changed the {0} connection',
  'Changed the automation “{0}”',
  'Changed the table “{0}”',
  'Changed #{0}',
  'Changed {0} on “{1}”',
  'Closed #{0}',
  'Commented on “{0}”',
  'Connected {0}',
  'Created an {0} invite link',
  'Created the key “{0}”',
  'Deleted the space “{0}”',
  'Deleted “{0}” from {1}',
  'Disconnected {0}',
  'Edited the {0} slide',
  'Imported {0} {1} from CSV',
  'Linked {0} hypothesis(es) to an interview',
  'Linked “{0}” and “{1}”',
  'Made a new webhook address for “{0}”',
  'Made the space “{0}”',
  'Moved “{0}”',
  'Opened #{0}',
  'Ran {0} in {1}',
  'Recorded {0} for {1}',
  'Removed the app “{0}”',
  'Removed the automation “{0}”',
  'Removed the table “{0}”',
  'Renamed a space to “{0}”',
  'Restored “{0}” on {1}',
  'Revoked the key “{0}”',
  'Saved version “{0}” of {1}',
  'Sent a message through {0}',
  'Set up the automation “{0}”',
  'Turned off the {0} link',
  'Turned on the {0} link',
  'Unlinked “{0}” and “{1}”',
  'Updated the app “{0}”',
  '“{0}” gave you the task “{1}”',
  '{0} mentioned you in {1}: {2}',
  '{0} replied on “{1}”: {2}',
  '{0} gave you the task “{1}”',
  '{0} put you on “{1}” in {2}',
  '{0} left',
  'Added {0}',
  'Deleted {0}',
  'Updated {0}',
];

const esc = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const RULES = KEYS.map((k) => [new RegExp(`^${esc(k).replace(/\{\d\}/g, '([\\s\\S]+?)')}$`), k] as const);

const thing = (s: string) => {
  let m = s.match(/^(idea|hypothesis|experiment|milestone|task|event|doc|canvas) (“[\s\S]*”)$/);
  if (m) return `${tr(m[1])} ${m[2]}`;
  m = s.match(/^(contact|metric|investor) ([\s\S]+)$/);
  if (m) return `${tr(m[1])} ${m[2]}`;
  m = s.match(/^interview with ([\s\S]+) on ([\d-]+)$/);
  if (m) return tr('interview with {0} on {1}', m[1], m[2]);
  m = s.match(/^interview on ([\d-]+)$/);
  if (m) return tr('interview on {0}', m[1]);
  m = s.match(/^(income|expense) ([\s\S]+)$/);
  if (m) return `${tr(m[1])} ${m[2]}`;
  return s;
};

export function trActivity(s: string) {
  if (lang === 'en' || s.length > 300) return s;
  for (const [re, k] of RULES) {
    const m = s.match(re);
    if (m) return tr(k, ...m.slice(1).map(thing));
  }
  return s;
}
