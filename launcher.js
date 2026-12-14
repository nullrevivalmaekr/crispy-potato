'use strict';
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var D = window.desk, info = null, user = null, places = [], serverFrom = 'login';
  var BASEPLATE = { id: 0, name: 'Baseplate', creator: 'Aquaration', playing: 0, image: '' };

  function view(name) {
    ['boot', 'server', 'login', 'home'].forEach(function (v) { $('v-' + v).classList.toggle('on', v === name); });
    if (name === 'login') setTimeout(function () { ($('user-in').value ? $('pass-in') : $('user-in')).focus(); }, 30);
    if (name === 'server') setTimeout(function () { $('server-in').focus(); $('server-in').select(); }, 30);
  }
  function show(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }
  function host() { try { return new URL(info.serverUrl).host; } catch (e) { return info.serverUrl; } }
  function untilText(t) { if (!t) return ' (permanent)'; var d = new Date(t); return isNaN(d) ? '' : ' until ' + d.toLocaleString(); }

  /* ---------- start ---------- */
  function boot() {
    $('boot-msg').textContent = 'Connecting to ' + host() + '...'; view('boot');
    D.me().then(function (r) {
      if (!r.ok) {
        if (r.offline) { show($('server-err'), r.error); $('server-in').value = info.serverUrl; $('server-cancel').hidden = true; serverFrom = 'boot'; return view('server'); }
        return toLogin();
      }
      if (r.user) { user = r.user; return toHome(); }
      toLogin();
    });
  }
  function toLogin(msg) {
    $('srv-label').textContent = host(); $('user-in').value = $('user-in').value || info.lastUser || ''; $('pass-in').value = '';
    show($('login-err'), msg); $('login-extra').hidden = true; view('login');
  }

  /* ---------- server ---------- */
  function openServer(from) { serverFrom = from; $('server-in').value = info.serverUrl; show($('server-err'), ''); $('server-cancel').hidden = false; view('server'); }
  $('change-server').onclick = function (e) { e.preventDefault(); openServer('login'); };
  $('server-cancel').onclick = function () { if (serverFrom === 'home') view('home'); else toLogin(); };
  function connectServer() {
    var b = $('server-ok'); b.disabled = true; b.textContent = 'Checking...'; show($('server-err'), '');
    D.setServer($('server-in').value).then(function (r) {
      b.disabled = false; b.textContent = 'Connect';
      if (!r.ok) return show($('server-err'), r.error);
      info.serverUrl = r.url; user = null; boot();
    });
  }
  $('server-ok').onclick = connectServer;
  $('server-in').onkeydown = function (e) { if (e.key === 'Enter') connectServer(); };

  /* ---------- login ---------- */
  function doLogin() {
    var b = $('login-ok'); b.disabled = true; b.textContent = 'Logging in...'; show($('login-err'), ''); $('login-extra').hidden = true;
    D.login($('user-in').value, $('pass-in').value).then(function (r) {
      b.disabled = false; b.textContent = 'Log in';
      if (r.ok) { user = r.user; info.lastUser = $('user-in').value; $('pass-in').value = ''; return toHome(); }
      var msg = r.error;
      if (r.banned) msg = 'This account is banned' + untilText(r.until) + (r.reason ? '. Reason: ' + r.reason : '.');
      show($('login-err'), msg); $('login-extra').hidden = !r.needDiscord;
      $('pass-in').select();
    });
  }
  $('login-ok').onclick = doLogin;
  $('pass-in').onkeydown = $('user-in').onkeydown = function (e) { if (e.key === 'Enter') doLogin(); };
  $('open-site').onclick = function () { D.openWeb('/'); };
  $('signup-link').onclick = function (e) { e.preventDefault(); D.openWeb('/signup'); };

  /* ---------- home ---------- */
  function toHome() {
    $('who-name').textContent = user.username; $('who-bal').textContent = 'R$ ' + (+user.balance || 0).toLocaleString('en-US');
    $('ver').textContent = 'v' + info.version + ' - ' + host(); view('home'); loadPlaces();
  }
  function loadPlaces() {
    $('btn-refresh').disabled = true;
    D.places().then(function (r) {
      $('btn-refresh').disabled = false;
      places = r.ok ? r.places : [];
      if (!r.ok) notice('Could not load the games list: ' + r.error, true);
      render();
    });
  }
  function notice(msg, bad) { var n = $('notice'); n.textContent = msg || ''; n.hidden = !msg; n.className = 'notice' + (bad ? ' bad' : ''); }
  function render() {
    var q = $('search').value.trim().toLowerCase(), g = $('grid'); g.textContent = '';
    var all = [BASEPLATE].concat(places).filter(function (p) { return !q || p.name.toLowerCase().indexOf(q) >= 0; });
    $('empty').hidden = all.length > 0;
    all.forEach(function (p) {
      var c = document.createElement('div'); c.className = 'game'; c.title = p.name;
      var pic = document.createElement('div'); pic.className = 'pic';
      if (p.image) { var im = document.createElement('img'); im.alt = ''; im.loading = 'lazy'; im.src = p.image; im.onerror = function () { im.remove(); ph(pic, p); }; pic.appendChild(im); } else ph(pic, p);
      var m = document.createElement('div'); m.className = 'meta';
      var t = document.createElement('b'); t.textContent = p.name;
      var s = document.createElement('div'); s.className = 'sub'; var a = document.createElement('span'); a.className = 'on'; a.textContent = (p.playing || 0) + ' playing'; var by = document.createElement('span'); by.textContent = 'By ' + p.creator; s.appendChild(a); s.appendChild(by);
      var b = document.createElement('button'); b.className = 'btn primary play'; b.textContent = 'Play';
      m.appendChild(t); m.appendChild(s); m.appendChild(b); c.appendChild(pic); c.appendChild(m);
      c.onclick = function () { play(p); }; g.appendChild(c);
    });
  }
  function ph(pic, p) { var d = document.createElement('div'); d.className = 'ph'; d.textContent = (p.name || '?').charAt(0).toUpperCase(); pic.appendChild(d); }
  function play(p) { notice('Starting ' + p.name + '...'); D.play(p.id); }
  $('search').oninput = render; $('btn-refresh').onclick = loadPlaces;
  $('btn-logout').onclick = function () { D.logout().then(function () { user = null; toLogin(); }); };
  $('web-home').onclick = function (e) { e.preventDefault(); D.openWeb('/'); };
  D.onGameClosed(function (reason) {
    if (reason && reason !== 'closed') notice(reason, true); else notice('');
    if (user) loadPlaces();
  });

  /* ---------- settings ---------- */
  $('btn-settings').onclick = function () {
    var s = info.settings; $('set-q').value = s.quality; $('set-s').value = s.sens; $('sens-val').textContent = '(' + (+s.sens).toFixed(1) + 'x)';
    $('set-f').checked = !!s.fullscreen; $('set-fps').checked = !!s.fps; $('modal').hidden = false;
  };
  function saveSettings() {
    var p = { quality: $('set-q').value, sens: +$('set-s').value, fullscreen: $('set-f').checked, fps: $('set-fps').checked };
    $('sens-val').textContent = '(' + p.sens.toFixed(1) + 'x)';
    D.setSettings(p).then(function (r) { if (r && r.settings) info.settings = r.settings; });
  }
  ['set-q', 'set-s', 'set-f', 'set-fps'].forEach(function (id) { $(id).onchange = saveSettings; $(id).oninput = saveSettings; });
  $('set-close').onclick = function () { $('modal').hidden = true; };
  $('set-server').onclick = function () { $('modal').hidden = true; openServer(user ? 'home' : 'login'); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('modal').hidden) $('modal').hidden = true; });

  D.info().then(function (i) { info = i; boot(); });
})();
