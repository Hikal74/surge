import type { Field } from './fields';

type Template = { key: string; name: string; icon: string; color: string; description: string; types: { name: string; title: string; fields: Field[]; views: unknown[] }[] };

const opts = (...values: [string, string][]) => values.map(([value, color]) => ({ value, color: color as any }));
const f = (key: string, name: string, type: Field['type'], extra: Partial<Field> = {}): Field => ({ key, name, type, required: false, ...extra });

export const TEMPLATES: Template[] = [
  {
    key: 'hiring',
    name: 'Hiring',
    icon: 'user-plus',
    color: 'orchid',
    description: 'Candidates from first contact to offer.',
    types: [
      {
        name: 'Candidates',
        title: 'name',
        fields: [
          f('name', 'Name', 'text', { required: true }),
          f('role', 'Role', 'text'),
          f('stage', 'Stage', 'select', { options: opts(['Applied', 'grey'], ['Screen', 'sky'], ['Interview', 'navy'], ['Offer', 'orchid'], ['Hired', 'green'], ['Rejected', 'red']) }),
          f('owner', 'Owner', 'person'),
          f('rating', 'Rating', 'rating'),
          f('email', 'Email', 'email'),
          f('cv', 'CV link', 'url'),
          f('next', 'Next step on', 'date'),
          f('notes', 'Notes', 'long'),
        ],
        views: [{ kind: 'board', group: 'stage' }, { kind: 'table' }],
      },
    ],
  },
  {
    key: 'suppliers',
    name: 'Suppliers',
    icon: 'truck',
    color: 'sky',
    description: 'Who you buy from, what it costs, and when contracts end.',
    types: [
      {
        name: 'Suppliers',
        title: 'name',
        fields: [
          f('name', 'Name', 'text', { required: true }),
          f('category', 'Category', 'select', { options: opts(['Ingredients', 'amber'], ['Packaging', 'sky'], ['Logistics', 'navy'], ['Software', 'orchid'], ['Other', 'grey']) }),
          f('contact', 'Contact person', 'text'),
          f('phone', 'Phone', 'phone'),
          f('monthly', 'Monthly cost', 'money'),
          f('contract_end', 'Contract ends', 'date'),
          f('reliable', 'Reliable', 'check'),
          f('notes', 'Notes', 'long'),
        ],
        views: [{ kind: 'table' }, { kind: 'board', group: 'category' }],
      },
    ],
  },
  {
    key: 'content',
    name: 'Content calendar',
    icon: 'megaphone',
    color: 'blush',
    description: 'Posts, videos and articles from idea to published.',
    types: [
      {
        name: 'Posts',
        title: 'title',
        fields: [
          f('title', 'Title', 'text', { required: true }),
          f('channel', 'Channel', 'multi', { options: opts(['Instagram', 'orchid'], ['TikTok', 'navy'], ['Telegram', 'sky'], ['LinkedIn', 'blush'], ['Website', 'grey']) }),
          f('status', 'Status', 'select', { options: opts(['Idea', 'grey'], ['Writing', 'sky'], ['Ready', 'amber'], ['Published', 'green']) }),
          f('publish_on', 'Publish on', 'date'),
          f('owner', 'Owner', 'person'),
          f('link', 'Link', 'url'),
          f('reach', 'Reach', 'number'),
        ],
        views: [{ kind: 'calendar', date: 'publish_on' }, { kind: 'board', group: 'status' }, { kind: 'table' }],
      },
    ],
  },
  {
    key: 'grants',
    name: 'Grants and competitions',
    icon: 'trophy',
    color: 'amber',
    description: 'Deadlines, amounts and what each one needs.',
    types: [
      {
        name: 'Applications',
        title: 'name',
        fields: [
          f('name', 'Programme', 'text', { required: true }),
          f('amount', 'Amount', 'money'),
          f('deadline', 'Deadline', 'date'),
          f('status', 'Status', 'select', { options: opts(['Found', 'grey'], ['Preparing', 'sky'], ['Submitted', 'navy'], ['Won', 'green'], ['Lost', 'red']) }),
          f('link', 'Link', 'url'),
          f('needs', 'What they ask for', 'long'),
        ],
        views: [{ kind: 'board', group: 'status' }, { kind: 'calendar', date: 'deadline' }, { kind: 'table' }],
      },
    ],
  },
  {
    key: 'okrs',
    name: 'OKRs',
    icon: 'target',
    color: 'navy',
    description: 'Quarterly objectives and the key results that prove them.',
    types: [
      {
        name: 'Key results',
        title: 'result',
        fields: [
          f('result', 'Key result', 'text', { required: true }),
          f('objective', 'Objective', 'text'),
          f('quarter', 'Quarter', 'select', { options: opts(['Q1', 'sky'], ['Q2', 'orchid'], ['Q3', 'amber'], ['Q4', 'navy']) }),
          f('progress', 'Progress', 'percent'),
          f('owner', 'Owner', 'person'),
          f('confidence', 'Confidence', 'rating'),
        ],
        views: [{ kind: 'table' }, { kind: 'board', group: 'quarter' }],
      },
    ],
  },
  {
    key: 'support',
    name: 'Customer support',
    icon: 'lifebuoy',
    color: 'green',
    description: 'Requests and bugs from customers, until they are solved.',
    types: [
      {
        name: 'Tickets',
        title: 'subject',
        fields: [
          f('subject', 'Subject', 'text', { required: true }),
          f('customer', 'Customer', 'text'),
          f('priority', 'Priority', 'select', { options: opts(['Low', 'grey'], ['Normal', 'sky'], ['High', 'amber'], ['Urgent', 'red']) }),
          f('status', 'Status', 'select', { options: opts(['New', 'sky'], ['Working', 'amber'], ['Waiting', 'grey'], ['Solved', 'green']) }),
          f('owner', 'Owner', 'person'),
          f('details', 'Details', 'long'),
        ],
        views: [{ kind: 'board', group: 'status' }, { kind: 'table' }],
      },
    ],
  },
];
