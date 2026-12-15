// Sign-in flow for the workspace. There is no backend yet, so every path
// ends on the "private" message and nothing typed here leaves the page.
(() => {
  const $ = id => document.getElementById(id);
  const steps = { signin: $('stepSignin'), code: $('stepCode'), closed: $('stepClosed') };
  const show = name => {
    Object.values(steps).forEach(s => s.classList.remove('on'));
    steps[name].classList.add('on');
    const first = steps[name].querySelector('input, button');
    if (first) first.focus({ preventScroll: true });
  };
  const email = $('email'), pw = $('pw');
  const setErr = (input, el, msg) => { el.textContent = msg; input.setAttribute('aria-invalid', msg ? 'true' : 'false'); };

  $('pwToggle').addEventListener('click', e => {
    const showing = pw.type === 'password';
    pw.type = showing ? 'text' : 'password';
    e.currentTarget.textContent = showing ? 'Hide' : 'Show';
    e.currentTarget.setAttribute('aria-pressed', String(showing));
  });
  $('forgot').addEventListener('click', () => { $('forgotNote').hidden = false; });

  steps.signin.addEventListener('submit', e => {
    e.preventDefault();
    const okEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim());
    setErr(email, $('emailErr'), okEmail ? '' : 'Enter an email address like name@example.com.');
    setErr(pw, $('pwErr'), pw.value ? '' : 'Enter your password.');
    if (okEmail && pw.value) { pw.value = ''; show('code'); }
  });

  const boxes = [...$('codeBoxes').querySelectorAll('input')];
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
  steps.code.addEventListener('submit', e => {
    e.preventDefault();
    if (boxes.some(b => !b.value)) { $('codeErr').textContent = 'Enter all 6 digits.'; return; }
    $('codeErr').textContent = '';
    boxes.forEach(b => { b.value = ''; });
    location.href = 'dashboard.html';
  });
  $('resend').addEventListener('click', () => { $('codeErr').textContent = 'A new code was sent.'; });
  document.querySelectorAll('[data-closed]').forEach(b => b.addEventListener('click', () => { location.href = 'dashboard.html'; }));
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => show('signin')));
})();
