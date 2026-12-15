// Dashboard. Reads JSON files in /data that the scheduled tasks update.
// Everything from those files is treated as text, never as HTML.
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const safeUrl = u => (typeof u === 'string' && u.startsWith('https://')) ? u : null;
  const load = async name => {
    try {
      const r = await fetch(`data/${name}.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      return await r.json();
    } catch (e) { return null; }
  };
  const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const ago = iso => {
    if (!iso) return '';
    const d = new Date(iso); if (isNaN(d)) return '';
    return `Updated ${fmtDay(d)}, ${fmtTime(d)}`;
  };
  const left = ms => {
    if (ms <= 0) return 'Past due';
    const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
    if (d >= 2) return `${d} days`;
    if (h >= 1) return `${h}h ${m % 60}m`;
    return `${m}m`;
  };

  // Header
  const now = new Date();
  const hr = now.getHours();
  $('greet').textContent = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  $('today').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  // Deadlines
  let upcoming = [];
  const renderDeadlines = data => {
    const list = $('deadlines'); list.replaceChildren();
    const items = (data && Array.isArray(data.items) ? data.items : [])
      .filter(i => i && i.due && !isNaN(new Date(i.due)))
      .sort((a, b) => new Date(a.due) - new Date(b.due));
    $('dueStamp').textContent = ago(data && data.updated);
    const t = Date.now();
    const recent = items.filter(i => new Date(i.due) > t - 86400000 || !i.done);
    $('dueEmpty').hidden = recent.length > 0;
    recent.forEach(i => {
      const d = new Date(i.due);
      const li = el('li', i.done ? 'done' : '');
      li.append(el('span', 'tag', i.course || 'Class'));
      const t1 = el('span', 't', i.title || 'Untitled');
      t1.append(el('span', 'm', `${fmtDay(d)}, ${fmtTime(d)}${i.note ? ' · ' + i.note : ''}`));
      li.append(t1);
      li.append(el('span', 'left', i.done ? 'Done' : left(d - t)));
      list.append(li);
    });
    upcoming = items.filter(i => !i.done && new Date(i.due) > t);
    tick();
  };
  const tick = () => {
    const n = upcoming.find(i => new Date(i.due) > Date.now());
    $('next').hidden = !n;
    if (!n) return;
    const d = new Date(n.due);
    $('nextCount').textContent = left(d - Date.now());
    $('nextTitle').textContent = n.title || 'Untitled';
    $('nextMeta').textContent = `${n.course ? n.course + ', ' : ''}${fmtDay(d)} at ${fmtTime(d)}`;
  };
  setInterval(tick, 30000);

  // Morning brief (school part only)
  const renderMorning = data => {
    const body = $('morningBody'); body.replaceChildren();
    const secs = data && Array.isArray(data.sections) ? data.sections : [];
    $('morningEmpty').hidden = secs.length > 0;
    $('morningStamp').textContent = ago(data && data.updated);
    if (!secs.length) return;
    const wrap = el('div', 'mb');
    secs.forEach(s => {
      wrap.append(el('h3', '', s.title || ''));
      const ul = el('ul');
      (s.items || []).forEach(t => ul.append(el('li', '', String(t))));
      wrap.append(ul);
    });
    body.append(wrap);
  };

  // Reading feed
  let feedItems = [], filter = 'all';
  const renderFeed = () => {
    const feed = $('feed'); feed.replaceChildren();
    const items = feedItems.filter(i => filter === 'all' || i.kind === filter);
    $('feedEmpty').hidden = items.length > 0;
    items.forEach(i => {
      const det = el('details', 'item');
      det.id = 'item-' + String(i.id || '').replace(/[^A-Za-z0-9_-]/g, '');
      const sum = el('summary');
      const d = new Date(i.date);
      sum.append(el('span', 'src', i.kind === 'brief' ? 'Weekly AI and tech brief' : (i.source || 'Newsletter')));
      const ttl = el('span', 'ttl', i.title || 'Untitled');
      if (!isNaN(d) && Date.now() - d < 36 * 3600000) ttl.append(el('span', 'new', 'New'));
      sum.append(ttl);
      sum.append(el('span', 'when', isNaN(d) ? '' : fmtDay(d)));
      det.append(sum);

      const body = el('div', 'body');
      (i.summary || []).forEach(p => body.append(el('p', '', String(p))));
      if (Array.isArray(i.points) && i.points.length) {
        const ul = el('ul');
        i.points.forEach(pt => {
          const li = el('li');
          const url = safeUrl(pt && pt.url);
          if (url) {
            const a = el('a', '', pt.text || url); a.href = url; a.target = '_blank'; a.rel = 'noopener';
            li.append(a);
          } else li.textContent = (pt && pt.text) || String(pt);
          ul.append(li);
        });
        body.append(ul);
      }
      const links = (i.links || []).map(l => ({ label: l.label, url: safeUrl(l.url) })).filter(l => l.url);
      if (links.length) {
        const row = el('div', 'links');
        links.forEach(l => {
          const a = el('a', 'btn btn-quiet', l.label || 'Open'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener';
          row.append(a);
        });
        body.append(row);
      }
      det.append(body);
      feed.append(det);
    });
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
    if (!t) return;
    t.open = true;
    t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
    t.scrollIntoView({ block: 'start' });
  };
  addEventListener('hashchange', openFromHash);

  // System
  const renderSystem = (control, usage) => {
    const state = $('sysState');
    const paused = control && control.paused;
    state.textContent = control ? (paused ? 'Paused' : 'Running') : 'Unknown';
    state.className = 'v' + (control && !paused ? ' on' : '');
    const runs = usage && Array.isArray(usage.runs) ? usage.runs : [];
    const startDay = new Date(); startDay.setHours(0, 0, 0, 0);
    const startWeek = new Date(startDay); startWeek.setDate(startWeek.getDate() - ((startWeek.getDay() + 6) % 7));
    const today = runs.filter(r => new Date(r.at) >= startDay).length;
    const week = runs.filter(r => new Date(r.at) >= startWeek).length;
    const dc = (control && control.daily_run_cap) || 30, wc = (control && control.weekly_run_cap) || 160;
    const set = (v, meter, capEl, n, cap, label) => {
      $(v).textContent = n;
      const pct = Math.min(100, Math.round(n / cap * 100));
      $(meter).style.width = pct + '%';
      $(meter).classList.toggle('warn', pct >= 80);
      $(capEl).textContent = `${pct}% of the ${cap}-run ${label} limit`;
    };
    set('sysToday', 'meterToday', 'sysTodayCap', today, dc, 'daily');
    set('sysWeek', 'meterWeek', 'sysWeekCap', week, wc, 'weekly');
  };

  (async () => {
    const [deadlines, morning, feed, control, usage] = await Promise.all(
      ['deadlines', 'morning', 'feed', 'control', 'usage'].map(load));
    renderDeadlines(deadlines);
    renderMorning(morning);
    feedItems = (feed && Array.isArray(feed.items) ? feed.items : [])
      .slice().sort((a, b) => new Date(b.date) - new Date(a.date));
    renderFeed();
    renderSystem(control, usage);
  })();
})();
