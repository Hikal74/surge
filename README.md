# Surge

Surge is a workspace for people who are starting a company.

If you've ever tried to start something, you know how scattered it gets. Interview notes sit in a phone, the numbers live in a spreadsheet nobody updates, the pitch is a slide deck from two months ago, and the actual plan is mostly in someone's head. So we built one place for all of it, where the pieces know about each other. Log an interview and it sits next to the hypothesis it was testing. Add an expense and your runway changes on the home screen.

You can use it in the browser or install it on Mac and Windows. The desktop version works with no internet at all, and it keeps your data encrypted on your own computer. When you're back online, connected tools catch up by themselves, and if your team shares a Surge server you can point the desktop app at it from File → Data and devices.

On the desktop, Surge opens as a small hub. Pick a part, like the focus timer, your tasks, team chat, a metric or any app you've connected, and it floats as its own little window above everything else, even a browser or a full-screen video. Option-Shift-G lets you look and click through them, and Option-Shift-H hides them all. The full workspace is still one click away.

Right now Surge is in a closed beta. New accounts need a beta key: you type it in once with your name, and after that the key is all you need to sign in. Accounts that already exist keep signing in with email and password.

Surge speaks English, Kazakh and Russian. It picks the language of your system the first time, and you can switch at the bottom of the sidebar.

## What you can do with it

- Write down ideas and score them, then work one out on a lean canvas
- Keep track of the customers you talk to, your interviews and the hypotheses you're testing
- Run experiments and record whether they worked
- Plan milestones and move tasks across a board, with a calendar next to it
- Follow a few key metrics, your cash and burn rate, and how many months of runway are left
- Manage investor conversations and build the pitch section by section
- Follow step-by-step playbooks, for example validating a problem or registering an LLP in Kazakhstan
- Open several of these side by side on the Desk, snap them into halves and keep separate spaces for different work
- Build your own apps when the built-in parts aren't enough: hiring, suppliers, a content calendar, grants, or anything else. You pick the fields and look at them as a table, a board, a calendar or a gallery, and any record can link to any other record in the workspace
- Invite co-founders as owners, editors or viewers, share a read-only link, and subscribe to the calendar from your phone
- Talk in team channels, comment on anything and @mention people. Everyone gets an inbox for mentions, replies and tasks given to them, and you can see who's online and what they're looking at. Changes show up for the whole team straight away, without reloading
- Link anything to anything: a task to the people you need to call, an idea to a supplier in one of your apps. Every record shows what it is connected to, the Graph shows the whole workspace at once, and search covers your own apps too
- See what actually happened in Insights: twelve weeks of activity, where the work went, who did it and how your automations are doing
- Set up automations: when something happens (a task is finished, an investor says yes, a metric crosses a line, another tool calls Surge) or on a schedule, Surge creates tasks, adds or updates records, notifies people, posts in a channel, records a metric or sends the data on to another service. Every run is kept in a history you can check
- Connect the tools you already use: Stripe, GitHub, Google Sheets, a Telegram bot or any web API that returns JSON. Their data turns into apps and metrics inside Surge and stays up to date on its own. Claude, ChatGPT and Higgsfield plug in the same way
- Put everything on one board in Studio. Every tool, number, assistant and page opens as a window, and you wire windows together so the data flows between them: Stripe and Telegram into a chart and an analysis, the analysis into Claude, Claude's answer into your roadmap and back out through Telegram. Surge looks for trends, odd days and which number moves first, and once a chain works you can make it run every Monday
- Connect almost any software. Paste the MCP address of an app (Notion, Slack, Linear, Figma and thousands of others publish one) and its actions turn into a Studio window. In the desktop app you can also run MCP programs that live on your computer and your own Mac Shortcuts, which reach Music, Notes, Reminders, Mail and most other Mac apps. Each action can take data from the windows wired into it, run by itself when that data changes, or become a step in an automation
- In the desktop app, put a whole Studio board onto your real desktop. Every window becomes a separate window you can place anywhere, and the wires between them are drawn across the screen while Surge is in front
- Connect your own scripts, spreadsheets and devices with API keys, so a door counter or a sales script can feed your metrics directly

Every part of the app lets you create, view, edit, delete and list what's in it. You can export a whole workspace as a backup file or individual tables as CSV, and import the backup into any other copy of Surge.

## Download

Installers for macOS (Apple Silicon and Intel) and Windows are on the [Releases page](https://github.com/Hikal74/surge/releases/latest).

They aren't signed with a paid developer certificate yet, so the first launch shows a warning. On a Mac, right-click Surge in Applications and choose Open. On Windows, click "More info" and then "Run anyway". You can compare the file you downloaded with `SHA256SUMS.txt` on the same page if you want to be sure it's ours.

## Running it from the source code

You'll need Node.js 22.13 or newer. We use Node 24. Nothing else has to be installed, because the database is the SQLite that ships with Node.

```sh
npm install
npm run build
npm start
```

Then open http://localhost:4000 and create an account.

Some other commands that might be useful:

| Command | What it does |
|---|---|
| `npm run dev` | Starts the server and the website with live reload |
| `npm run seed` | Fills the database with a demo startup and prints the login |
| `npm test` | Runs the API tests |
| `npm run e2e` | Clicks through the real app in Chrome (set `CHROME_PATH` if Chrome isn't in the usual place) |
| `npm run desktop` | Opens the desktop app |
| `npm run installers` | Builds the Mac and Windows installers into `desktop/out` |

The server reads a few environment variables. `PORT` defaults to 4000 and `DB_PATH` to `server/data/surge.db`. `NODE_ENV=production` turns on secure cookies for HTTPS. If you set `DATA_KEY` to 64 hex characters, the database is stored encrypted on disk. You can make one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, and you should keep it somewhere safe, because without it the data can't be read.

## Connecting other tools

Owners can make keys in Settings → Connections. A key belongs to one workspace and has one of three levels: it can only send numbers, read everything, or read and write like an editor. No key can touch the team, sharing settings or other keys. We only store a hash of each key, so copy it when it's shown.

Sending a reading to a metric looks like this:

```sh
curl -X POST https://your-surge/api/push \
  -H "Authorization: Bearer srg_..." \
  -H "Content-Type: application/json" \
  -d '{"metric": "Visitors", "value": 1, "mode": "add"}'
```

`"mode": "add"` adds to today's number and `"set"` replaces it. You can also send several at once with `{"values": {"Visitors": 12, "Sales": 3}}`, and pick a date with `"on": "2027-01-15"`. To read data, send the same header to the normal API, for example `GET /api/workspaces/1/metrics`.

Assistants like Claude Code, Claude Desktop or Cursor can work in Surge over MCP. Point them at `/api/mcp` with a key:

```sh
claude mcp add --transport http surge https://your-surge/api/mcp --header "Authorization: Bearer srg_..."
```

A read key lets them search, open records with their links and check metrics. A write key also lets them add tasks, ideas and app records and link things. Everything they change shows up in the activity log, marked as coming from a key.

Keys for Stripe, GitHub, Telegram and the AI tools go under Connect, not here. They're encrypted with AES-256-GCM before they're saved, used only by the server and never sent back to a browser. Outgoing requests only go to public https addresses.

In the desktop app, devices on your Wi-Fi can't reach Surge until you turn it on under File → Data and devices. That opens port 47220 for sending numbers only, and only keys made for sending numbers work there.

## How it's put together

The code is split into four folders:

- `server` is the API, written in TypeScript with Express 5 and zod. It uses Node's built-in `node:sqlite` with plain SQL migrations, and it's tested with vitest and supertest.
- `web` is the interface, built with React 19, Vite, React Router, TanStack Query, Motion, cmdk and Phosphor icons. It works offline as a PWA.
- `desktop` is the Electron app. It runs the same server inside the app, bound to your computer only, and opens the same interface.
- `e2e` holds the browser tests, which drive Chrome through puppeteer-core.

## Security

We took this part seriously, because a lot of small apps have been broken into lately.

- Passwords are hashed with scrypt.
- Sessions live in an HttpOnly, SameSite=Strict cookie, and we only store a hash of them.
- Logins and sign-ups are rate limited, and so are wrong API keys.
- Every request is checked against the workspace it belongs to, and a strict Content Security Policy is in place.
- The desktop app encrypts its database with AES-256-GCM, using a key kept in the system keychain.
- The desktop app checks its own files on every start and refuses to run if they've been changed.
- Nobody can attach a debugger to the installed app.

If you find a problem, please open an issue.

## Privacy

Signing up asks for your consent, and you can export or delete your account at any time from Settings. The full notice is on the `/privacy` page of the app.
