import './styles.css';
import { loadLang } from './lib/i18n';

try {
  document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light';
} catch {}

loadLang().then(() => import('./app'));
