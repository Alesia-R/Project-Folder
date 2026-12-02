// Home screen: shown first, over the map. Load AFTER app.js and memory.js (it uses their "map" and "Add a point" button).
//   Métro service -> the map WITH the side panel     (address ...#metro)
//   Add info      -> the map WITHOUT the side panel, with the "Add a point" panel open   (address ...#add)
//   ← Home        -> back to the home screen         (address with no #)
// The address changes with each view, so the browser's Back button goes back to the home screen.

(function () {
  const body = document.body;
  const home = document.getElementById('home');
  const mapParts = [document.querySelector('header'), document.querySelector('main')];

  function show(view) {
    const onHome = view !== 'metro' && view !== 'add';
    body.classList.toggle('home-open', onHome);
    body.classList.toggle('no-sidebar', view === 'add');
    // Keyboard and screen-reader users only reach what is on screen.
    home.inert = !onHome;
    mapParts.forEach(function (el) { el.inert = onHome; });
    if (onHome) { return; }
    map.invalidateSize();   // the map's width changes when the side panel comes or goes
    if (view === 'add') {
      const dot = document.querySelector('.memory-dot');
      if (dot && !dot.hidden) { dot.click(); }   // opens "Add to the map"
    }
  }

  function viewFromAddress() { return location.hash.replace('#', ''); }

  function go(view) {
    if (viewFromAddress() === view) { show(view); return; }
    if (view) { location.hash = view; } else { history.pushState('', document.title, location.pathname + location.search); show(''); }
  }

  window.addEventListener('hashchange', function () { show(viewFromAddress()); });
  window.addEventListener('popstate', function () { show(viewFromAddress()); });

  document.getElementById('home-metro').addEventListener('click', function () { go('metro'); });
  document.getElementById('home-add').addEventListener('click', function () { go('add'); });
  document.getElementById('go-home').addEventListener('click', function () { go(''); });

  // "About this map": a copy of the side panel's "About this map" text, so it is written in one place only.
  const dialog = document.getElementById('about-dialog');
  const about = document.querySelector('#panel .about');
  const dialogBody = document.getElementById('about-dialog-body');
  Array.prototype.forEach.call(about.children, function (el) {
    if (el.tagName !== 'SUMMARY') { dialogBody.append(el.cloneNode(true)); }
  });
  document.getElementById('home-about').addEventListener('click', function () { dialog.showModal(); });
  dialog.querySelector('.about-dialog-close').addEventListener('click', function () { dialog.close(); });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) { dialog.close(); } });   // click outside the box

  show(viewFromAddress());
})();
