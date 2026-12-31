// Dashboard. Data comes from the server (which reads a private repo) after sign-in.
// Everything from the data files is treated as text, never as HTML.
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : null;
  const link = (cls, text, url) => { const a = el('a', cls, text); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  const arr = v => Array.isArray(v) ? v : [];
  const parseDate = s => {
    if (typeof s !== 'string') return new Date(NaN);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  };
  const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const stamp = iso => { const d = parseDate(iso); return isNaN(d) ? '' : `Updated ${fmtDay(d)}, ${fmtTime(d)}`; };
  const left = ms => {
    if (ms <= 0) return 'Past due';
    const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 2) return `${d} days`;
    if (h >= 1) return `${h}h ${m % 60}m`;
    return `${m}m`;
  };
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

  // ---------- network ----------
  const banner = msg => { const b = $('banner'); b.textContent = msg; b.hidden = !msg; };
  const get = async path => {
    try {
      const r = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
      if (r.status === 401) { location.href = '/login'; return { ok: false, unauth: true }; }
      let j = {}; try { j = await r.json(); } catch (e) {}
      return { ok: r.ok, status: r.status, ...j };
    } catch (e) { return { ok: false, error: "Can't reach the server." }; }
  };
  let dataProblem = '';
  const load = async name => {
    const r = await get('/api/data/' + name);
    if (!r.ok) { dataProblem = r.error || dataProblem; return null; }
    return r.data;
  };

  // ---------- what you've seen (kept on this device) ----------
  const seenStore = key => {
    const read = () => { try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch (e) { return new Set(); } };
    return {
      has: id => read().has(id),
      add: ids => { try { const s = read(); ids.forEach(x => s.add(x)); localStorage.setItem(key, JSON.stringify([...s].slice(-300))); } catch (e) {} },
    };
  };
  const tabSeen = seenStore('dash-seen-tab'), itemRead = seenStore('dash-read-item');
  const isFresh = i => { const d = parseDate(i.date); return !isNaN(d) && Date.now() - d < 36 * 3600000; };
  const unseenCount = () => feedItems.filter(i => isFresh(i) && !tabSeen.has(String(i.id))).length;
  const updateChip = () => { const n = unseenCount(), chip = $('chipReading'); chip.textContent = n; chip.hidden = n === 0; };
  const markReadingSeen = () => { tabSeen.add(feedItems.map(i => String(i.id))); updateChip(); };

  // ---------- tabs ----------
  const hour = new Date().getHours();
  const greeting = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const TITLES = { home: `${greeting}, Aryaman`, morning: 'Morning brief', outfit: "Today's outfit", packing: 'Packing', reading: 'Reading', ideas: 'Project ideas', misc: 'Misc ideas', courses: 'Course materials', grades: 'Grades', texts: 'Texts', system: 'System' };
  const tabs = [...document.querySelectorAll('.tab[role="tab"]')]   // Plan isn't one of these: it opens the planner;
  // A tab can hold a few views. Each view keeps its own #name, so older links still work.
  const viewsOf = t => t.dataset.views.split(' ');
  const tabOf = view => tabs.find(t => viewsOf(t).includes(view));
  const lastView = {};   // tab -> the view you left it on
  const subBtns = [...document.querySelectorAll('.sub button')];
  let current = null, textsLoaded = false, endGlide = null;
  const select = (name, { focus = false, updateHash = true } = {}) => {
    if (!TITLES[name]) name = 'home';
    if (endGlide) endGlide();
    const changed = name !== current;
    current = name;
    const group = tabOf(name);
    lastView[group.dataset.tab] = name;
    document.querySelectorAll('.sub').forEach(s => { s.hidden = s.dataset.group !== group.dataset.tab; });
    subBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === name)));
    tabs.forEach(t => {
      const on = t === group;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    document.querySelectorAll('[role="tabpanel"]').forEach(p => {
      const on = p.id === 'p-' + name;
      p.hidden = !on;
      if (on && changed) { p.classList.remove('enter'); void p.offsetWidth; p.classList.add('enter'); }
    });
    $('title').textContent = TITLES[name];
    document.body.dataset.view = name;
    document.title = name === 'home' ? 'Dashboard' : `${TITLES[name]} · Dashboard`;
    if (updateHash && location.hash !== '#' + name && !location.hash.startsWith('#item-')) history.replaceState(null, '', '#' + name);
    if (name === 'texts' && !textsLoaded) loadTexts();
    if (name === 'reading') markReadingSeen();
  };
  // ---------- the planner (planner.js) takes the place of this page and its menu ----------
  const planPage = h => h.startsWith('plan-') && Planner.has(h.slice(5)) ? h.slice(5) : { plan: 'today', due: 'due', week: 'month', 'plan-week': 'month' }[h];
  const openPlan = (page, opts) => {
    if (endGlide) endGlide();
    if (!Planner.isOpen()) history.pushState({ plan: true }, '', '#plan-' + page);   // so the phone's own back gesture works too
    Planner.open(page, opts);
  };
  window.dashBack = () => {
    if (history.state && history.state.plan) { history.back(); return; }
    history.replaceState(null, '', '#' + current); fromHash();
  };
  window.dashPlanChanged = () => { if (homeData.usage !== undefined) renderHome(); };
  $('planTab').addEventListener('click', () => openPlan('today', { pop: true }));
  const viewToOpen = t => lastView[t.dataset.tab] || viewsOf(t)[0];
  const openTab = (t, opts) => select(viewToOpen(t), opts);
  tabs.forEach(t => t.addEventListener('click', () => openTab(t)));
  subBtns.forEach(b => b.addEventListener('click', () => select(b.dataset.view)));
  document.querySelector('.tabs').addEventListener('keydown', e => {
    const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
    const i = tabs.indexOf(tabOf(current));
    let n = -1;
    if (e.key in keys) n = (i + keys[e.key] + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    openTab(tabs[n], { focus: true });
  });
  // ---------- swipe between tabs (phones) ----------
  // Swipe left for the next tab and right for the previous one. The buttons at the top of a tab switch its sections.
  // The page follows the finger one to one with its neighbor beside it. On release it carries on at the finger's speed.
  const phone = matchMedia('(max-width:760px)'), calm = matchMedia('(prefers-reduced-motion:reduce)');
  const GAP = 20, EASE = 'cubic-bezier(.2, .8, .25, 1)';
  let drag = null, frame = 0, swallowUntil = 0;
  const neighbor = side => {   // side: 1 next tab, -1 previous. Opens the same section as tapping that tab.
    const t = tabs[tabs.indexOf(tabOf(current)) + side];
    return t && viewToOpen(t);
  };
  const shift = (n, x, y = 0) => { n.style.transform = `translate3d(${x}px, ${y}px, 0)`; };
  const pin = (n, r) => { n.classList.add('fly'); n.style.left = r.left + 'px'; n.style.top = r.top + 'px'; n.style.width = r.width + 'px'; };
  const unpin = n => { n.classList.remove('fly', 'moving'); n.style.left = n.style.top = n.style.width = n.style.transform = ''; };
  const peerAt = side => {
    if (side in drag.peers) return drag.peers[side];
    const name = neighbor(side);
    if (!name) return (drag.peers[side] = null);
    const n = $('p-' + name);
    n.classList.remove('enter'); n.hidden = false;
    pin(n, { left: drag.box.left, top: Math.max(drag.box.top, 16), width: drag.box.width });
    n.classList.add('moving');
    if (name === 'texts' && !textsLoaded) loadTexts();
    return (drag.peers[side] = n);
  };
  const paintDrag = () => {
    frame = 0;
    if (!drag || !drag.panel) return;
    const side = drag.dx < 0 ? 1 : -1, peer = peerAt(side), other = drag.peers[-side];
    drag.x = peer ? drag.dx : drag.dx * .3;   // nothing further that way: resist
    shift(drag.panel, drag.x);
    if (peer) shift(peer, drag.x + side * drag.span);
    if (other) shift(other, -side * drag.span * 2);
  };
  // Runs the closing motion. A new touch or a tab tap ends it at once, so quick swipes never wait.
  const glide = (moves, ms, done) => {
    const runs = moves.map(([n, from, to]) => n.animate(
      [{ transform: `translate3d(${from[0]}px, ${from[1]}px, 0)` }, { transform: `translate3d(${to[0]}px, ${to[1]}px, 0)` }],
      { duration: calm.matches ? 1 : ms, easing: EASE, fill: 'both' }));
    let over = false;
    const end = () => { if (over) return; over = true; endGlide = null; runs.forEach(r => r.cancel()); done(); };
    endGlide = end;
    runs[0].onfinish = end;
  };
  const release = go => {
    if (frame) { cancelAnimationFrame(frame); paintDrag(); }
    const { panel, peers, x, span, speed } = drag, side = x < 0 ? 1 : -1, peer = peers[side];
    drag = null;
    if (peers[-side]) { peers[-side].hidden = true; unpin(peers[-side]); }
    const time = left => Math.round(Math.min(380, Math.max(200, left / Math.max(Math.abs(speed), .9) * 1.6)));
    if (!go || !peer) {
      const moves = [[panel, [x, 0], [0, 0]]];
      if (peer) moves.push([peer, [x + side * span, 0], [side * span, 0]]);
      glide(moves, 260, () => { unpin(panel); if (peer) { peer.hidden = true; unpin(peer); } });
      return;
    }
    const was = panel.getBoundingClientRect(), from = peer.getBoundingClientRect();
    unpin(peer); unpin(panel);
    select(peer.id.slice(2));
    peer.classList.remove('enter');
    scrollTo({ top: 0, behavior: 'instant' });   // the site scrolls smoothly by default
    const now = peer.getBoundingClientRect();
    panel.hidden = false; pin(panel, was);
    panel.classList.add('moving'); peer.classList.add('moving');
    glide([[peer, [from.left - now.left, from.top - now.top], [0, 0]], [panel, [0, 0], [-side * (span - Math.abs(x)), 0]]],
      time(span - Math.abs(x)), () => { unpin(peer); unpin(panel); panel.hidden = panel.id !== 'p-' + current; });
  };
  document.addEventListener('touchstart', e => {
    if (drag && drag.panel) release(false);
    if (endGlide) endGlide();
    drag = null; swallowUntil = 0;
    const t = e.touches[0];
    // The screen edges belong to the phone's own back gesture.
    if (Planner.isOpen() || !phone.matches || e.touches.length > 1 || t.clientX < 20 || t.clientX > innerWidth - 20) return;
    if (e.target.closest('.rail, .tools') || !getSelection().isCollapsed) return;
    drag = { x0: t.clientX, y0: t.clientY, dx: 0, x: 0, speed: 0, trail: [], peers: {}, panel: null };
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!drag) return;
    if (e.touches.length > 1) { if (drag.panel) release(false); drag = null; return; }
    const t = e.touches[0], dx = t.clientX - drag.x0, dy = t.clientY - drag.y0;
    if (!drag.panel) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.1) { drag = null; return; }   // it's a scroll
      const panel = $('p-' + current);
      panel.classList.remove('enter'); panel.classList.add('moving');
      drag.box = panel.getBoundingClientRect(); drag.span = drag.box.width + GAP; drag.panel = panel;
      drag.x0 = t.clientX;   // start from here, so the page doesn't jump
      return;
    }
    drag.dx = Math.max(-drag.span, Math.min(drag.span, dx));
    drag.trail.push([e.timeStamp, t.clientX]);
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0][0] > 90) drag.trail.shift();
    if (!frame) frame = requestAnimationFrame(paintDrag);
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!drag || !drag.panel) { drag = null; return; }
    swallowUntil = Date.now() + 350;
    const a = drag.trail[0], b = drag.trail[drag.trail.length - 1];
    drag.speed = a && b[0] > a[0] && e.timeStamp - b[0] < 80 ? (b[1] - a[1]) / (b[0] - a[0]) : 0;   // px per ms; 0 if the finger stopped
    const toward = drag.speed * Math.sign(drag.dx);
    // A light flick is enough. Without one, a third of the way does it. Flicking back cancels.
    release(drag.dx !== 0 && toward > -.15 && (toward > .2 || Math.abs(drag.dx) > drag.span * .33));
  });
  document.addEventListener('touchcancel', () => { if (drag && drag.panel) release(false); drag = null; });
  // A swipe that starts on a checkbox or link must not also tap it.
  document.addEventListener('click', e => { if (Date.now() < swallowUntil && e.target.closest('.stage')) { e.preventDefault(); e.stopPropagation(); } }, true);

  const fromHash = () => {
    const h = location.hash.slice(1), page = planPage(h);
    if (page) { if (!current) select('home', { updateHash: false }); Planner.open(page); return; }
    Planner.close();
    if (h.startsWith('item-')) { select('reading', { updateHash: false }); openFromHash(); }
    else select(TITLES[h] ? h : (current || 'home'), { updateHash: false });
  };
  addEventListener('hashchange', fromHash);

  // ---------- header, theme, sign out ----------
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('signout').addEventListener('click', async () => {
    await Planner.forget();
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
    location.href = '/login';
  });

  // ---------- deadlines and calendar: shown on Home and in the planner ----------
  let deadlines = [], upcoming = [], calendar = null;
  const dueId = i => 'due-' + String(i.id || i.title || '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 70);
  const giveDues = () => Planner.given(deadlines, arr(calendar && calendar.events).filter(e => e && !isNaN(parseDate(e.start))));
  const readDeadlines = data => {
    deadlines = arr(data && data.items).filter(i => i && i.due && !isNaN(parseDate(i.due))).map(i => ({ ...i, done: isDone({ id: dueId(i), done: i.done }) })).sort((a, b) => parseDate(a.due) - parseDate(b.due));
    const t = Date.now();
    upcoming = deadlines.filter(i => !i.done && parseDate(i.due) > t);
    const soon = upcoming.filter(i => parseDate(i.due) - t < 7 * 86400000).length;
    const chip = $('chipDue'); chip.textContent = soon; chip.hidden = soon === 0;
  };

  // ---------- Morning ----------
  const renderMorning = data => {
    const body = $('morningBody'); body.replaceChildren();
    const secs = arr(data && data.sections);
    $('morningEmpty').hidden = secs.length > 0;
    $('morningStamp').textContent = stamp(data && data.updated);
    if (!secs.length) return;
    const wrap = el('div', 'mb');
    secs.forEach(s => {
      wrap.append(el('h3', '', s.title || ''));
      const ul = el('ul');
      arr(s.items).forEach(t => ul.append(el('li', '', String(t))));
      wrap.append(ul);
    });
    body.append(wrap);
  };

  // ---------- Outfit ----------
  let outfit = null;
  const isToday = o => { const d = parseDate(o && o.date); return !isNaN(d) && dayKey(d) === dayKey(new Date()); };
  const outfitItems = () => arr(outfit && outfit.items).filter(i => i && i.name);
  const garmentPic = i => {
    const box = el('div', 'gpic');
    const draw = () => { box.innerHTML = garment(String(i.type || ''), String(i.color || ''), String(i.pattern || '')); };
    if (typeof i.photo === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(i.photo)) {
      const img = el('img'); img.alt = ''; img.src = `/api/photo/${i.photo}.jpg`;
      img.addEventListener('error', draw); box.append(img);
    } else draw();
    return box;
  };
  const renderOutfit = () => {
    const body = $('outfitBody'); body.replaceChildren();
    const items = outfitItems();
    $('outfitEmpty').hidden = items.length > 0;
    $('outfitStamp').textContent = items.length ? stamp(outfit.updated) : '';
    if (!items.length) return;
    const d = parseDate(outfit.date), w = outfit.weather || {};
    if (!isToday(outfit) && !isNaN(d)) body.append(el('p', 'muted', `Last pick, from ${fmtDay(d)}`));
    body.append(el('h2', 'ohead', outfit.headline || 'Picked from your closet'));
    if (outfit.reason) body.append(el('p', 'oreason', outfit.reason));
    const rack = el('ul', 'rack');
    items.forEach(i => { const li = el('li'); li.append(garmentPic(i), el('span', '', i.name)); rack.append(li); });
    body.append(rack);
    const facts = [['High', w.hi, '°'], ['Low', w.lo, '°'], ['Feels like', w.feels, '°'], ['Rain or snow', w.rain, '%']].filter(f => num(f[1]) != null);
    if (facts.length) {
      const dl = el('dl', 'owx');
      facts.forEach(([k, v, u]) => { const row = el('div'); row.append(el('dt', '', k), el('dd', '', Math.round(v) + u)); dl.append(row); });
      body.append(dl);
    }
  };

  // ---------- Reading ----------
  let feedItems = [], filter = 'all';
  const renderFeed = () => {
    const feed = $('feed'); feed.replaceChildren();
    const items = feedItems.filter(i => filter === 'all' || i.kind === filter);
    $('feedEmpty').hidden = items.length > 0;
    items.forEach(i => {
      const det = el('details', 'item');
      det.id = 'item-' + String(i.id || '').replace(/[^A-Za-z0-9_-]/g, '');
      const sum = el('summary');
      const d = parseDate(i.date);
      sum.append(el('span', 'src', i.kind === 'brief' ? 'Weekly AI and tech brief' : (i.source || 'Newsletter')));
      const ttl = el('span', 'ttl', i.title || 'Untitled');
      if (isFresh(i) && !itemRead.has(String(i.id))) ttl.append(el('span', 'new', 'New'));
      sum.append(ttl);
      det.addEventListener('toggle', () => { if (det.open) { itemRead.add([String(i.id)]); const tag = ttl.querySelector('.new'); if (tag) tag.remove(); } });
      sum.append(el('span', 'when', isNaN(d) ? '' : fmtDay(d)));
      det.append(sum);
      const body = el('div', 'body');
      arr(i.summary).forEach(p => body.append(el('p', '', String(p))));
      if (arr(i.points).length) {
        const ul = el('ul');
        i.points.forEach(pt => {
          const li = el('li');
          const url = safeUrl(pt && pt.url);
          if (url) li.append(link('', pt.text || url, url)); else li.textContent = (pt && pt.text) || String(pt);
          ul.append(li);
        });
        body.append(ul);
      }
      const links = arr(i.links).map(l => ({ label: l && l.label, url: safeUrl(l && l.url) })).filter(l => l.url);
      if (links.length) {
        const row = el('div', 'links');
        links.forEach(l => row.append(link('btn btn-quiet', l.label || 'Open', l.url)));
        body.append(row);
      }
      det.append(body);
      feed.append(det);
    });
    if (current === 'reading') markReadingSeen(); else updateChip();
    openFromHash();
  };
  document.querySelectorAll('.filters button').forEach(b => b.addEventListener('click', () => {
    filter = b.dataset.f;
    document.querySelectorAll('.filters button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    renderFeed();
  }));
  const openFromHash = () => {
    if (!location.hash.startsWith('#item-')) return;
    const t = document.getElementById(location.hash.slice(1));
    if (!t || !t.matches('details')) return;
    t.open = true;
    t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
    t.scrollIntoView({ block: 'start' });
  };

  // ---------- Project ideas and misc ideas ----------
  // Ticks are kept on this device first, then synced through the server. The newest tick for each idea wins.
  // "done": true in the data file is only the starting state.
  const DONE_KEY = 'dash-done-ideas';
  let ticks = {};   // id -> { done, at, wait }; wait: not on the server yet
  try {
    Object.entries(JSON.parse(localStorage.getItem(DONE_KEY)) || {}).forEach(([k, v]) => {
      ticks[k] = typeof v === 'boolean' ? { done: v, at: 1, wait: true } : v;   // ticks from before syncing have no time
    });
  } catch (e) {}
  const keepTicks = () => { try { localStorage.setItem(DONE_KEY, JSON.stringify(ticks)); } catch (e) {} };
  const isDone = i => { const t = ticks[String(i.id)]; return t ? t.done : i.done === true; };
  const mergeTicks = theirs => {
    let changed = false;
    Object.entries(theirs || {}).forEach(([k, t]) => {
      if (!t || typeof t.done !== 'boolean') return;
      const mine = ticks[k];
      if (mine && mine.wait && mine.at > t.at) return;
      if (!mine || mine.done !== t.done) changed = true;
      ticks[k] = { done: t.done, at: t.at };
    });
    keepTicks();
    return changed;
  };
  const showTicks = () => {
    document.querySelectorAll('.entry').forEach(li => {
      const box = li.querySelector('.tick input'), t = ticks[li.dataset.id];
      if (t) { box.checked = t.done; li.classList.toggle('done', t.done); }
    });
    paintPacking();
    readDeadlines({ items: deadlines }); giveDues();
    renderHome();
  };
  const syncNote = msg => document.querySelectorAll('.sync-note').forEach(n => { n.textContent = msg; });
  let sending = false, sendTimer = 0;
  const sendTicks = async () => {
    const wait = Object.entries(ticks).filter(([, t]) => t.wait).slice(0, 200);
    if (sending || !wait.length) return;
    sending = true;
    let r = { ok: false };
    try {
      const res = await fetch('/api/done', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticks: Object.fromEntries(wait.map(([k, t]) => [k, { done: t.done, at: t.at }])) }) });
      r = { ...(await res.json().catch(() => ({}))), ok: res.ok };
    } catch (e) {}
    sending = false;
    if (!r.ok) { syncNote(r.error || "Couldn't sync your checkmarks. They're saved on this device and will sync later."); return; }
    syncNote('');
    wait.forEach(([k, t]) => { if (ticks[k] && ticks[k].at === t.at) delete ticks[k].wait; });
    if (mergeTicks(r.ticks)) showTicks();
    if (Object.values(ticks).some(t => t.wait)) sendTicks();
  };
  const setDone = (i, on) => {
    ticks[String(i.id)] = { done: on, at: Date.now(), wait: true };
    keepTicks();
    clearTimeout(sendTimer); sendTimer = setTimeout(sendTicks, 500);   // a few quick ticks go as one save
  };
  const pullTicks = async () => {
    const r = await get('/api/data/done');
    if (r.ok && r.data && mergeTicks(r.data.ticks)) showTicks();
    sendTicks();
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullTicks(); });
  let ideas = null, misc = null;
  const entriesOf = data => arr(data && data.items).filter(i => i && i.id && i.title);
  const ideaEntry = (i, { rank, open }) => {
    const li = el('li', 'entry'); li.dataset.id = String(i.id);
    const det = el('details', 'idea'); det.open = open;
    const sum = el('summary');
    if (rank) sum.append(el('span', 'rank', String(rank)));
    const head = el('span', 'ihead');
    head.append(el('span', 'ttl', i.title), el('span', 'pitch', i.pitch || ''));
    if (i.size) head.append(el('span', 'size', i.size));
    sum.append(head); det.append(sum);
    const body = el('div', 'body');
    const part = (label, text) => { if (text) body.append(el('h3', '', label), el('p', '', String(text))); };
    part('Why it ranks here', i.why);
    part('What it is', i.what);
    if (arr(i.build).length) {
      const ol = el('ol'); i.build.forEach(b => ol.append(el('li', '', String(b))));
      body.append(el('h3', '', 'How to build it'), ol);
    }
    part('How to try it', i.try);
    if (arr(i.steps).length) {
      const ol = el('ol'); i.steps.forEach(b => ol.append(el('li', '', String(b))));
      body.append(el('h3', '', 'Steps'), ol);
    }
    if (arr(i.settings).length) {
      const ul = el('ul', 'settings');
      i.settings.forEach(s => { const li = el('li'); li.append(el('b', '', (s && s.name) || ''), el('span', '', (s && s.value) || '')); ul.append(li); });
      body.append(el('h3', '', 'Settings'), ul);
    }
    part('Data', i.data);
    part('Watch out for', i.watch);
    if (arr(i.skills).length) {
      const ul = el('ul', 'skills'); i.skills.forEach(s => ul.append(el('li', '', String(s))));
      body.append(ul);
    }
    const links = arr(i.links).map(l => ({ label: l && l.label, url: safeUrl(l && l.url) })).filter(l => l.url);
    const reel = safeUrl(i.reel);
    if (reel) links.unshift({ label: /^https:\/\/([a-z]+\.)?tiktok\.com\//.test(reel) ? 'Watch the TikTok' : 'Watch the reel', url: reel });
    if (links.length) {
      const row = el('div', 'links');
      links.forEach(l => row.append(link('btn btn-quiet', l.label || 'Open', l.url)));
      body.append(row);
    }
    det.append(body);
    const tick = el('label', 'tick'), box = el('input');
    box.type = 'checkbox'; box.checked = isDone(i);
    box.setAttribute('aria-label', `Seen or done: ${i.title}`);
    li.classList.toggle('done', box.checked);
    box.addEventListener('change', () => { setDone(i, box.checked); li.classList.toggle('done', box.checked); renderHome(); });
    tick.append(box, el('span', '', 'Done'));
    li.append(det, tick);
    return li;
  };
  const renderIdeas = () => {
    const items = entriesOf(ideas);   // listed best first
    $('ideasEmpty').hidden = items.length > 0;
    $('ideasStamp').textContent = items.length ? stamp(ideas.updated) : '';
    const note = $('ideasNote'); note.textContent = (ideas && ideas.note) || ''; note.hidden = !note.textContent;
    const first = items.findIndex(i => !isDone(i));
    $('ideasList').replaceChildren(...items.map((i, k) => ideaEntry(i, { rank: k + 1, open: k === first })));
  };
  const renderMisc = () => {
    const box = $('miscList'); box.replaceChildren();
    const items = entriesOf(misc);
    $('miscEmpty').hidden = items.length > 0;
    $('miscStamp').textContent = items.length ? stamp(misc.updated) : '';
    const catOf = i => i.category || 'Other';
    const cats = [...new Set(items.map(catOf))];   // in the order they first appear
    const sections = cats.map(c => {
      const mine = items.filter(i => catOf(i) === c);
      const sec = el('section', 'cat'), head = el('h2'), ul = el('ul', 'ideas');
      head.append(el('span', '', c), el('span', 'n', `${mine.length} ${mine.length === 1 ? 'idea' : 'ideas'}`));
      mine.forEach(i => ul.append(ideaEntry(i, { open: items.length === 1 })));
      sec.append(head, ul); box.append(sec);
      return sec;
    });
    const pills = $('miscCats'); pills.replaceChildren(); pills.hidden = cats.length < 2;
    [null, ...cats].forEach(c => {
      const b = el('button', '', c || 'All'); b.type = 'button';
      b.setAttribute('aria-pressed', String(c === null));
      b.addEventListener('click', () => {
        [...pills.children].forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        sections.forEach((sec, k) => { sec.hidden = c !== null && cats[k] !== c; });
      });
      pills.append(b);
    });
  };

  // ---------- Packing ----------
  // Ticks sync the same way as ideas. Item ids start with "pack-".
  let packing = null;
  const packItems = () => arr(packing && packing.sections).flatMap(s => arr(s && s.items)).filter(i => i && i.id && i.name);
  const packTrip = () => {
    const t = (packing && packing.trip) || {}, d = parseDate(t.leaves);
    if (isNaN(d)) return { name: t.name || '', when: '' };
    const a = new Date(), b = new Date(d); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
    const days = Math.round((b - a) / 86400000);
    return { name: t.name || '', when: `${fmtDay(d)} at ${fmtTime(d)}` + (days > 1 ? `, in ${days} days` : days === 1 ? ', tomorrow' : days === 0 ? ', today' : '') };
  };
  const paintPacking = () => {
    const all = packItems(), n = all.filter(isDone).length;
    if (!all.length) return;
    $('packCount').textContent = `${n} of ${all.length} packed`;
    $('packMeter').style.width = n / all.length * 100 + '%';
    $('packReset').hidden = n === 0;
    document.querySelectorAll('#packBody .ck').forEach(l => { const t = ticks[l.dataset.id]; if (t) l.querySelector('input').checked = t.done; });
    document.querySelectorAll('#packBody .cat').forEach(s => {
      const boxes = [...s.querySelectorAll('input')];
      s.querySelector('.n').textContent = `${boxes.filter(x => x.checked).length} of ${boxes.length}`;
    });
  };
  const renderPacking = () => {
    const body = $('packBody'); body.replaceChildren();
    const all = packItems();
    $('packEmpty').hidden = all.length > 0;
    $('packStamp').textContent = all.length ? stamp(packing.updated) : '';
    if (!all.length) return;
    const trip = packTrip(), head = el('div', 'pack-head'), info = el('div');
    info.append(el('h2', 'ohead', trip.name || 'Packing list'));
    if (trip.when) info.append(el('p', 'muted', trip.when));
    const reset = el('button', 'btn btn-quiet btn-sm', 'Uncheck all'); reset.type = 'button'; reset.id = 'packReset';
    let armed = 0;   // second tap within 4 seconds confirms
    reset.addEventListener('click', () => {
      if (!armed) { reset.textContent = 'Tap again to uncheck'; armed = setTimeout(() => { armed = 0; reset.textContent = 'Uncheck all'; }, 4000); return; }
      clearTimeout(armed); armed = 0; reset.textContent = 'Uncheck all';
      packItems().filter(isDone).forEach(i => setDone(i, false));
      paintPacking(); renderHome();
    });
    head.append(info, reset);
    const bar = el('div', 'meter'), fill = el('i'); fill.id = 'packMeter'; bar.append(fill);
    const count = el('p', 'pack-count'); count.id = 'packCount';
    const grid = el('div', 'pack-grid');
    arr(packing.sections).forEach(s => {
      const mine = arr(s && s.items).filter(i => i && i.id && i.name);
      if (!mine.length) return;
      const sec = el('section', 'cat'), h = el('h2'), ul = el('ul');
      h.append(el('span', '', s.title || 'Other'), el('span', 'n'));
      mine.forEach(i => {
        const li = el('li'), l = el('label', 'ck'), box = el('input'), txt = el('span', '', i.name);
        l.dataset.id = String(i.id); box.type = 'checkbox'; box.checked = isDone(i);
        if (i.note) txt.append(el('small', '', i.note));
        box.addEventListener('change', () => { setDone(i, box.checked); paintPacking(); renderHome(); });
        l.append(box, txt); li.append(l); ul.append(li);
      });
      sec.append(h, ul); grid.append(sec);
    });
    body.append(head, count, bar, grid);
    paintPacking();
  };

  // ---------- Courses ----------
  const renderCourses = data => {
    const box = $('courses'); box.replaceChildren();
    const courses = arr(data && data.courses);
    $('coursesEmpty').hidden = courses.length > 0;
    $('coursesStamp').textContent = stamp(data && data.updated);
    courses.forEach(c => {
      const card = el('article', 'course');
      card.append(el('h3', '', c.name || c.id || 'Course'));
      const meta = [c.code, c.instructor].filter(Boolean).join(' · ');
      if (meta) card.append(el('p', 'meta', meta));
      const quick = arr(c.links).map(l => ({ label: l && l.label, url: safeUrl(l && l.url) })).filter(l => l.url);
      if (quick.length) { const q = el('div', 'quick'); quick.forEach(l => q.append(link('', l.label || 'Link', l.url))); card.append(q); }
      const mats = arr(c.materials).slice().sort((a, b) => parseDate(b.added) - parseDate(a.added));
      if (mats.length) {
        const wrap = el('div', 'mats');
        wrap.append(el('p', '', `${mats.length} ${mats.length === 1 ? 'summary' : 'summaries'}`));
        mats.forEach(m => {
          const det = el('details', 'mat');
          const sm = el('summary'); sm.append(el('b', '', m.title || 'Untitled'));
          const ad = parseDate(m.added); sm.append(el('span', '', isNaN(ad) ? '' : fmtDay(ad)));
          det.append(sm);
          const body = el('div', 'body');
          arr(m.summary).forEach(p => body.append(el('p', '', String(p))));
          const url = safeUrl(m.url);
          if (url) { const row = el('div', 'links'); row.append(link('btn btn-quiet', 'Open in Drive', url)); body.append(row); }
          det.append(body); wrap.append(det);
        });
        card.append(wrap);
      }
      box.append(card);
    });
  };

  // ---------- Grades ----------
  const num = v => (typeof v === 'number' && isFinite(v)) ? v : null;
  let gradesData = null, goal = 90;
  const gradeOf = c => {
    const weights = arr(c.weights).map(w => ({ cat: String(w.category || ''), w: num(w.weight) })).filter(w => w.cat && w.w != null);
    const scores = arr(c.scores).filter(s => num(s.earned) != null && num(s.possible) > 0);
    let scoredW = 0, pts = 0;
    weights.forEach(w => {
      const sc = scores.filter(s => s.category === w.cat);
      const poss = sc.reduce((a, s) => a + s.possible, 0);
      if (poss) { scoredW += w.w; pts += w.w * sc.reduce((a, s) => a + s.earned, 0) / poss * 100; }
    });
    return scoredW > 0 ? pts / scoredW : null;
  };
  const pct = v => (Math.round(v * 10) / 10).toString().replace(/\.0$/, '') + '%';
  const renderGrades = () => {
    const box = $('grades'); box.replaceChildren();
    const courses = arr(gradesData && gradesData.courses);
    $('gradesEmpty').hidden = courses.length > 0;
    $('gradesStamp').textContent = stamp(gradesData && gradesData.updated);
    courses.forEach(c => {
      const weights = arr(c.weights).map(w => ({ cat: String(w.category || ''), w: num(w.weight) })).filter(w => w.cat && w.w != null);
      const scores = arr(c.scores).filter(s => num(s.earned) != null && num(s.possible) > 0);
      const totalW = weights.reduce((a, w) => a + w.w, 0);
      let scoredW = 0, pts = 0;
      const rows = weights.map(w => {
        const sc = scores.filter(s => s.category === w.cat);
        const poss = sc.reduce((a, s) => a + s.possible, 0);
        const avg = poss ? sc.reduce((a, s) => a + s.earned, 0) / poss * 100 : null;
        if (avg != null) { scoredW += w.w; pts += w.w * avg; }
        return { ...w, avg, n: sc.length };
      });
      const card = el('article', 'gcourse');
      const head = el('div', 'ghead');
      head.append(el('h3', '', c.name || c.id || 'Course'));
      const big = el('div', 'gpct');
      if (scoredW > 0) { big.textContent = pct(pts / scoredW); big.append(el('small', '', `on ${Math.round(scoredW / (totalW || 100) * 100)}% of the grade`)); }
      else { big.textContent = '—'; }
      head.append(big); card.append(head);
      const remaining = totalW - scoredW;
      if (!weights.length) {
        card.append(el('p', 'gneed', "Weights aren't set yet. Ask the assistant to read them from the syllabus in your Drive."));
      } else if (scoredW > 0 && remaining > 0.01) {
        const need = (goal * totalW - pts) / remaining;
        const msg = need > 100 ? `A ${goal} isn't reachable anymore: you'd need ${pct(need)} on the remaining ${pct(remaining / totalW * 100)}.`
          : need <= 0 ? `A ${goal} is already secured, whatever the remaining work scores.`
          : `To finish at ${goal}% you need about ${pct(need)} on the remaining ${pct(remaining / totalW * 100)} of the grade.`;
        card.append(el('p', 'gneed', msg));
      } else if (scoredW > 0) {
        card.append(el('p', 'gneed', `Everything is graded. Final: ${pct(pts / scoredW)}.`));
      }
      if (rows.length) {
        const ul = el('ul', 'gcats');
        rows.forEach(r => {
          const li = el('li');
          li.append(el('span', '', r.cat), el('span', 'w', pct(r.w)), el('span', r.avg == null ? 'a none' : 'a', r.avg == null ? 'no scores' : pct(r.avg)));
          ul.append(li);
        });
        card.append(ul);
      }
      if (scores.length) {
        const det = el('details', 'gscores');
        det.append(el('summary', '', `${scores.length} ${scores.length === 1 ? 'score' : 'scores'}`));
        const ul = el('ul');
        scores.slice().reverse().forEach(s => {
          const li = el('li'); li.append(el('b', '', `${s.title || s.category || 'Score'}`), el('span', '', `${s.earned}/${s.possible}`)); ul.append(li);
        });
        det.append(ul); card.append(det);
      }
      box.append(card);
    });
  };
  document.querySelectorAll('#goalSeg button').forEach(b => b.addEventListener('click', () => {
    goal = +b.dataset.goal;
    document.querySelectorAll('#goalSeg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    renderGrades();
  }));

  // ---------- Texts ----------
  let textCache = null, textFailed = false;
  const fetchTexts = async () => { const r = await get('/api/textlog'); textFailed = !r.ok; textCache = r.ok ? arr(r.messages) : []; return r; };
  // Opening the tab reuses the texts already fetched for Home; the reload button fetches fresh.
  const loadTexts = async fresh => {
    textsLoaded = true;
    const box = $('bubbles'); box.replaceChildren();
    $('textsEmpty').hidden = true;
    const r = (!fresh && textCache && !textFailed) ? { ok: true, messages: textCache } : await fetchTexts();
    if (!r.ok) { $('textsEmpty').hidden = false; $('textsEmpty').textContent = r.error || "Couldn't load texts."; textsLoaded = false; return; }
    const msgs = arr(r.messages);
    if (!msgs.length) { $('textsEmpty').hidden = false; $('textsEmpty').textContent = 'No texts yet.'; return; }
    msgs.forEach(m => {
      const b = el('div', 'bub ' + (m.dir === 'in' ? 'in' : 'out'), m.text || '');
      const d = parseDate(m.at);
      if (!isNaN(d)) b.append(el('small', '', `${fmtDay(d)}, ${fmtTime(d)}`));
      box.append(b);
    });
  };
  $('textsReload').addEventListener('click', () => loadTexts(true));

  // ---------- System ----------
  const renderSystem = (control, usage) => {
    const state = $('sysState');
    const paused = control && control.paused;
    state.textContent = control ? (paused ? 'Paused' : 'Running') : 'Unknown';
    state.className = 'v' + (control && !paused ? ' on' : '');
    const runs = arr(usage && usage.runs);
    const startDay = new Date(); startDay.setHours(0, 0, 0, 0);
    const startWeek = new Date(startDay); startWeek.setDate(startWeek.getDate() - ((startWeek.getDay() + 6) % 7));
    const today = runs.filter(r => new Date(r.at) >= startDay).length;
    const week = runs.filter(r => new Date(r.at) >= startWeek).length;
    const dc = (control && control.daily_run_cap) || 30, wc = (control && control.weekly_run_cap) || 160;
    const set = (v, meter, capEl, n, cap, label) => {
      $(v).textContent = n;
      const p = Math.min(100, Math.round(n / cap * 100));
      $(meter).style.width = p + '%';
      $(meter).classList.toggle('warn', p >= 80);
      $(capEl).textContent = `${p}% of the ${cap}-run ${label} limit`;
    };
    set('sysToday', 'meterToday', 'sysTodayCap', today, dc, 'daily');
    set('sysWeek', 'meterWeek', 'sysWeekCap', week, wc, 'weekly');
  };


  // ---------- Home ----------
  let homeData = {};
  const SVG = 'http://www.w3.org/2000/svg';
  const draw = (tag, attrs, ...kids) => {
    const n = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    n.append(...kids);
    return n;
  };
  // A glass card. Its heading is the button, stretched over the card, so rows inside can have their own controls.
  const homeCard = (name, label, note, open = () => select(name)) => {
    const c = el('section', 'card glass c-' + name), h = el('h2'), b = el('button', 'card-open', label);
    b.type = 'button'; b.addEventListener('click', open);
    h.append(b);
    const top = el('div', 'card-top'); top.append(h);
    if (note) top.append(el('span', 'note', note));
    c.append(top);
    return c;
  };

  // The day's clothes, drawn as one figure from the same garments the Outfit tab uses.
  const LAYERS = ['coat', 'puffer', 'rain', 'jacket', 'blazer', 'hoodie', 'sweater', 'vest', 'shirt', 'polo', 'longsleeve', 'tee', 'tank'];
  const figure = items => {
    const one = types => types.map(t => items.find(i => i.type === t)).find(Boolean);
    const part = (i, x, y, scale, flip) => {
      const g = draw('g', { transform: `translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})` });
      g.innerHTML = garment(String(i.type), String(i.color || ''), String(i.pattern || ''));   // our own drawing; colors are checked there
      const s = g.firstElementChild; s.setAttribute('width', 120); s.setAttribute('height', 140);
      return g;
    };
    const top = one(LAYERS), dress = one(['dress']), legs = one(['jeans', 'pants', 'sweats', 'shorts', 'skirt']);
    const feet = one(['boots', 'sneakers', 'dressshoes', 'sandals']), hat = one(['beanie', 'cap']);
    const s = draw('svg', { viewBox: '0 0 120 282', class: 'figure', 'aria-hidden': 'true' });
    if (feet) s.append(part(feet, 71, 226, .44), part(feet, 49, 226, .44, true));
    if (dress) s.append(part(dress, 0, 40, 1)); else if (legs) s.append(part(legs, 0, 112, 1));
    if (top) s.append(part(top, 0, 14, 1));
    if (hat) s.append(part(hat, 28.8, -16, .52));
    return s;
  };

  // One book per course. With none yet, three empty outlines hold the place.
  const BOOKS = [['#861F41', '#F6EAEE', 62], ['#E5751F', '#170A10', 4], ['#E8DCC6', '#861F41', 38], ['#5E1530', '#F2A65A', 74], ['#C25E14', '#F6EAEE', 24], ['#F2A65A', '#5E1530', 50]];
  const books = count => {
    const n = Math.min(count, BOOKS.length) || 3, w = (82 - 2 * (n - 1)) / n;
    const s = draw('svg', { viewBox: '0 0 82 250', class: 'books' + (count ? '' : ' none'), 'aria-hidden': 'true' });
    BOOKS.slice(0, n).forEach(([cover, band, y], k) => {
      const x = k * (w + 2) + 1, r = { x, y, width: w - 2, height: 248 - y, rx: 3.5 };
      if (!count) { s.append(draw('rect', { ...r, class: 'ghost' })); return; }
      s.append(draw('rect', { ...r, fill: cover, stroke: '#F6EAEE', 'stroke-opacity': .5, 'stroke-width': 1.4 }),
        draw('path', { d: `M${x + 4} ${y + 16}h${w - 10}M${x + 4} ${y + 22}h${w - 10}M${x + 4} 230h${w - 10}`, stroke: band, 'stroke-width': 2 }));
    });
    return s;
  };

  const eventsOn = key => arr(calendar && calendar.events).map(e => ({ e, s: parseDate(e && e.start), end: parseDate(e && e.end) })).filter(x => !isNaN(x.s) && dayKey(x.s) === key);
  const duesOn = key => deadlines.filter(i => dayKey(parseDate(i.due)) === key);

  const todayCard = () => {
    const now = new Date(), key = dayKey(now), rows = [];
    const tickable = r => ({ ...r, done: isDone(r), tick: on => setDone(r, on) });   // a tick by hand wins over the starting state
    const short = s => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return h.toString(36); };
    eventsOn(key).forEach(({ e, s, end }) => rows.push(tickable({ id: `ev-${key}-${short(e.title + '|' + e.start)}`, t: e.all_day ? 0 : +s, title: e.title || 'Event', when: e.all_day ? 'All day' : fmtTime(s), done: !e.all_day && (isNaN(end) ? s : end) < now })));
    duesOn(key).forEach(i => { const d = parseDate(i.due); rows.push({ t: +d, title: i.title || 'Due', when: 'Due ' + fmtTime(d), done: i.done === true, tick: on => { setDone({ id: dueId(i) }, on); i.done = on; readDeadlines({ items: deadlines }); giveDues(); } }); });
    Planner.todayTasks().forEach(t => rows.push({ t: +now + (t.done ? -1 : 1), title: Planner.plain(t.t), links: Planner.linkButtons(t.t), when: 'Task', done: t.done, tick: on => Planner.setDone(t.id, on) }));
    // The scheduled tasks that run today. Ticked when the run is in the log, or by hand; ticking one doesn't stop it.
    const ran = task => arr(homeData.usage && homeData.usage.runs).some(r => r.task === task && dayKey(new Date(r.at)) === key);
    const task = (id, title, h, m) => { const d = new Date(now); d.setHours(h, m, 0, 0); rows.push(tickable({ id: `run-${id}-${key}`, t: +d, title, when: fmtTime(d), done: ran(id) })); };
    if (now.getDay() === 1) task('weekly-brief', 'AI and tech brief', 7, 3);
    task('newsletter-digest', 'Newsletter digest', 20, 47);
    rows.sort((a, b) => a.t - b.t);
    const count = () => `${rows.filter(r => r.done).length} of ${rows.length} done`, c = homeCard('week', 'Today', count(), () => openPlan('today'));
    let from = Math.max(0, rows.findIndex(r => r.t >= now) - 2);
    if (rows.every(r => r.t < now)) from = rows.length - 4;
    from = Math.max(0, Math.min(from, rows.length - 4));
    const shown = rows.slice(from, from + 4), ul = el('ul', 'rows');
    const nowRow = () => { const li = el('li', 'now'); li.append(el('span', '', 'Now'), el('i'), el('span', '', fmtTime(now))); return li; };
    let marked = false;
    shown.forEach(r => {
      if (!marked && r.t > now) { ul.append(nowRow()); marked = true; }
      const li = el('li', r.done ? 'done' : ''), l = el('label', 'ck'), box = el('input');
      box.type = 'checkbox'; box.checked = !!r.done; box.setAttribute('aria-label', `Done: ${r.title}`);
      box.addEventListener('change', () => { r.done = box.checked; r.tick(r.done); li.classList.toggle('done', r.done); c.querySelector('.card-top .note').textContent = count(); });
      l.append(box); li.append(l, el('b', '', r.title), ...(r.links || []), el('span', '', r.when));
      ul.append(li);
    });
    if (!marked) ul.append(nowRow());
    c.append(ul);
    const next = upcoming.find(i => parseDate(i.due) > now && dayKey(parseDate(i.due)) !== key);
    if (next) c.append(el('p', 'note next-up', `Next due: ${next.title || 'Untitled'}, ${fmtDay(parseDate(next.due))}`));
    return c;
  };

  const outfitCard = () => {
    const c = homeCard('outfit', 'Outfit'), items = outfitItems();
    c.classList.add('stand');
    if (!items.length) { c.classList.add('bare'); c.append(el('p', 'note', 'No pick yet. It comes with the morning brief.')); return c; }
    c.append(figure(items), el('p', 'lead', outfit.headline || 'From your closet'));
    const w = outfit.weather || {}, d = parseDate(outfit.date);
    if (!isToday(outfit)) { if (!isNaN(d)) c.append(el('p', 'note', `On ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`)); }
    else if (num(w.hi) != null && num(w.lo) != null) c.append(el('p', 'note', `High ${Math.round(w.hi)}° Low ${Math.round(w.lo)}°`));
    return c;
  };

  const gradesCard = () => {
    const list = arr(gradesData && gradesData.courses).map(c => ({ name: c.name || c.id || 'Course', g: gradeOf(c) }));
    const c = homeCard('grades', 'Grades', list.length ? `Goal ${{ 90: 'A', 80: 'B', 70: 'C' }[goal]}` : '');
    if (!list.length) { c.append(el('p', 'lead', 'No grades yet'), el('p', 'note', 'Try “grade MATH 2405H quiz 3 92/100” in the bar.')); return c; }
    const ul = el('ul', 'bars');
    list.slice(0, 3).forEach(x => {
      const li = el('li'), bar = el('i', 'bar'), fill = el('i');
      fill.style.width = Math.max(0, Math.min(100, x.g || 0)) + '%'; bar.append(fill);
      li.append(el('b', '', x.name), el('span', '', x.g == null ? '—' : pct(x.g)), bar);
      ul.append(li);
    });
    c.append(ul);
    if (list.length > 3) c.append(el('p', 'note', `+${list.length - 3} more`));
    return c;
  };

  const readingCard = () => {
    const fresh = unseenCount(), c = homeCard('reading', 'Reading', fresh ? `${fresh} new` : ''), i = feedItems[0];
    if (!i) { c.append(el('p', 'note', 'Newsletter summaries land here each evening.')); return c; }
    const d = parseDate(i.date);
    c.append(el('p', 'lead', i.title || 'Untitled'), el('p', 'note', [i.kind === 'brief' ? 'Weekly brief' : (i.source || 'Newsletter'), isNaN(d) ? '' : fmtDay(d)].filter(Boolean).join(', ')));
    return c;
  };

  const ideasCard = () => {
    const a = entriesOf(misc), b = entriesOf(ideas), all = a.concat(b), left = () => `${all.filter(i => !isDone(i)).length} to go`;
    const c = homeCard('misc', 'Ideas', all.length ? left() : '');
    if (!all.length) { c.append(el('p', 'note', 'Ideas from the reels you send land here.')); return c; }
    const openA = a.filter(i => !isDone(i)), openB = b.filter(i => !isDone(i));
    const pick = openA.slice(0, Math.max(2, 4 - openB.length)).concat(openB).slice(0, 4);
    if (!pick.length) { c.append(el('p', 'lead', 'All done')); return c; }
    const ul = el('ul', 'rows');
    pick.forEach(i => {
      const li = el('li'), l = el('label', 'ck'), box = el('input');
      box.type = 'checkbox'; box.setAttribute('aria-label', `Seen or done: ${i.title}`);
      box.addEventListener('change', () => {   // stays in the list until the next visit, so a slip can be undone
        setDone(i, box.checked); li.classList.toggle('done', box.checked);
        c.querySelector('.note').textContent = left();
        document.querySelectorAll('.entry').forEach(e => { if (e.dataset.id === String(i.id)) { e.querySelector('.tick input').checked = box.checked; e.classList.toggle('done', box.checked); } });
      });
      l.append(box); li.append(l, el('b', '', i.title), el('span', 'kind', i.category || 'Project'));
      ul.append(li);
    });
    c.append(ul);
    return c;
  };

  const coursesCard = () => {
    const cs = arr(homeData.courses && homeData.courses.courses), c = homeCard('courses', 'Courses');
    c.classList.add('stand');
    c.append(books(cs.length), el('p', 'count-big', String(cs.length)));
    const last = cs.flatMap(x => arr(x.materials)).sort((a, b) => parseDate(b.added) - parseDate(a.added))[0];
    c.append(el('p', 'note', last ? (last.title || 'New summary') : cs.length ? 'No summaries yet' : 'None added yet'));
    return c;
  };

  const strip = () => {
    const box = el('div', 'card glass strip');
    for (let k = 0; k < 14; k++) {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + k);
      const key = dayKey(d), dues = duesOn(key).filter(i => !i.done).length, evs = eventsOn(key).length;
      const b = el('button', 'sday' + (k ? '' : ' today')); b.type = 'button';
      const name = k ? d.toLocaleDateString(undefined, { weekday: 'short' }) + (d.getDate() === 1 ? ', ' + d.toLocaleDateString(undefined, { month: 'short' }) : '') : 'Today';
      const dots = el('span', 'dots');
      for (let j = 0; j < Math.min(4, dues + evs); j++) dots.append(el('i', j < dues ? 'due' : ''));
      b.append(el('span', '', name), el('b', '', String(d.getDate())), dots);
      b.setAttribute('aria-label', `${fmtDay(d)}: ${evs} ${evs === 1 ? 'event' : 'events'}, ${dues} due`);
      b.addEventListener('click', () => { openPlan('month'); Planner.showDay(d); });
      box.append(b);
    }
    return box;
  };

  const renderHome = () => {
    if ($('cards').contains(document.activeElement) && document.activeElement.type === 'checkbox') return;
    $('cards').replaceChildren(todayCard(), outfitCard(), gradesCard(), readingCard(), ideasCard(), coursesCard(), strip());
  };
  setInterval(() => { if (!document.hidden && current === 'home' && homeData.usage !== undefined) renderHome(); }, 60000);

  // ---------- The bar on Home: a sentence for the texting assistant ----------
  // The server saves it and starts the assistant, which does the work and writes its answer back.
  // status: waiting, working (a slow job has started), done, or failed with the reason in reply.
  // One that never gets an answer counts as failed too; a late answer still replaces that.
  let askTimer = 0, asksDrawn = '';
  const pending = new Set();
  const isOpenAsk = a => a.status === 'waiting' || a.status === 'working';
  const askAge = a => Date.now() - parseDate(a.at);
  const askState = a => !isOpenAsk(a) ? (a.status === 'failed' ? 'failed' : 'done') : askAge(a) > (a.status === 'working' ? 25 : 10) * 60000 ? 'late' : 'open';
  const NO_ANSWER = "The assistant didn't answer in time, so this may not have been done. Try again, or text it.";
  const failTitle = text => /^\s*(please\s+)?(add|new|plan|remind|save|journal|move)\b|https?:\/\//i.test(text || '') ? 'Not added' : "That didn't work";
  const askHidden = seenStore('dash-hidden-asks');
  const askCard = ({ text, state, reply, again, dismiss }) => {
    const bad = state === 'failed' || state === 'late', box = el('div', 'ask-log' + (bad ? ' bad' : ''));
    if (bad) box.append(el('p', 'fail', failTitle(text)));
    if (text) { const p = el('p', 'said'); p.append(...Planner.linked(text)); box.append(p); }
    const p = el('p', 'answer' + (state === 'open' ? ' busy' : '')); p.append(...Planner.linked(reply)); box.append(p);
    if (again) { const b = el('button', 'btn btn-quiet btn-sm', 'Try again'); b.type = 'button'; b.addEventListener('click', again); box.append(b); }
    if (dismiss) {
      const x = el('button', 'ask-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss');
      x.addEventListener('click', dismiss); box.append(x);
    }
    return box;
  };
  const askReply = (a, state) => state === 'late' ? NO_ANSWER : state === 'open' ? (a.status === 'working' && a.reply) || 'Working on it. This usually takes a minute or two.' : a.reply || (state === 'failed' ? 'The assistant gave no reason.' : 'Done.');
  let asks = [], askProblem = null;   // askProblem: a sentence that never left this page, and why
  const showAsks = () => {
    const mine = asks.filter(a => askAge(a) < 24 * 3600000 && !askHidden.has(a.id));
    // Always the newest, plus older ones still open or failed, so a failure can't slip by.
    const cards = mine.filter(a => a === asks[asks.length - 1] || askState(a) !== 'done').slice(-4).reverse();
    const drawn = JSON.stringify([askProblem, cards.map(a => [a.id, askState(a), a.reply])]);
    if (drawn === asksDrawn) return;
    asksDrawn = drawn;
    const retry = text => { $('askText').value = text; $('askText').focus(); };
    $('askLog').replaceChildren(
      ...(askProblem ? [askCard({ ...askProblem, state: 'failed', dismiss: () => { askProblem = null; showAsks(); $('askText').focus(); } })] : []),
      ...cards.map(a => {
        const state = askState(a), hide = () => { askHidden.add([a.id]); pending.delete(a.id); showAsks(); $('askText').focus(); };
        return askCard({ text: a.text, state, reply: askReply(a, state), dismiss: state === 'open' ? null : hide,
          again: state === 'failed' || state === 'late' ? () => { hide(); retry(a.text || ''); } : null });
      }));
    $('askLog').hidden = !$('askLog').children.length;
  };
  const checkAsks = async () => {
    clearTimeout(askTimer);
    const r = await get('/api/data/asks');
    if (r.ok) {
      asks = arr(r.data && r.data.asks).filter(a => a && a.id);
      const ended = asks.filter(a => pending.has(a.id) && askState(a) !== 'open');
      asks.forEach(a => { if (askState(a) === 'open') pending.add(a.id); });
      ended.filter(a => !isOpenAsk(a)).forEach(a => pending.delete(a.id));
      const news = ended.filter(a => !isOpenAsk(a) || !late.has(a.id));
      ended.forEach(a => { if (isOpenAsk(a)) late.add(a.id); });
      showAsks();
      if (news.length) {
        if (Planner.isOpen() || current !== 'home') {   // the cards are on Home, so say it here too
          const a = news[news.length - 1], state = askState(a), msg = Planner.plain(askReply(a, state)), bad = state !== 'done';
          Planner.toast((bad ? failTitle(a.text) + ': ' : '') + (msg.length > 180 ? msg.slice(0, 177) + '…' : msg), null, bad ? 12000 : 6000);
        }
        await loadAll();
      }
    }
    if (pending.size && !document.hidden) {
      const age = Math.min(...[...pending].map(i => { const a = asks.find(x => x.id === i); return a ? askAge(a) : 0; }));
      if (age < 60 * 60000) askTimer = setTimeout(checkAsks, age < 10 * 60000 ? 6000 : 30000);
      else if (!r.ok) askTimer = setTimeout(checkAsks, 30000);
    }
  };
  const late = new Set();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && pending.size) checkAsks(); });
  $('ask').addEventListener('submit', async e => {
    e.preventDefault();
    const field = $('askText'), text = field.value.trim(), go = $('askGo');
    if (!text || go.disabled) { field.focus(); return; }
    go.disabled = true;
    let r = { ok: false };
    try {
      const res = await fetch('/api/ask', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (res.status === 401) { location.href = '/login'; return; }
      r = { ...(await res.json().catch(() => ({}))), ok: res.ok };
    } catch (err) {}
    go.disabled = false;
    if (!r.ok) { askProblem = { text, reply: (r.error || "Couldn't reach the server.") + ' Your sentence is still in the bar.' }; showAsks(); return; }
    field.value = ''; field.blur();
    askProblem = null; pending.add(r.ask.id); asks = [...asks, r.ask]; showAsks();
    clearTimeout(askTimer); askTimer = setTimeout(checkAsks, 15000);
  });
  // The microphone shows only where the browser can turn speech into text.
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Speech) {
    const mic = $('askMic'); let ear = null;
    mic.hidden = false;
    mic.addEventListener('click', () => {
      if (ear) { ear.stop(); return; }
      ear = new Speech(); ear.lang = navigator.language || 'en-US'; ear.interimResults = true;
      ear.onresult = ev => { $('askText').value = [...ev.results].map(x => x[0].transcript).join(''); };
      ear.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { askProblem = { text: '', reply: 'The microphone is blocked for this site in your browser settings.' }; showAsks(); } };
      ear.onend = () => { ear = null; mic.setAttribute('aria-pressed', 'false'); };
      mic.setAttribute('aria-pressed', 'true');
      try { ear.start(); } catch (err) { ear.onend(); }
    });
  }

  // ---------- go ----------
  const NAMES = ['deadlines', 'morning', 'feed', 'control', 'usage', 'courses', 'grades', 'calendar', 'outfit', 'ideas', 'misc', 'packing', 'done', 'plan'];
  const loadAll = async () => {
    dataProblem = '';
    const got = await Promise.all(NAMES.map(load));
    const d = Object.fromEntries(NAMES.map((n, i) => [n, got[i]]));
    banner(dataProblem);
    mergeTicks(d.done && d.done.ticks);
    readDeadlines(d.deadlines);
    renderMorning(d.morning);
    outfit = d.outfit; renderOutfit();
    feedItems = arr(d.feed && d.feed.items).slice().sort((a, b) => parseDate(b.date) - parseDate(a.date));
    renderFeed();
    ideas = d.ideas; renderIdeas();
    misc = d.misc; renderMisc();
    packing = d.packing; renderPacking();
    renderCourses(d.courses);
    gradesData = d.grades; renderGrades();
    calendar = d.calendar;
    giveDues();
    if (d.plan) Planner.load(d.plan);
    renderSystem(d.control, d.usage);
    homeData = { usage: d.usage, courses: d.courses };
    renderHome();
  };
  fromHash();
  (async () => {
    await loadAll();
    sendTicks();
    checkAsks();
    fetchTexts();
  })();
})();
