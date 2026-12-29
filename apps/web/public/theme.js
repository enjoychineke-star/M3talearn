// Puts the chosen look on the page before anything is drawn. src/lib/look.ts takes over once the app has loaded.
(function () {
  var look = {};
  try {
    look = JSON.parse(localStorage.getItem('m3ta.look') || '{}') || {};
  } catch (e) {
    // Private window, or nothing saved: the original look.
  }
  var mode = look.mode === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : look.mode;
  var root = document.documentElement;
  root.dataset.mode = mode === 'light' ? 'light' : 'dark';
  if (typeof look.accent === 'string') root.dataset.accent = look.accent;
  if (typeof look.text === 'string') root.dataset.text = look.text;
})();
