// The planner behind the Plan tab: its own menu, its own pages, and a Back button to the main menu.
// Everything is a small record { k: kind, at: time of last change, ... } kept in one map. Changes are saved on
// this device first, then synced through the server (data/plan.json); the newest copy of a record wins.
// Text from records is only ever shown as text, never as HTML.
window.Planner = (() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, ...kids) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.append(...kids.filter(k => k != null && k !== false));
    return n;
  };
  const btn = (cls, label, fn) => { const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const SVG = 'http://www.w3.org/2000/svg';
  const draw = (tag, attrs, ...kids) => {
    const n = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    n.append(...kids);
    return n;
  };
  const icon = d => draw('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'pi' }, draw('path', { d }));
  const calmer = matchMedia('(prefers-reduced-motion:reduce)'), small = matchMedia('(max-width:760px)');
  const EASE = 'cubic-bezier(.2, .8, .2, 1)';
  const move = (n, frames, opts) => n.animate(frames, { easing: EASE, fill: 'backwards', ...opts, ...(calmer.matches ? { duration: 1, delay: 0 } : {}) });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  // ---------- dates ----------
  // Weeks run Monday to Sunday and belong to the year their Sunday is in, so week 1 holds January 1.
  let example = false;
  const now = () => example ? new Date(2027, 3, 15, 10, 30) : new Date();
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const day = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const today = () => key(now());
  const mondayOf = d => plus(d, -((d.getDay() + 6) % 7));
  const yearOf = d => plus(mondayOf(d), 6).getFullYear();
  const week1 = y => mondayOf(new Date(y, 0, 1));
  const daysApart = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  const weekNo = d => Math.floor(daysApart(week1(yearOf(d)), d) / 7) + 1;
  const weeksIn = y => daysApart(week1(y), week1(y + 1)) / 7;
  const show = (d, o) => d.toLocaleDateString(undefined, o);
  const short = d => show(d, { month: 'short', day: 'numeric' });
  const long = d => show(d, { month: 'long', day: 'numeric' });
  const range = mon => `${long(mon)} to ${plus(mon, 6).getMonth() === mon.getMonth() ? plus(mon, 6).getDate() : long(plus(mon, 6))}`;
  const wd = (d, s = 'short') => show(d, { weekday: s });

  // ---------- records ----------
  const STORE = 'dash-plan';
  let mine = {}, recs = mine;
  try { mine = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) {}
  recs = mine;
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(mine)); } catch (e) {} };
  const id = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const get = i => recs[i] && !recs[i].del ? recs[i] : null;
  const all = k => Object.entries(recs).filter(([, r]) => r && r.k === k && !r.del).map(([i, r]) => ({ id: i, ...r }));
  const put = (i, change) => {
    const { wait, ...old } = recs[i] || {};
    recs[i] = { ...old, ...change, at: Math.max(Date.now(), (old.at || 0) + 1) };
    if (example) return;
    recs[i].wait = true;
    keep();
    clearTimeout(sendTimer); sendTimer = setTimeout(send, 1200);   // a few quick changes go as one save
  };
  const merge = theirs => {
    let changed = false;
    Object.entries(theirs || {}).forEach(([i, r]) => {
      if (!r || typeof r.at !== 'number') return;
      const m = mine[i];
      if (m && m.at >= r.at) return;
      mine[i] = r; changed = true;
    });
    if (changed) keep();
    return changed;
  };
  let sending = null, sendTimer = 0;
  const note = msg => { $('planNote').textContent = msg; $('planNote').hidden = !msg; };
  const send = () => {
    clearTimeout(sendTimer);
    if (sending) return sending.then(send);
    const wait = Object.entries(mine).filter(([, r]) => r.wait).slice(0, 100);
    if (!wait.length) return Promise.resolve(true);
    sending = (async () => {
      let r = { ok: false };
      try {
        const res = await fetch('/api/plan', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: Object.fromEntries(wait.map(([i, { wait: w, ...x }]) => [i, x])) }) });
        if (res.status === 401) { location.href = '/login'; return false; }
        r = { ...(await res.json().catch(() => ({}))), ok: res.ok };
      } catch (e) {}
      if (!r.ok) { note(r.error || "Couldn't sync your plan. It's saved on this device and will sync later."); return false; }
      note('');
      let news = false;
      wait.forEach(([i, was]) => {
        if (mine[i].at !== was.at) return;   // changed again while this was on its way
        const got = r.records[i];
        if (got && got.at > was.at) news = true;
        mine[i] = got || mine[i]; delete mine[i].wait;
      });
      keep();
      if (news) refresh();
      return true;
    })();
    const ok = sending;
    return ok.then(good => { sending = null; return good && Object.values(mine).some(r => r.wait) ? send() : good; });
  };
  const load = data => { if (merge(data && data.records)) refresh(); send(); };
  const pull = async () => {
    try {
      const r = await fetch('/api/data/plan', { cache: 'no-store', credentials: 'same-origin' });
      if (r.ok) load((await r.json()).data);
    } catch (e) {}
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (Object.values(mine).some(r => r.wait)) send(); } else pull(); });
  // Signing out leaves nothing behind on this device, unless something hasn't been saved yet.
  const forget = async () => {
    const safe = await Promise.race([send(), new Promise(r => setTimeout(r, 6000, false))]);
    if (safe && !Object.values(mine).some(r => r.wait)) try { localStorage.removeItem(STORE); } catch (e) {}
  };

  // ---------- what the numbers mean ----------
  const byOrder = (a, b) => (a.o || 0) - (b.o || 0);
  const goals = () => all('goal').sort(byOrder);
  const habits = () => all('habit').sort(byOrder);
  const tasksOn = d => all('task').filter(t => t.d === d).sort(byOrder);
  const stepsOf = g => all('task').filter(t => t.g === g).sort(byOrder);
  const ticked = (h, d) => { const r = get('day-' + d); return !!(r && Array.isArray(r.h) && r.h.includes(h)); };
  const share = (done, of) => of ? Math.round(done / of * 100) : 0;
  const goalPct = (g, also) => { const s = stepsOf(g); return share(s.filter(t => t.done || t.id === also).length, s.length); };
  const streak = h => {
    let d = now(), n = 0;
    if (!ticked(h, key(d))) d = plus(d, -1);   // today still counts as open
    while (ticked(h, key(d)) && n < 3000) { n++; d = plus(d, -1); }
    return n;
  };
  const weekStats = mon => {
    let done = 0, of = 0, tasks = 0, tasksDone = 0;
    const hs = habits(), at = {};
    all('task').forEach(t => { if (t.d) (at[t.d] = at[t.d] || []).push(t); });
    for (let i = 0; i < 7; i++) {
      const d = key(plus(mon, i));
      (at[d] || []).forEach(t => { tasks++; if (t.done) tasksDone++; });
      hs.forEach(h => { if (d >= (h.from || '')) { of++; if (ticked(h.id, d)) done++; } });
    }
    const habitsOnly = !tasks && !done;
    return { done: done + tasksDone, of: habitsOnly && plus(mon, 6) < now() ? 0 : of + tasks, open: tasks - tasksDone, tasks };
  };
  let dues = [], events = [];
  const exampleDues = [['English essay', 'ENGL 1106', 16, 23], ['MATH 2405H final', 'MATH 2405H', 26, 10], ['Project 4', 'CS 2114', 30, 23]].map(([title, course, d, h]) => ({ title, course, due: new Date(2027, 3, d, h) }));
  const dueList = () => example ? exampleDues : dues;
  const nextDue = () => {
    const list = dueList().filter(i => !i.done).map(i => ({ ...i, due: new Date(i.due) }));
    all('goal').forEach(g => { if (g.by && goalPct(g.id) < 100) list.push({ title: g.t, due: day(g.by) }); });
    return list.filter(i => key(i.due) >= today()).sort((a, b) => a.due - b.due)[0];
  };

  // ---------- 2027, cut into weeks ----------
  const DIGITS = [
    'M64.3 170Q48.6 170 36.6 164.2Q24.6 158.4 16.4 147.5Q8.2 136.6 4.1 121.2Q0 105.8 0 86.5Q0 58.8 7.6 39.5Q15.2 20.3 29.9 10.1Q44.5 0 65.7 0Q86.7 0 101 10Q115.3 20 122.7 39.2Q130 58.3 130 85.5Q130 105 125.8 120.6Q121.6 136.1 113.3 147.1Q105 158.1 92.7 164.1Q80.4 170 64.3 170ZM65.5 138.1Q72 138.1 76.6 135Q81.1 131.9 84 125.6Q86.9 119.3 88.2 109.7Q89.6 100.1 89.6 87.2Q89.6 68.9 87 56.7Q84.5 44.5 79.1 38.3Q73.7 32.1 64.8 32.1Q56.3 32.1 50.9 38.1Q45.5 44 43 55.8Q40.4 67.7 40.4 85.7Q40.4 98.8 41.9 108.6Q43.3 118.4 46.5 124.9Q49.6 131.5 54.3 134.8Q59 138.1 65.5 138.1Z',
    'M45.8 170V57.2H0V21.4Q21.3 21.4 36.1 17.6Q51 13.9 56.2 0H130V170Z',
    'M1.8 170V128.1L64.4 86Q69.8 82.5 73.9 78.6Q78 74.7 80.8 70.4Q83.6 66.1 85.1 61.7Q86.7 57.3 86.7 52.5Q86.7 46.7 83.9 42.4Q81 38.1 76 35.8Q71 33.5 64.1 33.5Q55.9 33.5 50.7 36.6Q45.4 39.6 42.7 44.5Q40 49.4 39.4 55.1Q38.8 60.8 39.5 66.3L0.6 62.6Q-1.7 42.9 5.4 28.9Q12.6 14.9 28 7.4Q43.4 0 65.4 0Q85.1 0 99.1 5.9Q113.1 11.9 120.5 23.2Q127.9 34.6 127.9 50.4Q127.9 62 124.5 71.4Q121 80.7 114.7 88.3Q108.5 95.8 100.1 102.4Q91.8 109 82.1 115L49.5 135.4V136.5L130 135.9V170Z',
    'M62.9 170Q47.2 170 35.4 166.7Q23.5 163.5 15.5 157Q7.4 150.6 3.5 140.9Q-0.4 131.2 0.1 118.1L36.1 112.3Q35.9 117.6 37.4 122.3Q38.9 126.9 42.5 130.5Q46.1 134 51.5 136Q57 138 64.6 138Q72.1 138 77.9 135.6Q83.8 133.2 87 128.4Q90.2 123.7 90.2 116.4Q90.2 106 84.1 99.7Q78.1 93.4 64.7 91.4Q51.3 89.4 29.5 91.9V68L75 34.8V33.7H7.9V0H120.8V32L70 69.8V71Q90.4 69.8 103.7 76.2Q117 82.6 123.5 94.1Q130 105.5 130 119.9Q130 135 122.5 146.2Q115.1 157.4 100.2 163.7Q85.4 170 62.9 170Z',
    'M0 139.4V100.6Q11 86.7 18.6 74.1Q26.3 61.5 31.8 49.5Q37.2 37.5 41.5 25.3Q45.7 13.1 50 0H110.4V170H73.6V31.1H72.7Q68.8 44.8 63.3 57.5Q57.8 70.2 51.4 81.7Q45 93.1 37.5 103.6V104.7H130V139.4Z',
    'M61.7 170Q40.1 170 26.2 164.1Q12.4 158.2 6 146.6Q-0.5 135 0 118.6L38.3 115.1Q38.3 125.4 44.6 131.1Q50.9 136.8 62.5 136.8Q75.6 136.8 81.6 129.5Q87.7 122.1 87.7 109.1Q87.7 102 86.2 96.7Q84.7 91.4 81.9 87.8Q79.1 84.1 75.1 82.4Q71.1 80.6 65.8 80.6Q62 80.6 58.5 81.6Q54.9 82.6 52.2 84.6Q49.4 86.6 47.4 89.7Q45.4 92.7 44.4 96.7H3.1L11.1 0H122.9V33.7H45.4L40.8 85.4H41.8Q44.6 70.8 54.4 61.8Q64.3 52.9 81.9 52.9Q97.8 52.9 108.5 60.1Q119.2 67.2 124.6 80.1Q130 92.9 130 110.1Q130 130.2 122.2 143.6Q114.4 156.9 99.1 163.5Q83.9 170 61.7 170Z',
    'M69.9 170Q35.7 170 17.8 148.4Q0 126.8 0 86.5Q0 57.8 8.7 38.7Q17.4 19.5 32.9 9.8Q48.5 0 69 0Q80.1 0 90.2 3Q100.3 5.9 108.1 12.2Q115.8 18.5 120 28.5Q124.2 38.5 123.5 52.6L87.1 56.6Q87.1 47.2 83.7 42.1Q80.3 37.1 75.6 35.1Q70.9 33.1 66.6 33.1Q59.8 33.1 54.5 36.8Q49.2 40.5 45.7 47.2Q42.2 53.9 40.4 62.9Q38.6 71.9 38.6 82.3Q38.6 88.5 39.3 95.4Q40 102.3 41 109H42Q41.5 95.1 45.2 86.5Q49 77.8 55.1 73Q61.3 68.2 68.3 66.5Q75.3 64.7 81.3 64.7Q94.5 64.7 105.5 70.3Q116.5 75.9 123.2 87Q130 98.1 130 114.4Q130 124 127 133.9Q124 143.8 117.1 152Q110.2 160.1 98.6 165.1Q87.1 170 69.9 170ZM68.7 138.1Q73.8 138.1 77.8 136.5Q81.8 134.9 84.8 131.8Q87.8 128.7 89.4 124.5Q90.9 120.3 90.9 115.4Q90.9 108.2 88.3 103.2Q85.6 98.1 80.8 95.4Q76 92.7 69.5 92.7Q62.7 92.7 57.6 95.6Q52.6 98.6 49.7 103.9Q46.8 109.2 46.8 116.6Q46.8 121.6 48.4 125.5Q49.9 129.5 52.7 132.3Q55.5 135.2 59.6 136.6Q63.7 138.1 68.7 138.1Z',
    'M23.3 170Q23.3 152 27.8 134Q32.3 116 40.8 98.8Q49.3 81.5 61.4 65.6Q73.6 49.6 89.2 35.5V34.5H0V0H130V34.5Q119.9 44.5 109.6 59.4Q99.3 74.3 90.9 92.3Q82.4 110.3 77.3 130.1Q72.3 149.9 72.3 170Z',
    'M65 170Q45.6 170 31 165.1Q16.4 160.1 8.2 149.9Q0 139.6 0 123.8Q0 112.7 4.3 104.3Q8.5 95.9 17.5 90.6Q26.5 85.2 40.6 84V82.3L65 76.1L89.4 82.3V84Q103 85.2 112 90.3Q121 95.4 125.5 103.8Q130 112.2 130 123.8Q130 139.6 121.8 149.9Q113.6 160.1 99.1 165.1Q84.6 170 65 170ZM65.5 137.4Q70.1 137.4 74.7 136.4Q79.3 135.4 83.3 133.2Q87.4 131 89.8 127.1Q92.2 123.3 92.2 117.4Q92.2 110.5 88.6 106.4Q85.1 102.3 78.9 100.4Q72.8 98.6 65 98.6Q57.2 98.6 51.1 100.4Q44.9 102.3 41.6 106.4Q38.3 110.5 38.3 117.4Q38.3 123.1 40.7 126.9Q43.1 130.7 47.1 133.1Q51.2 135.4 55.9 136.4Q60.6 137.4 65.5 137.4ZM65 69.9Q71.2 69.9 76.1 68.2Q80.9 66.5 83.7 62.4Q86.4 58.3 86.4 51.6Q86.4 46.2 84.5 42.5Q82.5 38.8 79.3 36.7Q76.1 34.6 72.3 33.6Q68.5 32.6 65 32.6Q60.2 32.6 55.3 34.3Q50.5 36.1 47.3 40.2Q44 44.2 44 51.4Q44 58.3 46.8 62.4Q49.6 66.5 54.4 68.2Q59.2 69.9 65 69.9ZM65 93.4 40.6 84.5V82.3Q28.6 80.6 20.7 76.2Q12.9 71.9 9.2 64.4Q5.5 56.8 5.5 46Q5.5 30.1 13.1 20Q20.7 9.9 34.1 4.9Q47.5 0 65 0Q83.2 0 96.6 5.1Q109.9 10.1 117.3 20.4Q124.7 30.6 124.7 46Q124.7 61.3 116.6 70.4Q108.6 79.6 89.4 82.3V84.5Z',
    'M60.3 170Q48.9 170 38.1 167Q27.2 164.1 18.8 157.8Q10.4 151.5 5.9 141.3Q1.4 131.2 2.8 117.1L38.5 113.2Q38.5 120.3 40.7 124.9Q42.8 129.5 46.3 132.1Q49.9 134.7 53.9 135.8Q57.9 136.9 61.5 136.9Q69.3 136.9 74.9 133.3Q80.6 129.7 84.5 123.1Q88.4 116.4 90.3 107.6Q92.2 98.8 92.2 88.5Q92.2 84.8 91.8 80.1Q91.5 75.4 91 70.4Q90.5 65.5 89.8 60.8H88.4Q89.1 74.1 85.7 82.7Q82.3 91.2 76.1 96.1Q70 101.1 62.5 103Q55.1 105 47.7 105Q35.2 105 24.3 99.3Q13.5 93.6 6.7 82.5Q0 71.4 0 55.1Q0 45.7 3 36.1Q5.9 26.4 12.8 18.3Q19.6 10.1 31.2 5.1Q42.8 0 59.8 0Q82.5 0 98.2 10.3Q113.9 20.5 122 39.7Q130 58.8 130 85.5Q130 113.9 121.4 132.7Q112.7 151.5 97 160.7Q81.3 170 60.3 170ZM60 77.1Q67.1 77.1 72.3 74.1Q77.5 71.2 80.4 65.7Q83.2 60.3 83.2 53.1Q83.2 46.7 80.5 42Q77.8 37.3 72.7 34.6Q67.6 31.9 60.7 31.9Q55.8 31.9 51.6 33.5Q47.5 35.1 44.6 38.2Q41.6 41.3 39.9 45.3Q38.3 49.4 38.3 54.4Q38.3 61.3 41 66.5Q43.7 71.7 48.6 74.4Q53.4 77.1 60 77.1Z',
  ];
  let clips = 0;
  const shade = p => 'w' + Math.min(4, Math.floor(p / 20.01));
  const yearWeeks = () => {
    const y = yearOf(now()), first = week1(y), cur = weekNo(now());
    return Array.from({ length: weeksIn(y) }, (_, i) => {
      const mon = plus(first, i * 7);
      if (i + 1 > cur) return { mon, cls: 'wf', text: 'still to come' };
      const s = weekStats(mon), p = share(s.done, s.of);
      return { mon, cls: s.of ? shade(p) : i + 1 === cur ? 'w0' : 'wn', text: s.of ? `${p}% ${i + 1 === cur ? 'so far' : 'done'}` : i + 1 === cur ? 'just started' : 'nothing planned' };
    });
  };
  // Four separate drawings, so each digit can fly on its own.
  const yearDigits = cls => {
    const weeks = yearWeeks(), box = el('span', 'digits ' + cls);
    String(yearOf(now())).split('').forEach((ch, n) => {
      const part = weeks.slice(n * 13, n === 3 ? undefined : n * 13 + 13), w = 130 / part.length, c = 'dgt' + clips++;
      const g = draw('g', { 'clip-path': `url(#${c})` });
      part.forEach((k, i) => g.append(draw('rect', { x: i * w + .8, y: -2, width: w - 1.6, height: 174, class: 'wk ' + k.cls, 'data-w': n * 13 + i })));
      const s = draw('svg', { viewBox: '0 0 130 170', 'aria-hidden': 'true', class: 'dgt' }, draw('clipPath', { id: c }, draw('path', { d: DIGITS[+ch] })), g);
      box.append(el('span', 'dbox', s));
    });
    return box;
  };

  // ---------- shared pieces ----------
  const rings = {};   // the last value each ring showed, so it moves from there
  const ring = (k, pct, after, size) => {
    const N = 48, from = rings[k] ?? 0, box = el('div', 'ring ' + (size || '')), s = draw('svg', { viewBox: '0 0 100 100', 'aria-hidden': 'true' });
    const ticks = Array.from({ length: N }, (_, i) => {
      const a = 2 * Math.PI * i / N - Math.PI / 2, p = r => `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`;
      const t = draw('path', { d: `M${p(36)}L${p(48)}` }); s.append(t); return t;
    });
    const num = el('b'), sub = el('span', 'after', after > pct ? `${after}% after this` : '');
    box.append(s, el('div', 'rtext', num, sub));
    box.setAttribute('role', 'img'); box.setAttribute('aria-label', `${pct}% done`);
    const paint = v => { num.textContent = Math.round(v) + '%'; ticks.forEach((t, i) => { const f = (i + .5) / N * 100; t.setAttribute('class', f < v ? 'on' : f < after ? 'soon' : ''); }); };
    rings[k] = pct;
    if (calmer.matches || from === pct) { paint(pct); return box; }
    const t0 = performance.now(), ms = 500 + Math.abs(pct - from) * 9;
    const step = t => { const x = Math.min(1, Math.max(0, (t - t0) / ms)); paint(from + (pct - from) * (1 - (1 - x) ** 3)); if (x < 1 && box.isConnected) requestAnimationFrame(step); else paint(pct); };
    paint(from); setTimeout(() => requestAnimationFrame(step), 30);
    return box;
  };
  const addBox = (label, fn, extra) => {
    const f = el('form', 'padd'), i = el('input'); i.type = 'text'; i.maxLength = 200; i.placeholder = label; i.setAttribute('aria-label', label); i.autocomplete = 'off'; i.enterKeyHint = 'done';
    f.append(i); if (extra) f.append(extra);
    f.addEventListener('submit', e => { e.preventDefault(); const v = i.value.trim(); if (!v) return; i.value = ''; f.dataset.key && (focusAfter = f.dataset.key); fn(v); });
    return f;
  };
  let focusAfter = '';   // keep typing in the same box after the page redraws
  const keyed = (n, k) => { n.dataset.key = k; return n; };
  const goalName = g => { const r = g && get(g); return r ? r.t : ''; };
  const newTask = (t, d, g) => put(id('t'), { k: 'task', t, d: d || '', g: g || '', done: false, o: Date.now() });
  const check = (on, label, fn, cls = '') => { const b = btn('pcheck ' + cls, '', fn); b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(!!on)); b.setAttribute('aria-label', label); return b; };
  let busy = 0;
  const tickTask = (t, row, wait = 620) => {
    const on = !get(t.id).done;
    put(t.id, { done: on });
    row.classList.toggle('done', on); row.classList.add('swipe');
    row.querySelector('.pcheck').setAttribute('aria-checked', String(on));
    clearTimeout(busy); busy = setTimeout(() => refresh(true), calmer.matches ? 0 : wait);
  };
  const taskRow = (t, meta) => {
    const row = el('div', 'ptask' + (t.done ? ' done' : ''));
    row.dataset.id = t.id;
    const name = btn('pname', '', () => editTask(t.id)); name.append(el('span', '', el('span', 'strike', t.t)));
    if (meta) name.append(el('small', '', meta));
    row.append(check(t.done, t.t, () => tickTask(t, row)), name);
    return row;
  };
  const nextCard = (label, text, action, extra) => el('div', 'pnext', el('p', 'plabel', label), el('p', 'pbig', text), action, extra);

  // ---------- small dialog for editing, and undo ----------
  const sheet = (title, fields, save, remove) => {
    const d = el('dialog', 'sheet glass'), f = el('form'); f.method = 'dialog';
    f.append(el('h2', '', title));
    const inputs = fields.map(([k, label, type, value, options]) => {
      const i = el(type === 'select' ? 'select' : type === 'area' ? 'textarea' : 'input');
      if (type === 'select') options.forEach(([v, t]) => { const o = el('option', '', t); o.value = v; i.append(o); });
      else if (type !== 'area') i.type = type;
      if (type === 'text') i.maxLength = 200;
      i.value = value || '';
      f.append(el('label', '', el('span', '', label), i));
      return [k, i];
    });
    const row = el('div', 'sheet-row');
    if (remove) row.append(btn('btn btn-quiet btn-sm del', 'Delete', () => { d.close(); remove(); }));
    row.append(btn('btn btn-quiet btn-sm', 'Cancel', () => d.close()), el('button', 'btn btn-primary btn-sm', 'Save'));
    f.append(row); d.append(f); $('planner').append(d);
    f.addEventListener('submit', e => { e.preventDefault(); d.close(); save(Object.fromEntries(inputs.map(([k, i]) => [k, i.value.trim()]))); });
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => d.remove());
    d.showModal();
  };
  let toastTimer = 0;
  const toast = (msg, undo) => {
    const t = $('planToast'); t.replaceChildren(el('span', '', msg)); t.hidden = false;
    if (undo) t.append(btn('', 'Undo', () => { t.hidden = true; undo(); }));
    move(t, [{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], { duration: 260 });
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
  };
  const drop = (i, what) => {
    put(i, { del: true }); refresh();
    toast(what + ' deleted', () => { put(i, { del: false }); refresh(); });
  };
  const goalOptions = () => [['', 'No goal'], ...goals().map(g => [g.id, g.t])];
  const editTask = i => { const t = get(i); if (t) sheet('Task', [['t', 'What', 'text', t.t], ['d', 'Day', 'date', t.d], ['g', 'Goal', 'select', t.g, goalOptions()]], v => { if (v.t) { put(i, v); refresh(); } }, () => drop(i, 'Task')); };
  const editGoal = i => {
    const g = i && get(i);
    sheet(g ? 'Goal' : 'New goal', [['t', 'Goal', 'text', g && g.t], ['why', 'Why it matters', 'text', g && g.why], ['by', 'By when', 'date', g && g.by]],
      v => { if (v.t) { put(i || id('g'), i ? v : { k: 'goal', o: Date.now(), ...v }); refresh(); } }, g && (() => drop(i, 'Goal')));
  };

  // ---------- dragging: tasks between days, pictures around the board ----------
  // A mouse picks up after a few pixels. A finger holds for a moment first, so scrolling still works.
  let held = null;
  const dragging = (n, { zones, over, onDrop }) => {
    n.addEventListener('pointerdown', e => {
      if (e.button || held || e.target.closest('.pcheck')) return;
      const x0 = e.clientX, y0 = e.clientY, touch = e.pointerType !== 'mouse';
      let ghost = null, r = null, at = null, x = x0, y = y0, scroll = 0;
      const lift = () => {
        r = n.getBoundingClientRect();
        ghost = n.cloneNode(true); ghost.className += ' ghost';
        Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        $('planner').append(ghost); n.classList.add('lifted'); held = n; document.body.classList.add('holding');
        ghost.animate([{ rotate: '0deg', scale: 1 }, { rotate: '-2deg', scale: 1.04 }], { duration: 160, fill: 'forwards', easing: EASE });
        if (navigator.vibrate && touch) navigator.vibrate(12);
        const roll = () => { if (!ghost) return; const edge = 90, by = y < edge ? -8 : y > innerHeight - edge - 40 ? 8 : 0; if (by) { scrollBy({ top: by, behavior: 'instant' }); aim(); } scroll = requestAnimationFrame(roll); };
        roll(); aim();
      };
      const aim = () => {
        ghost.style.translate = `${x - x0}px ${y - y0}px`;
        const z = zones().find(k => { const b = k.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; });
        if (z !== at) { if (at) at.classList.remove('target'); at = z || null; if (at) at.classList.add('target'); }
        if (over) over(at, y);
      };
      const wait = touch ? setTimeout(lift, 260) : 0;
      const go = ev => {
        if (ev.pointerId !== e.pointerId) return;
        x = ev.clientX; y = ev.clientY;
        if (ghost) { aim(); return; }
        const far = Math.hypot(x - x0, y - y0);
        if (touch) { if (far > 8) end(); } else if (far > 5) lift();
      };
      const still = ev => { if (ghost) ev.preventDefault(); };   // no scrolling while holding a task
      const end = () => {
        clearTimeout(wait); cancelAnimationFrame(scroll);
        removeEventListener('pointermove', go); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); document.removeEventListener('touchmove', still);
      };
      const settle = dropped => {
        end();
        if (!ghost) return;
        const g = ghost, z = at; ghost = null; held = null;
        document.body.classList.remove('holding'); n.classList.remove('lifted'); if (z) z.classList.remove('target');
        const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };   // the drop isn't a tap
        addEventListener('click', swallow, true); setTimeout(() => removeEventListener('click', swallow, true), 60);
        const from = g.getBoundingClientRect(); g.remove();
        const home = dropped && z ? onDrop(z, y) || n : n, to = home.getBoundingClientRect();
        move(home, [{ translate: `${from.left - to.left}px ${from.top - to.top}px`, rotate: '-2deg', zIndex: 5 }, { translate: '0 0', rotate: '0deg', zIndex: 5 }], { duration: 320 });
      };
      const up = ev => { if (ev.pointerId === e.pointerId) settle(true); };
      const cancel = ev => { if (ev.pointerId === e.pointerId) settle(false); };
      addEventListener('pointermove', go); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
      document.addEventListener('touchmove', still, { passive: false });
    });
    n.addEventListener('contextmenu', e => { if (held) e.preventDefault(); });
    n.addEventListener('dragstart', e => e.preventDefault());
  };

  // ---------- pages ----------
  let weekAt = 0, monthAt = 0;   // weeks and months away from now
  const steps = (prev, next, mid, midFn) => {
    const s = el('div', 'seg'), a = btn('', icon('M14.5 6 8.5 12l6 6'), prev), b = btn('', icon('M9.5 6l6 6-6 6'), next);
    a.setAttribute('aria-label', 'Earlier'); b.setAttribute('aria-label', 'Later');
    s.append(a, mid ? btn('', mid, midFn) : '', b);
    return s;
  };
  const PAGES = {};

  PAGES.today = () => {
    const d = today(), list = tasksOn(d), hs = habits(), next = list.find(t => !t.done), last = list.filter(t => t.done).slice(-1)[0];
    const doneN = list.filter(t => t.done).length + hs.filter(h => ticked(h.id, d)).length, of = list.length + hs.length;
    const box = el('div', 'p-today');
    const hero = next || last, g = hero && hero.g && get(hero.g) ? hero.g : '';
    const top = el('section', 'glass pcard hero');
    if (hero) {
      const row = el('div', 'bigtask' + (hero.done ? ' done' : '')); row.dataset.id = hero.id;
      const name = btn('pname', '', () => editTask(hero.id)); name.append(el('span', '', el('span', 'strike', hero.t)));
      row.append(check(hero.done, hero.t, () => tickTask(hero, row, 1500), 'big'), name);
      const left = el('div', 'hero-l', el('p', 'plabel', next ? 'Next' : 'All done for today'), row);
      if (g) {
        const s = stepsOf(g), bar = el('span', 'mini'); s.slice(0, 16).forEach(t => bar.append(el('i', t.done ? 'on' : '')));
        left.append(el('p', 'pmeta', bar, el('span', '', `${s.filter(t => t.done).length} of ${s.length} steps`)));
      }
      top.append(left, el('div', 'hero-r', g ? ring('goal-' + g, goalPct(g), hero.done ? 0 : goalPct(g, hero.id)) : ring('day', share(doneN, of), hero.done ? 0 : share(doneN + 1, of)),
        el('p', '', el('b', '', g ? goalName(g) : 'Today'), el('span', '', g ? get(g).why || '' : `${doneN} of ${of} done`))));
      if (hero.id !== PAGES.today.last && PAGES.today.last) move(row, [{ opacity: 0, translate: '0 18px' }, { opacity: 1, translate: '0 0' }], { duration: 420 });
      PAGES.today.last = hero.id;
    } else {
      top.append(el('div', 'hero-l', el('p', 'plabel', 'Next'), el('p', 'pbig', 'What’s the one thing for today?'),
        el('p', 'pmeta', 'Add it below. Link it to a goal and the goal moves when you tick it.')));
      if (!example && !goals().length && !all('task').length) top.append(el('div', 'hero-r', btn('btn btn-primary btn-sm', 'See an example plan', startExample)));
    }
    box.append(top);
    const rest = list.filter(t => t !== hero), tasks = el('section', 'glass pcard', el('h2', '', rest.length ? 'Also today' : 'Tasks'));
    rest.forEach(t => tasks.append(taskRow(t, goalName(t.g))));
    const pick = goals().length ? el('select', 'pgoal') : null;
    if (pick) { pick.setAttribute('aria-label', 'Goal for the new task'); goalOptions().forEach(([v, t]) => { const o = el('option', '', t); o.value = v; pick.append(o); }); pick.value = PAGES.today.goal || ''; pick.addEventListener('change', () => { PAGES.today.goal = pick.value; }); }
    tasks.append(keyed(addBox('Add a task for today', v => { newTask(v, d, pick && pick.value); refresh(true); }, pick), 'today'));
    const late = all('task').filter(t => t.d && t.d < d && !t.done && !t.past);
    if (late.length) tasks.append(el('p', 'plate', el('span', '', `${plural(late.length, 'task')} left from earlier days`), btn('btn btn-quiet btn-sm', 'Move to today', () => { late.forEach((t, i) => put(t.id, { d, o: Date.now() + i })); refresh(true); })));
    if (!example) events.filter(e => key(new Date(e.start)) === d).slice(0, 5).forEach(e => tasks.append(el('p', 'pevent', el('b', '', e.title || 'Event'), el('span', '', e.all_day ? 'All day' : new Date(e.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })))));
    box.append(tasks, habitTiles(hs, d));
    const n = get('note-' + d), line = el('section', 'glass pcard'), i = el('input');
    i.type = 'text'; i.maxLength = 300; i.id = 'oneLine'; i.placeholder = 'What happened, in a sentence'; i.value = (n && n.line) || '';
    i.addEventListener('change', () => put('note-' + d, { k: 'note', line: i.value.trim() }));
    const lab = el('label', '', 'One line about today'); lab.htmlFor = 'oneLine';
    line.append(el('h2', '', lab), el('div', 'padd', i));
    const due = nextDue(), dead = el('section', 'glass pcard');
    dead.append(el('h2', '', 'Next deadline'));
    if (due) { const left = daysApart(now(), due.due); dead.append(el('div', 'duebig', el('b', '', String(left)), el('p', '', el('span', '', left === 1 ? 'day to go' : 'days to go'), el('strong', '', due.title || 'Untitled'), el('span', '', show(due.due, { weekday: 'long', month: 'long', day: 'numeric' }))))); }
    else dead.append(el('p', 'pmeta', 'Nothing due. Tell Claude about one from the bar on Home, or give a goal a date.'));
    box.append(line, dead);
    return { title: show(now(), { weekday: 'long', month: 'long', day: 'numeric' }), side: of ? `${doneN} of ${of} done` : '', body: box };
  };
  const toggleHabit = (h, d) => {
    const r = get('day-' + d), now2 = new Set((r && r.h) || []);
    if (now2.has(h)) now2.delete(h); else now2.add(h);
    put('day-' + d, { k: 'day', h: [...now2] });
    popped = h + d;
    refresh(true);
  };
  let popped = '';
  const pop = (n, k) => { if (popped === k) { popped = ''; move(n, [{ scale: .9 }, { scale: 1.05, offset: .5 }, { scale: 1 }], { duration: 340 }); } return n; };
  const habitTiles = (hs, d) => {
    const grid = el('section', 'htiles'); grid.setAttribute('aria-label', 'Habits');
    hs.forEach(h => {
      const on = ticked(h.id, d), s = streak(h.id), bars = el('span', 'mini tall');
      for (let i = 6; i >= 0; i--) bars.append(el('i', ticked(h.id, key(plus(day(d), -i))) ? 'on' : ''));
      const b = btn('htile glass', '', () => toggleHabit(h.id, d));
      b.setAttribute('aria-pressed', String(on));
      b.append(el('span', 'hname', h.t), el('i', 'hdot'), el('span', 'hstreak', s ? `${plural(s, 'day')} in a row` : 'Start today'), bars);
      grid.append(pop(b, h.id + d));
    });
    if (!hs.length) grid.append(btn('htile glass none', 'Pick a habit to keep every day', () => go('habits')));
    return grid;
  };

  PAGES.week = () => {
    const mon = plus(mondayOf(now()), weekAt * 7), s = weekStats(mon), p = share(s.done, s.of), box = el('div', 'p-week');
    const next = all('task').filter(t => !t.done && t.d >= key(mon) && t.d <= key(plus(mon, 6)) && (weekAt || t.d >= today())).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : byOrder(a, b))[0];
    const turn = by => () => { weekAt = by ? weekAt + by : 0; refresh(false, by); };
    const mom = el('div', 'momentum', el('b', '', p + '%'), el('span', '', `${s.done} of ${plural(s.of, 'task')} and habits done`));
    box.append(el('div', 'whead', nextCard(next ? 'Next' : 'This week', next ? next.t : s.tasks ? 'Everything planned is done.' : 'Nothing planned yet.'), mom), steps(turn(-1), turn(1), 'This week', turn(0)));
    const grid = el('div', 'wgrid');
    for (let i = 0; i < 7; i++) {
      const d = plus(mon, i), k = key(d), list = tasksOn(k), col = el('section', 'wday glass' + (k === today() ? ' now' : ''));
      col.dataset.day = k; col.style.setProperty('--i', i);
      const stack = el('div', 'wstack');
      if (!example) {
        events.filter(e => key(new Date(e.start)) === k).forEach(e => stack.append(el('p', 'wev', el('b', '', e.title || 'Event'), el('span', '', e.all_day ? 'All day' : new Date(e.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })))));
      }
      {
        dueList().filter(e => !e.done && key(new Date(e.due)) === k).forEach(e => stack.append(el('p', 'wev due', el('b', '', e.title || 'Due'), el('span', '', ['Due', e.course].filter(Boolean).join(', ')))));
      }
      list.forEach(t => {
        const row = taskRow(t, goalName(t.g)); row.classList.add('wtask');
        dragging(row, {
          zones: () => [...grid.children],
          onDrop: (z, y) => {
            const to = z.dataset.day, others = [...z.querySelectorAll('.wtask')].filter(n => n.dataset.id !== t.id);
            const at = others.findIndex(n => { const b = n.getBoundingClientRect(); return y < b.top + b.height / 2; });
            const ord = n => (n && get(n.dataset.id).o) || 0, before = at < 0 ? others[others.length - 1] : others[at - 1], after = at < 0 ? null : others[at];
            put(t.id, { d: to, o: after ? before ? (ord(before) + ord(after)) / 2 : ord(after) - 1000 : before ? ord(before) + 1000 : t.o || Date.now() });
            refresh(true);
            return $('planBody').querySelector(`.wtask[data-id="${t.id}"]`);
          },
        });
        stack.append(row);
      });
      stack.append(keyed(addBox('Add a task', v => { newTask(v, k); refresh(true); }), k));
      const fin = list.filter(t => t.done).length;
      col.append(el('header', '', el('h2', '', wd(d, small.matches ? 'short' : 'long')), el('b', '', String(d.getDate())), el('span', '', list.length ? `${fin} of ${list.length} done` : '')), stack);
      grid.append(col);
    }
    box.append(grid);
    return { title: `Week ${weekNo(mon)}`, side: range(mon), body: box, hint: 'Drag a task to move it. On a phone, hold it first.' };
  };

  PAGES.goals = () => {
    const box = el('div', 'p-goals'), gs = goals();
    gs.forEach(g => {
      const s = stepsOf(g.id), p = goalPct(g.id), card = el('section', 'glass pcard goal');
      const head = btn('ghead2', '', () => editGoal(g.id));
      head.append(ring('goal-' + g.id, p, 0, 'mid'), el('span', '', el('b', '', g.t), el('span', '', g.why || ''), el('span', '', [plural(s.length, 'step'), g.by && 'by ' + short(day(g.by))].filter(Boolean).join(', '))));
      card.append(head);
      s.forEach(t => card.append(taskRow(t, t.d ? `${wd(day(t.d))}, ${short(day(t.d))}` : 'No day yet')));
      card.append(keyed(addBox('Add a step', v => { newTask(v, '', g.id); refresh(true); }), g.id));
      box.append(card);
    });
    const n = gs.length;
    return { title: 'Goals', side: n ? plural(n, 'goal') : '', body: el('div', '', nextCard(n ? '' : 'Start here', n ? 'Every step you tick moves its goal.' : 'What do you want from this year?', btn('btn btn-primary btn-sm', 'Add a goal', () => editGoal())), box) };
  };

  PAGES.habits = () => {
    const hs = habits(), mon = plus(mondayOf(now()), weekAt * 7), d = today(), box = el('div', 'p-habits'), left = hs.filter(h => !ticked(h.id, d)).map(h => h.t);
    const say = !hs.length ? 'What do you want to do every day?' : !left.length ? 'Every habit is done today.' : `${left.length > 1 ? left.slice(0, -1).join(', ') + ' and ' + left[left.length - 1] : left[0]} to go today.`;
    box.append(nextCard('', say));
    const turn = by => () => { weekAt = by ? weekAt + by : 0; refresh(false, by); };
    const grid = el('section', 'glass pcard hgrid');
    if (hs.length) {
      const head = el('div', 'hrow head', el('span'));
      for (let i = 0; i < 7; i++) { const x = plus(mon, i); head.append(el('span', key(x) === d ? 'now' : '', el('span', '', wd(x, small.matches ? 'narrow' : 'short')), String(x.getDate()))); }
      grid.append(steps(turn(-1), turn(1), 'This week', turn(0)), head);
      hs.forEach(h => {
        const r = el('div', 'hrow', btn('hedit', h.t, () => sheet('Habit', [['t', 'Habit', 'text', h.t]], v => { if (v.t) { put(h.id, v); refresh(); } }, () => drop(h.id, 'Habit'))));
        for (let i = 0; i < 7; i++) {
          const x = key(plus(mon, i)), c = check(ticked(h.id, x), `${h.t}, ${wd(plus(mon, i), 'long')}`, () => toggleHabit(h.id, x), 'cell' + (x === d ? ' now' : ''));
          c.disabled = x > d; r.append(pop(c, h.id + x));
        }
        grid.append(r);
      });
    }
    grid.append(keyed(addBox('Add a habit', v => { put(id('h'), { k: 'habit', t: v, o: Date.now(), from: d }); refresh(true); }), 'habit'));
    box.append(grid);
    if (hs.length) {
      const y = yearOf(now()), first = week1(y), n = weeksIn(y), yr = el('section', 'glass pcard hyear', el('h2', '', `${y}, habit by habit`));
      hs.forEach(h => {
        const s = draw('svg', { viewBox: `0 0 ${n * 10} 70`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `${h.t}, every day of ${y}` });
        let total = 0;
        for (let w = 0; w < n; w++) {
          const col = draw('g', {}); col.style.setProperty('--i', w);
          for (let i = 0; i < 7; i++) {
            const k = key(plus(first, w * 7 + i)), on = ticked(h.id, k); if (on) total++;
            col.append(draw('rect', { x: w * 10 + .7, y: i * 10 + .5, width: 8.6, height: 9, class: on ? 'on' : k <= d && k >= (h.from || '') ? 'off' : 'fut' }));
          }
          s.append(col);
        }
        const k = streak(h.id);
        yr.append(el('div', 'hy', el('p', '', el('b', '', String(k)), el('span', '', (k === 1 ? 'day' : 'days') + ' in a row')), el('div', '', el('p', '', el('b', '', h.t), el('span', '', plural(total, 'day') + ' this year')), s)));
      });
      yr.append(el('p', 'pmeta', 'Each column is a week, Monday at the top.'));
      box.append(yr);
    }
    return { title: 'Habits', side: range(mon), body: box };
  };

  PAGES.year = () => {
    const weeks = yearWeeks(), cur = weekNo(now()), box = el('div', 'p-year'), hero = el('div', 'yhero'), digits = yearDigits('big'), line = el('p', 'yline'), y = yearOf(now());
    hero.setAttribute('role', 'img'); hero.setAttribute('aria-label', `${y} drawn as ${weeks.length} stripes, one for each week`);
    const n = Math.min(3, Math.floor((cur - 1) / 13)), inDigit = n === 3 ? weeks.length - 39 : 13, k = cur - 1 - n * 13;
    const mark = el('i', 'ymark' + (k < 2 ? ' start' : k > inDigit - 3 ? ' end' : ''), el('span', '', 'This week')); mark.style.left = (k + .5) / inDigit * 100 + '%';
    digits.children[n].append(mark);
    const dots = [];
    [...digits.children].forEach((b, q) => {
      const row = el('span', 'ydots'); weeks.slice(q * 13, q === 3 ? undefined : q * 13 + 13).forEach((w, i) => { const x = el('i', w.cls + (q * 13 + i === cur - 1 ? ' now' : '')); dots.push(x); row.append(x); });
      b.append(row, el('span', 'yq', el('b', '', 'Q' + (q + 1)), ' ' + ['Jan to Mar', 'Apr to Jun', 'Jul to Sep', 'Oct to Dec'][q]));
    });
    const bars = [...digits.querySelectorAll('.wk')];
    const say = i => {
      const w = weeks[i]; line.textContent = `Week ${i + 1}, ${range(w.mon)}: ${w.text}`;
      [bars, dots].forEach(l => l.forEach((b, j) => b.classList.toggle('hot', j === i && i !== cur - 1)));
    };
    const point = e => {
      const b = e.target.closest('.dbox'); if (!b) return;
      const q = [...digits.children].indexOf(b), r = b.getBoundingClientRect(), c = q === 3 ? weeks.length - 39 : 13;
      say(q * 13 + Math.max(0, Math.min(c - 1, Math.floor((e.clientX - r.left) / r.width * c))));
    };
    hero.addEventListener('pointermove', point); hero.addEventListener('pointerdown', point);
    hero.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') say(cur - 1); });
    hero.append(digits); say(cur - 1);
    if (!yearShown) {   // the first time, the weeks rise one after another
      yearShown = true;
      bars.forEach((b, i) => { b.style.transformOrigin = '0 172px'; move(b, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 620, delay: 180 + i * 16 }); });
      move(mark, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 1000 });
    }
    const key2 = el('p', 'ykey', el('span', '', '0% ', ...[0, 1, 2, 3, 4].map(i => el('i', 'w' + i)), ' 100% done'), el('span', '', el('i', 'wn'), ' Nothing planned'), el('span', '', el('i', 'wf'), ' Still to come'));
    const s = weekStats(mondayOf(now())), cards = el('div', 'ycards');
    cards.append(el('section', 'glass pcard', nextCard(`Week ${cur}`, s.open ? `${plural(s.open, 'task')} still open this week.` : s.tasks ? 'This week is done.' : 'Nothing planned this week yet.', btn('btn btn-primary btn-sm', s.open ? 'Open Today' : 'Open Week', () => go(s.open ? 'today' : 'week')))));
    const gs = goals(), gc = el('section', 'glass pcard', el('h2', '', 'Goals')), row = el('div', 'grow2');
    gs.slice(0, 3).forEach(g => { const b = btn('gmini', '', () => go('goals')); b.append(ring('goal-' + g.id, goalPct(g.id), 0, 'tiny'), el('span', '', g.t)); row.append(b); });
    gc.append(gs.length ? row : nextCard('', 'No goals yet.', btn('btn btn-quiet btn-sm', 'Add a goal', () => { go('goals'); editGoal(); })));
    cards.append(gc);
    box.append(hero, el('div', 'yinfo', line, key2), cards);
    return { title: 'Year in weeks', side: `${cur - 1} behind you, ${weeks.length - cur} ahead`, body: box };
  };
  let yearShown = false;

  const AREAS = ['Career', 'Health', 'Money', 'Relationships', 'Style', 'Home', 'Learning', 'Fun'];
  PAGES.wheel = () => {
    const at = new Date(now().getFullYear(), now().getMonth() + monthAt, 1), prev = new Date(at.getFullYear(), at.getMonth() - 1, 1), mk = d => `wheel-${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    const cur = (get(mk(at)) || {}).s || {}, old = (get(mk(prev)) || {}).s || {}, given = AREAS.filter(a => cur[a]);
    const low = given.slice().sort((a, b) => cur[a] - cur[b])[0], box = el('div', 'p-wheel'), left = el('div', 'wl');
    left.append(nextCard('', given.length < AREAS.length ? given.length ? `${plural(AREAS.length - given.length, 'area')} left to score.` : 'How is each part of life going?' : `${low} is lowest, at ${cur[low]}.`,
      given.length === AREAS.length && btn('btn btn-primary btn-sm', 'Give it one task this week', () => { weekAt = 0; go('week'); })));
    const turn = by => () => { monthAt = Math.min(0, monthAt + by); refresh(false, by); };
    left.append(steps(turn(-1), turn(1)));
    const card = el('section', 'glass pcard'); left.append(card);
    AREAS.forEach(a => {
      const r = el('div', 'wscore'); r.setAttribute('role', 'group'); r.setAttribute('aria-label', a);
      const diff = cur[a] && old[a] ? cur[a] - old[a] : null;
      r.append(el('p', '', el('b', '', a), el('span', '', diff == null ? '' : diff > 0 ? `Up ${diff}` : diff < 0 ? `Down ${-diff}` : `Same as ${show(prev, { month: 'long' })}`)));
      const row = el('div');
      for (let i = 1; i <= 10; i++) { const b = btn(i <= (cur[a] || 0) ? 'on' : '', String(i), () => { grew = [a, cur[a] || 0]; put(mk(at), { k: 'wheel', s: { ...cur, [a]: i } }); refresh(true); }); b.setAttribute('aria-label', `${a}: ${i} of 10`); b.setAttribute('aria-pressed', String(cur[a] === i)); row.append(b); }
      r.append(row); card.append(r);
    });
    const s = draw('svg', { viewBox: '-128 -128 256 256', class: 'wheel', role: 'img', 'aria-label': 'Life wheel: ' + (given.map(a => `${a} ${cur[a]}`).join(', ') || 'not scored yet') });
    const P = (r, a) => `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
    AREAS.forEach((a, n) => {
      const a0 = n * Math.PI / 4 - Math.PI / 2, a1 = a0 + Math.PI / 4;
      for (let i = 0; i < 10; i++) {
        const r0 = 14 + i * 9, r1 = r0 + 7.4, g = .9 / r0, c = i < (cur[a] || 0) ? i >= (old[a] || 99) ? 'new' : 'on' : i < (old[a] || 0) && cur[a] ? 'lost' : '';
        const p = draw('path', { d: `M${P(r0, a0 + g)}A${r0} ${r0} 0 0 1 ${P(r0, a1 - g)}L${P(r1, a1 - .9 / r1)}A${r1} ${r1} 0 0 0 ${P(r1, a0 + .9 / r1)}Z`, class: c });
        const fresh = grew && grew[0] === a ? i >= grew[1] && c && c !== 'lost' : grew === null && c;
        if (fresh) move(p, [{ opacity: 0, transform: 'scale(.86)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 300, delay: (grew ? i - grew[1] : i) * 38 });
        s.append(p);
      }
      const m = a0 + Math.PI / 8, up = Math.sin(m) < 0, deg = m * 180 / Math.PI + (up ? 90 : -90);
      const t = draw('text', { transform: `translate(${P(up ? 109 : 117, m)}) rotate(${deg})`, 'text-anchor': 'middle' }); t.textContent = `${a}${cur[a] ? ' ' + cur[a] : ''}`; s.append(t);
    });
    grew = false;
    const pm = show(prev, { month: 'long' });
    box.append(left, el('div', 'wr', s, el('p', 'ykey', el('span', '', el('i', 'w-on'), ' ' + show(at, { month: 'long' })), el('span', '', el('i', 'w-new'), ` Up since ${pm}`), el('span', '', el('i', 'w-lost'), ` Down since ${pm}`))));
    return { title: 'Life wheel', side: show(at, { month: 'long', year: 'numeric' }), body: box };
  };
  let grew = null;   // null: draw the whole wheel in; [area, old score]: only what changed

  // Sunday reset. The plan comes from your own answers: your top three, what wasn't finished, and the next step of each goal.
  const QUESTIONS = ['What worked?', 'What didn’t?', 'What made you proud?', 'What could get in the way next week?', 'Your top 3 for next week, one per line'];
  let offers = null;
  const plan = (mon, answers) => {
    const next = plus(mon, 7), load = Array(7).fill(0), out = [], had = new Set();
    for (let i = 0; i < 7; i++) load[i] = tasksOn(key(plus(next, i))).length + dueList().filter(e => key(new Date(e.due)) === key(plus(next, i))).length;
    const add = (t, why, rec, last = 7) => { const name = t.trim().slice(0, 200); if (!name || had.has(name.toLowerCase())) return; had.add(name.toLowerCase()); let b = 0; for (let i = 1; i < last; i++) if (load[i] < load[b]) b = i; load[b]++; out.push({ t: name, why, rec, d: b, on: true }); };
    all('task').filter(t => t.d >= key(next) && t.d <= key(plus(next, 6))).forEach(t => had.add(t.t.toLowerCase()));
    String(answers[4] || '').split(/\n|;/).slice(0, 5).forEach(t => add(t.replace(/^\s*(\d+[.)]|[-•])\s*/, ''), 'From your top 3', null, 5));
    all('task').filter(t => !t.done && t.d >= key(mon) && t.d < key(next)).sort(byOrder).forEach(t => add(t.t, 'Not finished this week', t.id, 5));
    goals().forEach(g => { const s = stepsOf(g.id).find(t => !t.done && !t.d); if (s) add(s.t, `Next step for ${g.t}`, s.id); });
    return out.slice(0, 12);
  };
  PAGES.reset = () => {
    const mon = mondayOf(now()), rid = 'reset-' + key(mon), r = get(rid) || {}, a = r.a || [], s = weekStats(mon), full = QUESTIONS.filter((_, i) => a[i]).length, box = el('div', 'p-reset');
    const list = offers || (r.added ? [] : plan(mon, a)); offers = list;
    const left = el('div', 'rl'), right = el('aside', 'glass pcard rr'), nextMon = plus(mon, 7);
    const say = r.added && !list.length ? 'The review is done and next week is planned.' : full === 5 ? `${plural(list.length, 'task')} ready for next week.` : full ? `${plural(5 - full, 'question')} to go.` : 'Five questions, then next week plans itself.';
    const bar = el('span', 'mini wide'); QUESTIONS.forEach((_, i) => bar.append(el('i', a[i] ? 'on' : '')));
    left.append(nextCard('', say, null, el('p', 'pmeta', bar, el('span', '', `${full} of 5 answered. ${s.done} of ${s.of} tasks and habits done this week.`))));
    const qs = el('section', 'glass pcard');
    QUESTIONS.forEach((q, i) => {
      const t = el('textarea'); t.rows = i === 4 ? 3 : 1; t.maxLength = 1000; t.value = a[i] || '';
      const fit = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
      t.addEventListener('input', fit); setTimeout(fit);
      t.addEventListener('change', () => { const b = [0, 1, 2, 3, 4].map(j => ((get(rid) || {}).a || [])[j] || ''); b[i] = t.value.trim(); put(rid, { k: 'reset', a: b }); offers = null; later(); });
      qs.append(el('label', 'rq', el('span', '', q), t));
    });
    left.append(qs);
    right.append(el('header', '', el('h2', '', 'Next week'), el('span', '', range(nextMon))));
    if (r.added && !list.length) right.append(el('div', 'radded', el('p', 'pbig', `${plural(r.added, 'task')} added.`), btn('btn btn-primary btn-sm', 'Open next week', () => { weekAt = 1; go('week'); })));
    else if (!list.length) right.append(el('p', 'pmeta', 'Suggestions show up here: your top 3, anything you didn’t finish, and the next step of each goal.'));
    else {
      list.forEach((o, i) => {
        const row = el('div', 'roffer' + (o.on ? '' : ' off')); row.style.setProperty('--i', i);
        const c = check(o.on, o.t, () => { o.on = !o.on; row.classList.toggle('off', !o.on); c.setAttribute('aria-checked', String(o.on)); count(); });
        const d = el('select', 'pgoal'); d.setAttribute('aria-label', `Day for ${o.t}`);
        for (let j = 0; j < 7; j++) { const x = el('option', '', wd(plus(nextMon, j))); x.value = j; d.append(x); }
        d.value = o.d; d.addEventListener('change', () => { o.d = +d.value; });
        row.append(c, el('p', '', el('b', '', o.t), el('span', '', o.why)), d); right.append(row);
      });
      const goB = btn('btn btn-primary btn-sm', '', () => {
        const yes = list.filter(o => o.on);
        yes.forEach((o, i) => { const d = key(plus(nextMon, o.d)); if (o.rec) put(o.rec, { d, o: Date.now() + i }); else put(id('t'), { k: 'task', t: o.t, d, g: '', done: false, o: Date.now() + i }); });
        put(rid, { k: 'reset', added: (r.added || 0) + yes.length }); offers = [];
        const rows = [...right.querySelectorAll('.roffer:not(.off)')];
        rows.forEach((n, i) => { move(n, [{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '60px 0' }], { duration: 260, delay: i * 50, fill: 'both' }); });
        setTimeout(() => refresh(true), calmer.matches ? 0 : 280 + rows.length * 50);
      });
      const count = () => { const n = list.filter(o => o.on).length; goB.textContent = `Add ${n} to next week`; goB.disabled = !n; };
      count(); right.append(goB);
    }
    box.append(left, right);
    return { title: 'Reset', side: `Week ${weekNo(mon)}, ${range(mon)}`, body: box };
  };
  const later = () => setTimeout(() => { if (!typing()) refresh(true); }, 60);

  PAGES.journal = () => {
    const d = today(), n = get('note-' + d) || {}, box = el('div', 'p-journal'), t = el('textarea'); t.maxLength = 6000; t.id = 'journalText'; t.value = n.text || ''; t.placeholder = 'Write as much or as little as you like.';
    let timer = 0; const save = () => { clearTimeout(timer); if (t.value !== ((get('note-' + d) || {}).text || '')) put('note-' + d, { k: 'note', text: t.value }); };
    t.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(save, 2500); }); t.addEventListener('change', save);
    const lab = el('label', '', 'Today'); lab.htmlFor = 'journalText';
    box.append(el('section', 'glass pcard', el('h2', '', lab), n.line && el('p', 'jline', n.line), t));
    const old = all('note').filter(r => r.id !== 'note-' + d && (r.line || r.text)).sort((a, b) => a.id < b.id ? 1 : -1);
    if (old.length) { const c = el('section', 'glass pcard', el('h2', '', 'Earlier')); old.slice(0, 200).forEach(r => c.append(el('article', 'jold', el('p', '', show(day(r.id.slice(5)), { weekday: 'short', month: 'short', day: 'numeric' })), el('div', '', r.line && el('p', 'jline', r.line), r.text && el('p', 'jtext', r.text))))); box.append(c); }
    return { title: 'Journal', side: plural(old.length + (n.line || n.text ? 1 : 0), 'entry', 'entries'), body: box };
  };

  PAGES.bucket = () => {
    const items = all('bucket').sort(byOrder), box = el('div', 'p-bucket');
    [['', 'Do once', 'Add something to do'], ['go', 'Places to go', 'Add a place']].forEach(([w, title, add]) => {
      const list = items.filter(i => (i.w || '') === w), c = el('section', 'glass pcard', el('h2', '', title));
      list.forEach(i => { const r = el('div', 'ptask' + (i.done ? ' done' : '')), name = btn('pname', '', () => sheet(title, [['t', 'What', 'text', i.t]], v => { if (v.t) { put(i.id, v); refresh(); } }, () => drop(i.id, 'Item'))); name.append(el('span', '', el('span', 'strike', i.t))); r.append(check(i.done, i.t, () => tickTask(i, r)), name); c.append(r); });
      c.append(keyed(addBox(add, v => { put(id('b'), { k: 'bucket', t: v, w, done: false, o: Date.now() }); refresh(true); }), 'bucket' + w));
      box.append(c);
    });
    return { title: 'Bucket list', side: items.length ? `${items.filter(i => i.done).length} of ${items.length} done` : '', body: box };
  };

  PAGES.vision = () => {
    const tiles = all('tile').sort(byOrder), box = el('div', 'p-vision'), grid = el('div', 'vgrid'), pick = el('input');
    pick.type = 'file'; pick.accept = 'image/*'; pick.multiple = true; pick.className = 'vh'; pick.id = 'visionPick'; pick.tabIndex = -1;
    pick.addEventListener('change', async () => {
      const files = [...pick.files].slice(0, 12); let bad = 0;
      for (let i = 0; i < files.length; i++) { toast(`Adding picture ${i + 1} of ${files.length}`); if (!await addPicture(files[i])) bad++; else refresh(true); }
      toast(bad ? `${plural(bad, 'picture')} couldn’t be added` : `${plural(files.length, 'picture')} added`);
    });
    let words = 0;
    tiles.forEach((t, n) => {
      const b = el('div', 'vtile v' + n % 7 + (t.img || t.src ? '' : ' word c' + words++ % 4)); b.dataset.id = t.id; b.tabIndex = 0; b.setAttribute('role', 'button'); b.setAttribute('aria-label', t.t || 'Picture');
      if (t.img || t.src) { const i = el('img'); i.src = t.src || '/api/board/' + t.img; i.alt = t.t || ''; i.draggable = false; b.append(i); }
      if (t.t) b.append(el('span', '', t.t));
      const open = () => sheet(t.img ? 'Picture' : 'Word', [['t', t.img ? 'Caption' : 'Word', 'text', t.t]], v => { if (v.t || t.img) { put(t.id, v); refresh(); } }, () => drop(t.id, 'Tile'));
      b.addEventListener('click', open); b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      dragging(b, { zones: () => [...grid.children], onDrop: z => {
        const was = new Map([...grid.children].map(x => [x.dataset.id, x.getBoundingClientRect()])), order = tiles.map(x => x.id), from = order.indexOf(t.id), to = order.indexOf(z.dataset.id);
        if (from !== to) { order.splice(to, 0, order.splice(from, 1)[0]); order.forEach((x, i) => { if (get(x).o !== i) put(x, { o: i }); }); refresh(true); }
        const g = $('planBody').querySelector('.vgrid');
        [...g.children].forEach(x => { const a = was.get(x.dataset.id), c = x.getBoundingClientRect(); if (a && x.dataset.id !== t.id && (a.left !== c.left || a.top !== c.top)) move(x, [{ transformOrigin: '0 0', transform: `translate(${a.left - c.left}px, ${a.top - c.top}px) scale(${a.width / c.width}, ${a.height / c.height})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 380 }); });
        return g.querySelector(`[data-id="${t.id}"]`);
      } });
      grid.append(b);
    });
    const add = el('div', 'vadd', btn('btn btn-primary btn-sm', 'Add pictures', () => example ? toast('Pictures are for your own plan') : pick.click()), pick, keyed(addBox('Add a word, like Career', v => { put(id('v'), { k: 'tile', t: v, o: Date.now() }); refresh(true); }), 'word'));
    box.append(tiles.length ? '' : nextCard('', 'What does a good year look like?'), add, grid);
    return { title: 'Vision board', side: tiles.length ? 'Drag to arrange' : '', body: box };
  };
  const addPicture = async file => {
    try {
      const pic = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1100 / Math.max(pic.width, pic.height)), c = el('canvas');
      c.width = Math.round(pic.width * k); c.height = Math.round(pic.height * k); c.getContext('2d').drawImage(pic, 0, 0, c.width, c.height);
      let blob = null; for (const q of [.82, .65, .45]) { blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q)); if (blob && blob.size < 580000) break; }
      const i = id('v'), r = await fetch('/api/board/' + i, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      if (!r.ok) return false;
      put(i, { k: 'tile', img: i, t: '', o: Date.now() });
      return true;
    } catch (e) { return false; }
  };

  PAGES.due = () => {
    const list = dueList().filter(i => !i.done || new Date(i.due) > now() - 86400000).slice().sort((a, b) => new Date(a.due) - new Date(b.due)), c = el('section', 'glass pcard');
    list.forEach(i => { const d = new Date(i.due), n = daysApart(now(), d); c.append(el('div', 'dline' + (i.done ? ' done' : ''), el('p', '', el('b', '', i.title || 'Untitled'), el('span', '', [i.course, `${wd(d)}, ${short(d)} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`, i.note].filter(Boolean).join(' · '))), el('strong', '', i.done ? 'Done' : d < now() ? 'Past due' : n === 0 ? 'Today' : plural(n, 'day')))); });
    if (!list.length) c.append(el('p', 'pmeta', 'Nothing due. Type “add quiz due Friday 5pm for MATH 2405H” in the bar on Home, or text it to your assistant.'));
    return { title: 'Deadlines', side: list.length ? `${list.filter(i => !i.done).length} to go` : '', body: c };
  };

  // ---------- the menu, and moving between pages ----------
  const MENU = [['today', 'Today'], ['week', 'Week'], ['goals', 'Goals'], ['habits', 'Habits'], null, ['vision', 'Vision board'], ['year', 'Year in weeks'], ['wheel', 'Life wheel'], ['reset', 'Reset'], ['journal', 'Journal'], ['bucket', 'Bucket list'], ['due', 'Deadlines']];
  const NAMES = Object.fromEntries(MENU.filter(Boolean));
  let page = 'today', isOpen = false;
  const typing = () => { const a = document.activeElement; return !!a && $('planBody').contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName); };
  const paint = (enter, dir) => {
    const r = PAGES[page](), body = $('planBody'), held2 = typing() && document.activeElement.closest('[data-key]');
    const refocus = focusAfter || (held2 && held2.dataset.key); focusAfter = '';
    $('planTitle').textContent = r.title; $('planSide').textContent = r.side || '';
    body.replaceChildren(r.body); if (r.hint) body.append(el('p', 'pmeta phint', r.hint));
    body.className = 'pbody' + (enter ? ' enter' : '');
    if (refocus) { const f = body.querySelector(`[data-key="${refocus}"] input`); if (f) f.focus({ preventScroll: true }); }
    if (dir) move(body, [{ opacity: 0, translate: `${dir * 36}px 0` }, { opacity: 1, translate: '0 0' }], { duration: 320 });
    $('planLogo').replaceChildren(yearDigits('logo'));
    $('planLogo').classList.toggle('away', page === 'year');
    $('planWeekNo').textContent = `Week ${weekNo(now())} of ${weeksIn(yearOf(now()))}`;
    document.querySelectorAll('#planner [data-page]').forEach(b => { if (b.dataset.page === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    slideMark();
  };
  const slideMark = () => { const b = $('planMenu').querySelector('[aria-current]'), m = $('planMark'); if (b) { m.style.translate = `0 ${b.offsetTop}px`; m.style.height = b.offsetHeight + 'px'; } };
  // quiet: something was ticked or moved, so redraw in place. Otherwise the page comes in fresh.
  const refresh = (quiet, dir) => {
    if (window.dashPlanChanged) window.dashPlanChanged();
    if (!isOpen || held) return;
    if (quiet === undefined && typing()) return;   // a sync must not wipe what's being typed
    paint(false, dir);
  };

  // The year flies: every digit travels on its own between the page and the menu, one after another.
  const fly = (from, into) => {
    const to = into(), n = Math.min(from.length, to.length); if (!n || calmer.matches) return;
    const left = [];
    for (let i = 0; i < n; i++) {
      const a = from[i], b = to[i].getBoundingClientRect(); if (!b.width) { left.forEach(x => x.remove()); return; }
      const c = a.node; c.classList.add('flydigit');
      Object.assign(c.style, { left: b.left + 'px', top: b.top + 'px', width: b.width + 'px', height: b.height + 'px' });
      $('planner').append(c); left.push(c); to[i].style.visibility = 'hidden';
      const mid = `translate(${(a.r.left - b.left) * .42}px, ${(a.r.top - b.top) * .3 - 14}px) scale(${1 + (a.r.width / b.width - 1) * .4}, ${1 + (a.r.height / b.height - 1) * .4})`;
      const an = c.animate([{ transform: `translate(${a.r.left - b.left}px, ${a.r.top - b.top}px) scale(${a.r.width / b.width}, ${a.r.height / b.height})` }, { transform: mid, offset: .5 }, { transform: 'none' }], { duration: 640, delay: i * 65, easing: 'cubic-bezier(.45, .05, .2, 1)', fill: 'both' });
      an.onfinish = () => { to[i].style.visibility = ''; c.remove();  };
    }
  };
  const lift = sel => [...document.querySelectorAll(sel)].map(n => ({ node: n.cloneNode(true), r: n.getBoundingClientRect() }));
  const LOGO = '#planLogo .dgt', HERO = '#planBody .big .dgt';
  const go = (name, { hash = true } = {}) => {
    if (!PAGES[name]) name = 'today';
    menu(false);
    clearTimeout(busy);
    const was = page; if (name === was && isOpen && $('planBody').firstChild) { paint(false); return; }
    if (was === 'reset' || name === 'reset') offers = null;
    if (name === 'wheel') { grew = null; monthAt = 0; }
    if (document.activeElement && $('planBody').contains(document.activeElement)) document.activeElement.blur();   // saves what was being typed
    const flight = (name === 'year') !== (was === 'year') && $('planBody').firstChild ? lift(name === 'year' ? LOGO : HERO) : [];
    const gone = flight.length && flight[0].r.width && flight[0].r.bottom > -200;
    if (gone && !calmer.matches) yearShown = true;
    page = name;
    if (hash) history.replaceState(history.state, '', '#plan-' + name);
    document.title = `${NAMES[name]} · Dashboard`;
    scrollTo({ top: 0, behavior: 'instant' });
    paint(true);
    if (gone) fly(flight, () => [...document.querySelectorAll(name === 'year' ? HERO : LOGO)]);
    $('planLogo').classList.toggle('away', page === 'year');
  };
  const menu = on => {
    const m = $('planRail');
    if (on === m.classList.contains('out')) return;
    m.classList.toggle('out', on); $('planShade').hidden = !on; $('planMore').setAttribute('aria-expanded', String(on));
    if (on) { slideMark(); m.querySelector('[aria-current]').focus({ preventScroll: true }); } else if (m.contains(document.activeElement)) $('planMore').focus({ preventScroll: true });
  };
  const open = (name, { pop: withMenu = false } = {}) => {
    const first = !isOpen;
    if (first) {
      isOpen = true; scrollTo({ top: 0, behavior: 'instant' });
      document.body.classList.add('planning'); $('planner').hidden = false; $('planBody').replaceChildren();
      page = '';
    }
    go(name || 'today', { hash: false });
    if (first) {
      const wide = !small.matches;
      if (wide) move($('planRail'), [{ translate: '110% 0' }, { translate: '0 0' }], { duration: 460 });
      else { move($('planBar'), [{ translate: '0 120%' }, { translate: '0 0' }], { duration: 420 }); if (withMenu) requestAnimationFrame(() => menu(true)); }
      [...$('planMenu').querySelectorAll('button')].forEach((b, i) => move(b, [{ opacity: 0, translate: '26px 0' }, { opacity: 1, translate: '0 0' }], { duration: 380, delay: 90 + i * 28 }));
      $('planTitle').focus({ preventScroll: true });
    }
  };
  const close = () => {
    if (!isOpen) return;
    menu(false); if (document.activeElement) document.activeElement.blur();
    isOpen = false; if (example) endExample(true);
    document.querySelectorAll('.flydigit, .sheet').forEach(n => n.remove());
    document.body.classList.remove('planning'); $('planner').hidden = true;
    const rail = $('rail'), phone = small.matches;
    move(rail, [{ translate: phone ? '0 130%' : '-130% 0' }, { translate: '0 0' }], { duration: 420 });
    move($('main'), [{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  };

  // ---------- an example to try, never saved ----------
  const startExample = () => {
    example = true; recs = {}; yearShown = false; weekAt = 0; Object.keys(rings).forEach(k => delete rings[k]); PAGES.today.last = '';
    let o = 0, seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const g = (i, t, why, by) => { recs[i] = { k: 'goal', t, why, by, at: 1, o: o++ }; };
    const t = (x, d, gl, done) => { recs['t' + o] = { k: 'task', t: x, d, g: gl || '', done: !!done, at: 1, o: o++, past: d && d < '2027-04-12' }; };
    g('gm', 'A in MATH 2405H', 'It opens the research path.', ''); g('gi', 'Summer internship', 'Real data, real team.', '2027-05-07'); g('gr', 'Run a 10K', 'I miss running.', '');
    ['Problem sets 1 to 4', 'Office hours twice', 'Midterm 1', 'Problem sets 5 to 8', 'Redo the midterm'].forEach((x, i) => t(x, key(new Date(2027, 1, 3 + i * 9)), 'gm', true));
    ['Rewrite the resume', 'Apply to 10 places', 'Mock interview'].forEach((x, i) => t(x, key(new Date(2027, 2, 2 + i * 8)), 'gi', true)); t('Run 5K without stopping', '2027-04-03', 'gr', true);
    t('Outline the essay', '2027-04-12', '', true); t('Read chapter 7', '2027-04-13', 'gm', true); t('Laundry', '2027-04-13', ''); t('Follow up with the recruiter', '2027-04-14', 'gi', true);
    t('Finish problem set 9', '2027-04-15', 'gm'); t('Email Dr. Lee about research', '2027-04-15', 'gi'); t('Push the portfolio fix', '2027-04-15', 'gi', true); t('Submit the essay', '2027-04-16', ''); t('Easy 6 km run', '2027-04-17', 'gr'); t('Weekly reset', '2027-04-18', '');
    t('Practice exam, timed', '', 'gm'); t('Portfolio case study', '', 'gi'); t('Sign up for a race', '', 'gr');
    for (let w = 0; w < 15; w++) for (let i = 0; i < 3; i++) t(['Reading', 'Lab writeup', 'Group meeting'][i], key(plus(new Date(2026, 11, 28), w * 7 + i * 2)), '', w < 14 && rnd() < .35 + .6 * Math.abs(Math.sin(w * 1.3)));
    Object.keys(recs).filter(i => recs[i].k === 'task' && recs[i].d >= '2027-04-12' && /^(Reading|Lab writeup|Group meeting)$/.test(recs[i].t)).forEach(i => delete recs[i]);
    [['hg', 'Gym', .7], ['hr', 'Read 10 pages', .55], ['hl', 'Leetcode', .8], ['hs', 'Asleep by 12', .45]].forEach(([i, x], n) => { recs[i] = { k: 'habit', t: x, at: 1, o: n, from: '2026-12-28' }; });
    for (let i = 0; i < 109; i++) { const d = key(plus(new Date(2026, 11, 28), i)), swing = .25 * Math.sin(i / 9); recs['day-' + d] = { k: 'day', at: 1, h: ['hg', 'hr', 'hl', 'hs'].filter((h, n) => i === 108 ? n === 0 : i > 102 && n < 3 ? i > 103 + n : rnd() < [.7, .55, .8, .42][n] + swing) }; }
    recs['wheel-2027-03'] = { k: 'wheel', at: 1, s: { Career: 6, Health: 4, Money: 5, Relationships: 8, Style: 6, Home: 6, Learning: 8, Fun: 7 } };
    recs['wheel-2027-04'] = { k: 'wheel', at: 1, s: { Career: 7, Health: 6, Money: 5, Relationships: 8, Style: 7, Home: 6, Learning: 9, Fun: 5 } };
    recs['reset-2027-04-12'] = { k: 'reset', at: 1, a: ['Mornings at the library', 'Leaving the essay to the last night', 'The mock interview', '', 'Review chapters 1 to 4\nStart the next essay early'] };
    recs['note-2027-04-14'] = { k: 'note', at: 1, line: 'The recruiter wrote back.' }; recs['note-2027-04-13'] = { k: 'note', at: 1, line: 'Slow day, but the reading got done.', text: 'Library until 4, then a walk around the Drillfield.' };
    ['Career', 'sky-dark-tall', 'Mountains', 'sky-light', 'Strong', 'sky-light-tall', 'sky-dark', 'Curious'].forEach((x, i) => { recs['v' + i] = /^sky/.test(x) ? { k: 'tile', src: `/assets/${x}.webp`, t: '', at: 1, o: i } : { k: 'tile', t: x, at: 1, o: i }; });
    ['See the northern lights', 'Publish a paper', 'Learn to cook ten dishes'].forEach((x, i) => { recs['b' + i] = { k: 'bucket', t: x, w: '', done: i === 2, at: 1, o: i }; }); ['Iceland', 'Kyoto', 'Patagonia'].forEach((x, i) => { recs['c' + i] = { k: 'bucket', t: x, w: 'go', done: false, at: 1, o: i }; });
    $('planExample').hidden = false; page = ''; go('today');
  };
  const endExample = quiet => {
    example = false; recs = mine; yearShown = false; weekAt = 0; offers = null; Object.keys(rings).forEach(k => delete rings[k]); PAGES.today.last = '';
    $('planExample').hidden = true; if (!quiet) { page = ''; go('today'); }
  };

  // ---------- go ----------
  MENU.forEach(m => {
    if (!m) { $('planMenu').append(el('hr')); return; }
    const b = btn('', m[1], () => go(m[0])); b.dataset.page = m[0]; $('planMenu').append(b);
  });
  document.querySelectorAll('#planBar [data-page]').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));
  document.querySelectorAll('.plan-back').forEach(b => b.addEventListener('click', () => window.dashBack()));
  $('planLogo').addEventListener('click', () => go('year'));
  $('planMore').addEventListener('click', () => menu(true)); $('planShade').addEventListener('click', () => menu(false));
  $('planExampleEnd').addEventListener('click', () => endExample());
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen && !document.querySelector('.sheet')) menu(false); });
  small.addEventListener('change', () => { if (isOpen) { menu(false); paint(false); } });
  let shownDay = today();
  setInterval(() => { if (!example && today() !== shownDay) { shownDay = today(); offers = null; refresh(); } }, 60000);

  return {
    open, close, load, pull, forget,
    has: n => !!PAGES[n],
    isOpen: () => isOpen,
    given: (d, e) => { dues = d; events = e; refresh(); },
    showWeek: d => { weekAt = Math.floor(daysApart(mondayOf(now()), d) / 7); open('week'); },
    todayTasks: () => Object.values(mine).filter(r => r.k === 'task' && !r.del && r.d === key(new Date())).sort(byOrder),
  };
})();
