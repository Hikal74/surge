import { Link } from 'react-router-dom';
import { Logo } from './Auth';

const PARTS: [string, string][] = [
  ['What we keep', 'Your name, your email and a scrambled form of your password that nobody can turn back into the real one. Plus whatever you put into your workspaces: ideas, interviews, tasks, money, investors and notes.'],
  ['Where it lives', 'In the desktop app everything stays on your computer, in one encrypted file. The key sits in your system keychain, so a copy of the file is useless on another machine. If you use a Surge server, the data lives on that server and travels over HTTPS.'],
  ['What we don’t do', 'No ads, no trackers, no analytics, no selling or sharing your data. The only cookie is the one that keeps you signed in.'],
  ['People in your workspace', 'Contacts and interview notes can be about other people. Only save what they agreed to share with you, and delete it when they ask.'],
  ['Your rights', 'You can download everything as a backup or CSV in Settings → Data, fix anything at any time, and delete your account in Settings → General. Deleting it removes your workspaces that nobody else uses, right away.'],
  ['Under 18?', 'Ask a parent or guardian before you sign up. They agree to this notice together with you.'],
  ['The law', 'We follow the Law of the Republic of Kazakhstan “On Personal Data and Their Protection”. Questions go to the issues page of the Surge repository on GitHub.'],
];

export function Privacy() {
  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'start center', padding: '8vh 20px' }}>
      <article className="col gap-24" style={{ width: 'min(640px, 100%)' }}>
        <Link to="/register">
          <Logo />
        </Link>
        <div>
          <h1>Privacy</h1>
          <p className="muted" style={{ marginTop: 6 }}>Short version: your data is yours, and we don’t look at it.</p>
        </div>
        {PARTS.map(([h, p]) => (
          <section key={h} className="col gap-8">
            <h3 style={{ margin: 0 }}>{h}</h3>
            <p className="muted" style={{ lineHeight: 1.65 }}>{p}</p>
          </section>
        ))}
      </article>
    </div>
  );
}
