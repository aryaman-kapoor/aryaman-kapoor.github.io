// Light / dark switch, chosen by the visitor and remembered.
// The new theme spreads out in a circle from the button (View Transitions API);
// browsers without it get a short colour fade instead.
(() => {
  const root = document.documentElement;
  const btn = document.getElementById('modeBtn');
  if (!btn) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  const label = m => btn.setAttribute('aria-label', m === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  const apply = m => {
    root.dataset.mode = m;
    label(m);
    try { localStorage.setItem('mode', m); } catch (e) {}
  };
  label(root.dataset.mode);

  btn.addEventListener('click', () => {
    const next = root.dataset.mode === 'dark' ? 'light' : 'dark';

    if (reduce.matches) { apply(next); return; }

    if (!document.startViewTransition) {
      root.classList.add('fading');
      apply(next);
      setTimeout(() => root.classList.remove('fading'), 500);
      return;
    }

    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

    const t = document.startViewTransition(() => apply(next));
    t.ready.then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)', pseudoElement: '::view-transition-new(root)' }
      );
    });
  });
})();
