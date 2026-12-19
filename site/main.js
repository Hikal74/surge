document.documentElement.classList.remove('no-js');
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

const count = (el) => {
  const to = parseFloat(el.dataset.count);
  const dec = Number(el.dataset.dec ?? 0);
  if (still) return (el.textContent = to.toFixed(dec));
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 1400);
    el.textContent = (to * (1 - Math.pow(1 - k, 3))).toFixed(dec);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
};

const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      e.target.querySelectorAll('[data-count]').forEach(count);
      seen.unobserve(e.target);
    }
  },
  { rootMargin: '0px 0px -10% 0px' },
);
document.querySelectorAll('.reveal').forEach((el) => {
  const group = [...el.parentElement.children].filter((c) => c.classList.contains('reveal'));
  el.style.setProperty('--d', `${Math.min(group.indexOf(el), 6) * 0.07}s`);
  seen.observe(el);
});

const nav = document.querySelector('.nav');
const bar = document.querySelector('.progress');
const rail = document.querySelector('.rail b');
const steps = [...document.querySelectorAll('.steps li')];
const stepsBox = document.querySelector('.steps');
let ticking = false;
const onScroll = () => {
  const max = document.documentElement.scrollHeight - innerHeight;
  nav.classList.toggle('scrolled', scrollY > 8);
  bar.style.setProperty('--p', max > 0 ? (scrollY / max).toFixed(4) : 0);
  const r = stepsBox.getBoundingClientRect();
  const mid = innerHeight * 0.55;
  rail.style.setProperty('--fill', Math.max(0, Math.min(1, (mid - r.top) / r.height)).toFixed(4));
  steps.forEach((s) => s.classList.toggle('on', s.getBoundingClientRect().top < mid));
  ticking = false;
};
addEventListener(
  'scroll',
  () => {
    if (!ticking) (ticking = true), requestAnimationFrame(onScroll);
  },
  { passive: true },
);
addEventListener('resize', onScroll);
onScroll();

const links = [...document.querySelectorAll('.nav nav a')];
const spy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      links.forEach((a) => a.classList.toggle('here', a.getAttribute('href') === `#${e.target.id}`));
    }
  },
  { rootMargin: '-45% 0px -50% 0px' },
);
links.forEach((a) => {
  const s = document.querySelector(a.getAttribute('href'));
  if (s) spy.observe(s);
});

document.querySelectorAll('.card, .tile').forEach((c) =>
  c.addEventListener('pointermove', (e) => {
    const r = c.getBoundingClientRect();
    c.style.setProperty('--x', `${e.clientX - r.left}px`);
    c.style.setProperty('--y', `${e.clientY - r.top}px`);
  }),
);

const tour = document.querySelector('.tour');
const img = document.getElementById('tour-img');
const cap = document.getElementById('cap');
const tabs = [...document.querySelectorAll('.tabs button')];
tabs.forEach((b) => (new Image().src = `/img/${b.dataset.shot}.jpg`));
let current = 0;
const show = (i, user) => {
  const b = tabs[i];
  current = i;
  tabs.forEach((t) => {
    t.setAttribute('aria-selected', String(t === b));
    t.classList.remove('run');
  });
  if (!still && !user) void b.offsetWidth, b.classList.add('run');
  img.classList.add('swap');
  setTimeout(() => {
    img.src = `/img/${b.dataset.shot}.jpg`;
    img.alt = `Surge ${b.textContent} screen`;
    cap.textContent = b.dataset.cap;
    img.onload = () => img.classList.remove('swap');
  }, 220);
};
let auto = !still;
tabs.forEach((b, i) =>
  b.addEventListener('click', () => {
    auto = false;
    show(i, true);
  }),
);
tabs.forEach((b) => b.addEventListener('animationend', () => auto && show((current + 1) % tabs.length)));
tour.addEventListener('pointerenter', () => tour.classList.add('paused'));
tour.addEventListener('pointerleave', () => tour.classList.remove('paused'));
new IntersectionObserver(([e]) => {
  if (e.isIntersecting && auto && !tabs[current].classList.contains('run')) tabs[current].classList.add('run');
  tour.classList.toggle('paused', !e.isIntersecting);
}).observe(tour);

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
