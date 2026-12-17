document.documentElement.classList.remove('no-js');
const reveals = document.querySelectorAll('.reveal');
const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      seen.unobserve(e.target);
    }
  },
  { rootMargin: '0px 0px -8% 0px' },
);
reveals.forEach((el) => {
  const group = [...el.parentElement.children].filter((c) => c.classList.contains('reveal'));
  el.style.setProperty('--d', `${Math.min(group.indexOf(el), 6) * 0.07}s`);
  seen.observe(el);
});

const nav = document.querySelector('.nav');
const hero = document.querySelector('.hero-shot');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let ticking = false;
const onScroll = () => {
  nav.classList.toggle('scrolled', scrollY > 8);
  if (hero && !still) {
    const r = hero.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (r.top - innerHeight * 0.15) / (innerHeight * 0.6)));
    hero.style.setProperty('--tilt', t.toFixed(3));
  }
  ticking = false;
};
addEventListener('scroll', () => {
  if (!ticking) requestAnimationFrame(onScroll), (ticking = true);
}, { passive: true });
onScroll();

document.querySelectorAll('.card').forEach((c) =>
  c.addEventListener('pointermove', (e) => {
    const r = c.getBoundingClientRect();
    c.style.setProperty('--x', `${e.clientX - r.left}px`);
    c.style.setProperty('--y', `${e.clientY - r.top}px`);
  }),
);

const tour = document.getElementById('tour');
const cap = document.getElementById('cap');
const tabs = [...document.querySelectorAll('.tabs button')];
tabs.forEach((b) => new Image().src = `/img/${b.dataset.shot}.jpg`);
tabs.forEach((b) =>
  b.addEventListener('click', () => {
    if (b.getAttribute('aria-selected') === 'true') return;
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t === b)));
    tour.classList.add('swap');
    setTimeout(() => {
      tour.src = `/img/${b.dataset.shot}.jpg`;
      tour.alt = `Surge ${b.textContent} screen`;
      cap.textContent = b.dataset.cap;
      tour.onload = () => tour.classList.remove('swap');
    }, 200);
  }),
);

const detect = async () => {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return 'win';
  if (!/Mac/.test(ua) || /iPhone|iPad/.test(ua) || navigator.maxTouchPoints > 1) return null;
  try {
    const h = await navigator.userAgentData?.getHighEntropyValues(['architecture']);
    if (h?.architecture === 'x86') return 'mac-intel';
  } catch {}
  return 'mac-arm';
};
detect().then((os) => {
  const card = os && document.querySelector(`.dl[data-os="${os}"]`);
  if (!card) return;
  card.classList.add('mine');
  const primary = document.getElementById('primary');
  primary.href = card.href;
  primary.textContent = os === 'win' ? 'Download for Windows' : 'Download for Mac';
});
