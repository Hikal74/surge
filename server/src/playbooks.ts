export type Step = { key: string; title: string; detail: string; link?: string };
export type Playbook = { key: string; title: string; blurb: string; steps: Step[] };

export const PLAYBOOKS: Playbook[] = [
  {
    key: 'validate',
    title: 'Validate the problem',
    blurb: 'Prove people have the problem before building.',
    steps: [
      { key: 'segment', title: 'Pick one customer segment', detail: 'Narrow enough to name 20 real people in it.' },
      { key: 'hypotheses', title: 'Write 3 problem hypotheses', detail: 'Statements that can be proven wrong.' },
      { key: 'interviews', title: 'Run 10 interviews', detail: 'Ask about past behaviour, not opinions about your idea.' },
      { key: 'synthesis', title: 'Mark each hypothesis validated or invalidated', detail: 'Use the evidence you linked from interviews.' },
      { key: 'smoke', title: 'Run a smoke test', detail: 'A landing page or pre-order with a clear call to action.' },
      { key: 'pricing', title: 'Test a price', detail: 'Ask for money or a commitment, not for compliments.' },
    ],
  },
  {
    key: 'mvp',
    title: 'Ship the first version',
    blurb: 'From validated problem to something people use.',
    steps: [
      { key: 'scope', title: 'Cut scope to one core job', detail: 'Everything else goes to a later milestone.' },
      { key: 'milestone', title: 'Create an MVP milestone with dated tasks', detail: 'Two to six weeks is a healthy range.' },
      { key: 'metric', title: 'Choose a north-star metric', detail: 'One number that shows customers get value.' },
      { key: 'users', title: 'Onboard the first 10 users by hand', detail: 'Do things that do not scale.' },
      { key: 'feedback', title: 'Log feedback as interviews', detail: 'Keep evidence in one place.' },
    ],
  },
  {
    key: 'ie',
    title: 'Register as an individual entrepreneur (KZ)',
    blurb: 'The fastest legal form for a solo founder in Kazakhstan.',
    steps: [
      { key: 'eds', title: 'Get an electronic digital signature (EDS)', detail: 'Issued free by the National Certification Centre.', link: 'https://pki.gov.kz' },
      { key: 'notify', title: 'Submit the start-of-activity notice on eGov', detail: 'Search for registering as an individual entrepreneur.', link: 'https://egov.kz' },
      { key: 'regime', title: 'Choose a tax regime', detail: 'Check the current rules with the State Revenue Committee before choosing.', link: 'https://kgd.gov.kz' },
      { key: 'bank', title: 'Open a business bank account', detail: 'Keep personal and business money apart from day one.' },
      { key: 'pos', title: 'Set up an online cash register if you take payments', detail: 'Required for most cash and card sales.' },
      { key: 'deadlines', title: 'Add declaration deadlines to the calendar', detail: 'Surge sends them to your phone through the calendar feed.' },
    ],
  },
  {
    key: 'llp',
    title: 'Register an LLP (KZ)',
    blurb: 'For co-founders, investment and shared ownership.',
    steps: [
      { key: 'name', title: 'Agree on name, founders and shares', detail: 'Write the split down before registering.' },
      { key: 'charter', title: 'Prepare the charter', detail: 'A standard charter is enough for most early companies.' },
      { key: 'register', title: 'Register the legal entity on eGov', detail: 'Every founder signs with their EDS.', link: 'https://egov.kz' },
      { key: 'bin', title: 'Receive the BIN and open a bank account', detail: 'The business identification number arrives after registration.' },
      { key: 'director', title: 'Appoint a director and an accountant', detail: 'One person can hold both roles early on.' },
      { key: 'agreement', title: 'Sign a founders agreement', detail: 'Vesting, roles and what happens if someone leaves.' },
    ],
  },
  {
    key: 'hub',
    title: 'Join Astana Hub',
    blurb: 'Tech park status with tax and visa benefits for IT companies.',
    steps: [
      { key: 'fit', title: 'Check that your activity is on the priority list', detail: 'Read the current requirements first.', link: 'https://astanahub.com' },
      { key: 'docs', title: 'Prepare company and product documents', detail: 'Registration, description of the product and team.' },
      { key: 'apply', title: 'Apply for participant status', detail: 'Applications are online.', link: 'https://astanahub.com' },
      { key: 'report', title: 'Calendar the reporting duties', detail: 'Status needs regular reporting to keep.' },
    ],
  },
  {
    key: 'grant',
    title: 'Apply for an innovation grant',
    blurb: 'Non-dilutive money from QazInnovations and similar programmes.',
    steps: [
      { key: 'call', title: 'Find an open call that fits', detail: 'Calls and conditions change every year.', link: 'https://qazinnovations.gov.kz' },
      { key: 'budget', title: 'Prepare a project budget', detail: 'Use the Finance page for the numbers.' },
      { key: 'plan', title: 'Write the project plan and milestones', detail: 'Reuse your roadmap milestones.' },
      { key: 'submit', title: 'Submit before the deadline', detail: 'Add the deadline to the calendar now.' },
      { key: 'track', title: 'Track the decision in the investor pipeline', detail: 'Add the grant as an investor of kind grant.' },
    ],
  },
  {
    key: 'raise',
    title: 'Raise a pre-seed round',
    blurb: 'From deck to money in the bank.',
    steps: [
      { key: 'deck', title: 'Finish every pitch slide', detail: 'Problem to ask, ten slides.' },
      { key: 'list', title: 'Build a list of 30 investors', detail: 'Angels, funds and accelerators that invest at your stage.' },
      { key: 'intros', title: 'Get warm introductions', detail: 'Ask founders they backed.' },
      { key: 'room', title: 'Prepare a data room', detail: 'Cap table, financials, metrics, legal documents.' },
      { key: 'terms', title: 'Review terms with a lawyer', detail: 'Before signing anything.' },
    ],
  },
];

export const SLIDES = [
  ['problem', 'Problem'],
  ['solution', 'Solution'],
  ['why_now', 'Why now'],
  ['market', 'Market'],
  ['product', 'Product'],
  ['model', 'Business model'],
  ['traction', 'Traction'],
  ['competition', 'Competition'],
  ['team', 'Team'],
  ['ask', 'The ask'],
] as const;
