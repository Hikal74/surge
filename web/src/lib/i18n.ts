export type Lang = 'en' | 'kk' | 'ru';
export const LANGS: [Lang, string][] = [
  ['en', 'English'],
  ['kk', 'Қазақша'],
  ['ru', 'Русский'],
];

const pick = (): Lang => {
  try {
    const s = localStorage.getItem('lang');
    if (s === 'en' || s === 'kk' || s === 'ru') return s;
  } catch {}
  const n = navigator.language.slice(0, 2);
  return n === 'kk' || n === 'ru' ? n : 'en';
};

export const lang = pick();
export const locale = lang === 'kk' ? 'kk-KZ' : lang === 'ru' ? 'ru-RU' : 'en-GB';
let dict: Record<string, string> = {};
const tellDesktop = (l: Lang) => (window as { surgeDesktop?: { setLang?: (l: string) => void } }).surgeDesktop?.setLang?.(l);

export async function loadLang() {
  document.documentElement.lang = lang;
  tellDesktop(lang);
  if (lang !== 'en') dict = (await (lang === 'ru' ? import('../i18n/ru.json') : import('../i18n/kk.json'))).default;
}

export const tr = (s: string, ...v: (string | number)[]) => {
  const r = dict[s] ?? s;
  return v.length ? r.replace(/\{(\d)\}/g, (_, i) => String(v[+i] ?? '')) : r;
};

export function setLang(l: Lang) {
  try {
    localStorage.setItem('lang', l);
  } catch {}
  tellDesktop(l);
  location.reload();
}
