// Runs before the page paints so the saved light/dark choice never flashes.
(function () {
  var m; try { m = localStorage.getItem('mode'); } catch (e) {}
  if (!m) m = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.mode = m;
})();
