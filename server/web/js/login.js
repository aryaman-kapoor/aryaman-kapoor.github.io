// Two-step sign-in: password, then (on a new device) a texted 6-digit code.
(() => {
  const $ = id => document.getElementById(id);
  const steps = { pw: $('stepPw'), code: $('stepCode') };
  const show = name => {
    Object.values(steps).forEach(s => s.classList.remove('on'));
    steps[name].classList.add('on');
    const first = steps[name].querySelector('input');
    if (first) first.focus({ preventScroll: true });
  };
  const post = async (url, body) => {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
      let j = {}; try { j = await r.json(); } catch (e) {}
      return { ok: r.ok, status: r.status, ...j };
    } catch (e) { return { ok: false, error: "Can't reach the server. If it was asleep, wait a minute and try again." }; }
  };
  const busy = (btn, on, label) => { btn.disabled = on; btn.textContent = on ? 'Working…' : label; };

  const pw = $('pw');
  $('pwToggle').addEventListener('click', e => {
    const showing = pw.type === 'password';
    pw.type = showing ? 'text' : 'password';
    e.currentTarget.textContent = showing ? 'Hide' : 'Show';
    e.currentTarget.setAttribute('aria-pressed', String(showing));
  });

  steps.pw.addEventListener('submit', async e => {
    e.preventDefault();
    if (!pw.value) { $('pwErr').textContent = 'Enter your password.'; return; }
    $('pwErr').textContent = '';
    busy($('pwGo'), true, 'Continue');
    const r = await post('/api/login', { password: pw.value });
    busy($('pwGo'), false, 'Continue');
    if (r.next === 'dashboard') { location.href = '/dashboard'; return; }
    if (r.next === 'code') { pw.value = ''; $('codeErr').textContent = ''; show('code'); return; }
    pw.setAttribute('aria-invalid', 'true');
    $('pwErr').textContent = r.error || 'Something went wrong.';
  });

  const boxes = [...$('codeBoxes').querySelectorAll('input')];
  const clearBoxes = () => { boxes.forEach(b => { b.value = ''; }); boxes[0].focus(); };
  boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      b.value = b.value.replace(/\D/g, '').slice(0, 1);
      if (b.value && boxes[i + 1]) boxes[i + 1].focus();
    });
    b.addEventListener('keydown', e => { if (e.key === 'Backspace' && !b.value && boxes[i - 1]) boxes[i - 1].focus(); });
    b.addEventListener('paste', e => {
      const d = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
      if (!d) return;
      e.preventDefault();
      d.split('').forEach((c, j) => { if (boxes[j]) boxes[j].value = c; });
      (boxes[d.length] || boxes[5]).focus();
    });
  });
  steps.code.addEventListener('submit', async e => {
    e.preventDefault();
    const code = boxes.map(b => b.value).join('');
    if (code.length !== 6) { $('codeErr').textContent = 'Enter all 6 digits.'; return; }
    $('codeErr').textContent = '';
    busy($('codeGo'), true, 'Verify');
    const r = await post('/api/verify', { code });
    busy($('codeGo'), false, 'Verify');
    if (r.next === 'dashboard') { location.href = '/dashboard'; return; }
    $('codeErr').textContent = r.error || 'Something went wrong.';
    if (r.restart) { setTimeout(() => show('pw'), 1400); } else clearBoxes();
  });
  $('startOver').addEventListener('click', () => { clearBoxes(); show('pw'); });
})();
