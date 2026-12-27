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
  const TITLES = { home: greeting, due: 'Due', week: 'This week', morning: 'Morning brief', outfit: "Today's outfit", packing: 'Packing', reading: 'Reading', ideas: 'Project ideas', misc: 'Misc ideas', courses: 'Course materials', grades: 'Grades', texts: 'Texts', system: 'System' };
  const tabs = [...document.querySelectorAll('.tab')];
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
    document.title = name === 'home' ? 'Dashboard' : `${TITLES[name]} · Dashboard`;
    if (updateHash && location.hash !== '#' + name && !location.hash.startsWith('#item-')) history.replaceState(null, '', '#' + name);
    if (name === 'texts' && !textsLoaded) loadTexts();
    if (name === 'reading') markReadingSeen();
  };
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
    if (!phone.matches || e.touches.length > 1 || t.clientX < 20 || t.clientX > innerWidth - 20) return;
    if (e.target.closest('.rail, .fab') || !getSelection().isCollapsed) return;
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
    const h = location.hash.slice(1);
    if (h.startsWith('item-')) { select('reading', { updateHash: false }); openFromHash(); }
    else select(TITLES[h] ? h : (current || 'home'), { updateHash: false });
  };
  addEventListener('hashchange', fromHash);

  // ---------- header, theme, sign out ----------
  $('today').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('signout').addEventListener('click', async () => {
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
    location.href = '/login';
  });

  // ---------- Due ----------
  let deadlines = [], upcoming = [];
  const renderDeadlines = data => {
    const list = $('deadlines'); list.replaceChildren();
    const items = arr(data && data.items)
      .filter(i => i && i.due && !isNaN(parseDate(i.due)))
      .sort((a, b) => parseDate(a.due) - parseDate(b.due));
    deadlines = items;
    $('dueStamp').textContent = stamp(data && data.updated);
    const t = Date.now();
    const recent = items.filter(i => parseDate(i.due) > t - 86400000 || !i.done);
    $('dueEmpty').hidden = recent.length > 0;
    recent.forEach(i => {
      const d = parseDate(i.due);
      const li = el('li', i.done ? 'done' : '');
      li.append(el('span', 'tag', i.course || 'Class'));
      const t1 = el('span', 't', i.title || 'Untitled');
      t1.append(el('span', 'm', `${fmtDay(d)}, ${fmtTime(d)}${i.note ? ' · ' + i.note : ''}`));
      li.append(t1);
      li.append(el('span', 'left', i.done ? 'Done' : left(d - t)));
      list.append(li);
    });
    upcoming = items.filter(i => !i.done && parseDate(i.due) > t);
    const soon = upcoming.filter(i => parseDate(i.due) - t < 7 * 86400000).length;
    const chip = $('chipDue'); chip.textContent = soon; chip.hidden = soon === 0;
    tick();
  };
  const tick = () => {
    const n = upcoming.find(i => parseDate(i.due) > Date.now());
    $('next').hidden = !n;
    if (!n) return;
    const d = parseDate(n.due);
    $('nextCount').textContent = left(d - Date.now());
    $('nextTitle').textContent = n.title || 'Untitled';
    $('nextMeta').textContent = `${n.course ? n.course + ', ' : ''}${fmtDay(d)} at ${fmtTime(d)}`;
  };
  setInterval(tick, 30000);

  // ---------- Week ----------
  let calendar = null, weekOffset = 0;
  const monday = off => {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + off * 7);
    return d;
  };
  const renderWeek = () => {
    const box = $('week'); box.replaceChildren();
    const events = arr(calendar && calendar.events);
    $('weekEmpty').hidden = events.length > 0 || deadlines.length > 0;
    $('weekStamp').textContent = stamp(calendar && calendar.updated);
    const start = monday(weekOffset);
    const end = new Date(start); end.setDate(end.getDate() + 6);
    $('wkRange').textContent = `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
    const byDay = {};
    const put = (d, item) => (byDay[dayKey(d)] = byDay[dayKey(d)] || []).push(item);
    events.forEach(e => {
      const s = parseDate(e && e.start); if (isNaN(s)) return;
      put(s, { t: s.getTime(), title: e.title || 'Event', when: e.all_day ? 'All day' : fmtTime(s), where: e.where || '', due: false });
    });
    deadlines.filter(i => !i.done).forEach(i => {
      const d = parseDate(i.due); put(d, { t: d.getTime(), title: i.title || 'Due', when: `Due ${fmtTime(d)}`, where: i.course || '', due: true });
    });
    const todayKey = dayKey(new Date());
    for (let k = 0; k < 7; k++) {
      const d = new Date(start); d.setDate(d.getDate() + k);
      const col = el('div', 'day' + (dayKey(d) === todayKey ? ' today' : ''));
      const h = el('h3'); h.append(el('span', '', d.toLocaleDateString(undefined, { weekday: 'short' })), el('span', '', String(d.getDate())));
      col.append(h);
      const list = (byDay[dayKey(d)] || []).sort((a, b) => a.t - b.t);
      if (!list.length) col.append(el('p', 'none', '—'));
      list.forEach(x => {
        const ev = el('div', 'ev' + (x.due ? ' due' : ''));
        ev.append(el('b', '', x.title), el('span', '', x.where ? `${x.when} · ${x.where}` : x.when));
        col.append(ev);
      });
      box.append(col);
    }
  };
  $('wkPrev').addEventListener('click', () => { weekOffset--; renderWeek(); });
  $('wkNext').addEventListener('click', () => { weekOffset++; renderWeek(); });
  $('wkToday').addEventListener('click', () => { weekOffset = 0; renderWeek(); });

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
  const ICONS = {};
  tabs.forEach(t => { ICONS[t.dataset.tab] = t.querySelector('svg').innerHTML; });
  subBtns.forEach(b => { ICONS[b.dataset.view] = b.querySelector('svg').innerHTML; });
  const svgIcon = name => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name] || ''; // our own markup, copied from the tab and section buttons
    return s;
  };
  let homeData = {};
  const tile = (name, label, wide) => {
    const b = el('button', 'tile glass' + (wide ? ' w2' : ''));
    b.type = 'button';
    b.addEventListener('click', () => select(name));
    const h = el('div', 'th'); h.append(svgIcon(name), el('span', '', label), el('span', 'go', 'Open'));
    b.append(h);
    return b;
  };
  const renderHome = () => {
    const box = $('bento'); box.replaceChildren();
    const now = Date.now();
    const { morning, control, usage, courses } = homeData;

    // Due
    const due = tile('due', 'Next due', true);
    const n = upcoming.find(i => parseDate(i.due) > now);
    if (n) {
      const d = parseDate(n.due);
      due.append(el('div', 'big', left(d - now)), el('div', 'line', n.title || 'Untitled'));
      const week = upcoming.filter(i => parseDate(i.due) - now < 7 * 86400000).length;
      due.append(el('div', 'sub', `${n.course ? n.course + ', ' : ''}${fmtDay(d)} at ${fmtTime(d)} · ${week} due this week`));
    } else due.append(el('div', 'mid', 'All clear'), el('div', 'sub', 'Nothing due right now.'));
    box.append(due);

    // Today
    const today = tile('week', 'Today', true);
    const tk = dayKey(new Date());
    const items = [];
    arr(calendar && calendar.events).forEach(e => { const s = parseDate(e && e.start); if (!isNaN(s) && dayKey(s) === tk) items.push({ t: s, title: e.title || 'Event', when: e.all_day ? 'All day' : fmtTime(s) }); });
    upcoming.forEach(i => { const d = parseDate(i.due); if (dayKey(d) === tk) items.push({ t: d, title: i.title || 'Due', when: 'Due ' + fmtTime(d) }); });
    items.sort((a, b) => a.t - b.t);
    if (items.length) {
      const ul = el('ul');
      items.slice(0, 4).forEach(x => { const li = el('li'); li.append(el('b', '', x.title), el('span', '', x.when)); ul.append(li); });
      today.append(ul);
      if (items.length > 4) today.append(el('div', 'sub', `+${items.length - 4} more`));
    } else today.append(el('div', 'mid', 'Free day'), el('div', 'sub', 'Nothing on your calendar today.'));
    box.append(today);

    // Outfit
    const of = tile('outfit', "Today's outfit", true);
    const oi = isToday(outfit) ? outfitItems() : [];
    if (oi.length) {
      of.append(el('div', 'line', outfit.headline || 'Picked from your closet'));
      const row = el('div', 'orow'); oi.slice(0, 6).forEach(i => row.append(garmentPic(i))); of.append(row);
      of.append(el('div', 'sub', oi.map(i => i.name).join(', ')));
    } else of.append(el('div', 'mid', 'No pick yet'), el('div', 'sub', 'Arrives with the morning brief.'));
    box.append(of);

    // Packing
    const pk = tile('packing', 'Packing', true), pa = packItems(), pn = pa.filter(isDone).length;
    if (pa.length) {
      const trip = packTrip();
      pk.append(el('div', 'mid', pn === pa.length ? 'All packed' : `${pn} of ${pa.length} packed`));
      pk.append(el('div', 'sub', [trip.name, trip.when].filter(Boolean).join(' · ')));
    } else pk.append(el('div', 'none', 'No packing list yet.'));
    box.append(pk);

    // Grades
    const gr = tile('grades', 'Grades');
    const gc = arr(gradesData && gradesData.courses);
    if (gc.length) {
      const ul = el('ul');
      gc.slice(0, 4).forEach(c => { const g = gradeOf(c); const li = el('li'); li.append(el('b', '', c.name || c.id || 'Course'), el('span', g == null ? '' : 'pct', g == null ? '—' : pct(g))); ul.append(li); });
      gr.append(ul);
    } else gr.append(el('div', 'none', 'Text a score to start tracking.'));
    box.append(gr);

    // Reading
    const rd = tile('reading', 'Reading');
    if (feedItems.length) {
      const fresh = unseenCount();
      rd.append(el('div', 'line', feedItems[0].title || 'Untitled'));
      rd.append(el('div', 'sub', fresh ? `${fresh} new` : (feedItems[0].kind === 'brief' ? 'Weekly brief' : (feedItems[0].source || 'Newsletter'))));
    } else rd.append(el('div', 'none', 'Newsletter summaries land here each evening.'));
    box.append(rd);

    // Project ideas and misc ideas: the first one not ticked off
    const ideaTile = (name, label, data, none) => {
      const b = tile(name, label, true), all = entriesOf(data), open = all.filter(i => !isDone(i));
      if (open.length) b.append(el('div', 'line', open[0].title), el('div', 'none', open[0].pitch || ''), el('div', 'sub', `${open.length} of ${all.length} to go`));
      else if (all.length) b.append(el('div', 'mid', 'All done'), el('div', 'sub', `${all.length} ticked off`));
      else b.append(el('div', 'none', none));
      return b;
    };
    const id = ideaTile('ideas', 'Project ideas', ideas, 'No project ideas yet.');
    const mi = ideaTile('misc', 'Misc ideas', misc, 'Ideas from the reels you send land here.');

    // Courses
    const co = tile('courses', 'Courses');
    const cs = arr(courses && courses.courses);
    if (cs.length) {
      const mats = cs.flatMap(c => arr(c.materials).map(m => ({ ...m, course: c.name }))).sort((a, b) => parseDate(b.added) - parseDate(a.added));
      co.append(el('div', 'mid', String(cs.length)));
      co.append(el('div', 'sub', mats.length ? `Latest: ${mats[0].title || 'summary'}` : `${cs.length === 1 ? 'course' : 'courses'}, no summaries yet`));
    } else co.append(el('div', 'none', 'Text "summarize week 5 of MATH 2405H" to add one.'));
    box.append(co);

    // Texts
    const tx = tile('texts', 'Texts');
    const last = (textCache || []).slice(-1)[0];
    if (last) {
      tx.append(el('div', 'quote', last.text || ''));
      const d = parseDate(last.at);
      tx.append(el('div', 'sub', `${last.dir === 'in' ? 'You' : 'Assistant'}${isNaN(d) ? '' : ', ' + fmtTime(d)}`));
    } else tx.append(el('div', 'none', textFailed ? "Couldn't load texts." : textCache ? 'No texts yet.' : 'Loading…'));
    box.append(tx);

    // Morning
    const mo = tile('morning', 'Morning brief', true);
    const secs = arr(morning && morning.sections);
    if (secs.length) {
      const ul = el('ul');
      secs.flatMap(s => arr(s.items)).slice(0, 3).forEach(t => { const li = el('li'); li.append(el('b', '', String(t))); ul.append(li); });
      mo.append(ul);
      mo.append(el('div', 'sub', stamp(morning.updated)));
    } else mo.append(el('div', 'mid', 'Paused'), el('div', 'sub', 'Starts again with the semester.'));
    box.append(mo);

    // System
    const sy = tile('system', 'System', true);
    const paused = control && control.paused;
    const st = el('div', 'mid'); st.append(el('span', 'dot' + (paused || !control ? ' off' : '')), document.createTextNode(control ? (paused ? 'Paused' : 'Running') : 'Unknown'));
    sy.append(st);
    const startDay = new Date(); startDay.setHours(0, 0, 0, 0);
    const runs = arr(usage && usage.runs).filter(r => new Date(r.at) >= startDay).length;
    const cap = (control && control.daily_run_cap) || 30;
    sy.append(el('div', 'sub', `${runs} of ${cap} runs used today`));
    box.append(sy);
    box.append(id, mi);
  };

  // ---------- go ----------
  fromHash();
  (async () => {
    const [dl, morning, feed, control, usage, courses, grades, cal, fit, idea, more, pack, saved] = await Promise.all(
      ['deadlines', 'morning', 'feed', 'control', 'usage', 'courses', 'grades', 'calendar', 'outfit', 'ideas', 'misc', 'packing', 'done'].map(load));
    if (dataProblem) banner(dataProblem);
    renderDeadlines(dl);
    renderMorning(morning);
    outfit = fit; renderOutfit();
    feedItems = arr(feed && feed.items).slice().sort((a, b) => parseDate(b.date) - parseDate(a.date));
    renderFeed();
    mergeTicks(saved && saved.ticks);
    ideas = idea; renderIdeas();
    misc = more; renderMisc();
    packing = pack; renderPacking();
    renderCourses(courses);
    gradesData = grades; renderGrades();
    calendar = cal; renderWeek();
    renderSystem(control, usage);
    homeData = { morning, control, usage, courses };
    renderHome();
    sendTicks();
    await fetchTexts();
    renderHome();
  })();
})();
