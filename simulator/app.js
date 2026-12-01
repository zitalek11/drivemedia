'use strict';

const pages = ['home', 'search', 'subs', 'later', 'lists', 'history', 'library', 'network', 'settings', 'diagnostics'];
const state = { lang: 'ru', strings: {}, boot: null, page: 'home', results: null, searchError: null };

const rail = document.getElementById('rail');
const main = document.getElementById('main');
const statusEl = document.getElementById('status');
const banner = document.getElementById('banner');
const playerEl = document.getElementById('player');
const langButton = document.getElementById('lang');

function t(key) { return (state.strings && state.strings[key]) || key; }

async function rpc(op, extra) {
  const response = await fetch('/api/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, ...extra }),
  });
  return response.json();
}

async function loadStrings(lang) {
  const response = await fetch('/i18n/' + lang + '.json');
  state.strings = await response.json();
  state.lang = lang;
  langButton.textContent = lang === 'ru' ? 'EN' : 'RU';
}

function statusClass(status) {
  if (status === 'connected') return 'ok';
  if (status === 'checking' || status === 'reconnecting') return 'warn';
  return 'bad';
}

function renderStatus() {
  const engine = state.boot.engine;
  const key = engine.phase === 'paused' ? 'status_paused' : 'status_' + (engine.status || 'no_internet');
  statusEl.className = 'status ' + statusClass(engine.status);
  statusEl.textContent = t(key);
  banner.textContent = t('simulator_banner');
  document.getElementById('vehicle-label').textContent = t('vehicle');
  for (const name of ['parked', 'driving', 'unknown']) {
    const button = document.getElementById('veh-' + name);
    button.textContent = t(name);
    button.setAttribute('aria-pressed', state.boot.vehicle.state === name ? 'true' : 'false');
  }
}

function renderRail() {
  const labels = {
    home: 'nav_home', search: 'nav_search', subs: 'nav_subs', later: 'nav_later',
    lists: 'nav_lists', history: 'nav_history', library: 'nav_library',
    network: 'nav_network', settings: 'nav_settings', diagnostics: 'nav_diagnostics',
  };
  rail.innerHTML = '';
  for (const page of pages) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t(labels[page]);
    if (page === state.page) button.setAttribute('aria-current', 'page');
    button.addEventListener('click', () => { state.page = page; render(); });
    rail.appendChild(button);
  }
}

function card(title, meta, onOpen) {
  const el = document.createElement('article');
  el.className = 'card';
  const h = document.createElement('h3');
  h.textContent = title;
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = meta || '';
  el.append(h, p);
  if (onOpen) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'primary';
    button.textContent = t('open');
    button.addEventListener('click', onOpen);
    el.append(button);
  }
  return el;
}

function renderHome() {
  const lib = state.boot.library;
  const wrap = document.createElement('div');
  const blocks = [
    [t('continue'), lib.continue ? [lib.continue] : []],
    [t('recent'), lib.history],
    [t('favorites'), lib.favorites],
    [t('local'), lib.local],
  ];
  for (const [title, items] of blocks) {
    const heading = document.createElement('div');
    heading.className = 'section-title';
    heading.textContent = title;
    const grid = document.createElement('div');
    grid.className = 'grid';
    if (!items.length) grid.append(card(t('empty'), ''));
    for (const item of items) {
      grid.append(card(item.title, item.channel || item.source, () => openItem(item)));
    }
    wrap.append(heading, grid);
  }
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = t('sample_note');
  wrap.append(note);
  return wrap;
}

function watchAuth() {
  if (state.authTimer) clearTimeout(state.authTimer);
  const yt = state.youtube;
  if (!yt || yt.phase !== 'waiting' || state.page !== 'subs') return;
  state.authTimer = setTimeout(async () => {
    const result = await rpc('youtube-auth-status');
    state.youtube = result.youtube;
    if (state.page === 'subs') render();
  }, 2000);
}

function renderSubs() {
  const wrap = document.createElement('div');
  wrap.className = 'stack';
  const lead = document.createElement('p');
  lead.className = 'notice';
  lead.textContent = t('subs_lead');
  wrap.append(lead);
  const yt = state.youtube || (state.boot && state.boot.youtube) || { phase: 'idle' };
  if (yt.phase === 'authorized') {
    const ok = document.createElement('p');
    ok.className = 'notice';
    ok.textContent = t('youtube_ok');
    wrap.append(ok);
  }
  if (yt.phase === 'waiting' && yt.userCode) {
    const card = document.createElement('div');
    card.className = 'qr-card';
    if (typeof yt.qr === 'string' && yt.qr.startsWith('<svg')) {
      const frame = document.createElement('div');
      frame.className = 'qr-frame';
      frame.innerHTML = yt.qr;
      card.append(frame);
    }
    const label = document.createElement('p');
    label.className = 'muted';
    label.textContent = t('youtube_code');
    const code = document.createElement('p');
    code.className = 'user-code';
    code.textContent = yt.userCode;
    const url = document.createElement('p');
    url.className = 'muted';
    url.textContent = yt.verificationUrl || '';
    card.append(label, code, url);
    wrap.append(card);
  }
  if (yt.errorCode) {
    const err = document.createElement('p');
    err.className = 'notice';
    const key = String(yt.errorCode).toLowerCase();
    err.textContent = t(key) === key ? yt.errorCode : t(key);
    wrap.append(err);
  }
  const row = document.createElement('div');
  row.className = 'actions';
  row.append(
    action(t('youtube_start'), async () => {
      const result = await rpc('youtube-auth-start');
      state.youtube = result.youtube;
      render();
    }),
    action(t('youtube_refresh'), async () => {
      const result = await rpc('youtube-auth-status');
      state.youtube = result.youtube;
      render();
    }),
  );
  wrap.append(row);
  const empty = document.createElement('p');
  empty.className = 'muted';
  empty.textContent = t('subs_empty');
  wrap.append(empty);
  return wrap;
}

function renderSearch() {
  const wrap = document.createElement('div');
  const form = document.createElement('form');
  form.className = 'form';
  const input = document.createElement('input');
  input.placeholder = t('search_placeholder');
  input.setAttribute('aria-label', t('search_placeholder'));
  const button = document.createElement('button');
  button.className = 'primary';
  button.textContent = t('search_go');
  form.append(input, button);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await rpc('search', { query: input.value });
    state.results = result.items || [];
    state.searchError = result.ok ? (result.empty ? 'empty_results' : null) : result.code;
    state.boot = await rpc('bootstrap');
    render();
  });
  wrap.append(form);
  if (state.searchError) {
    const p = document.createElement('p');
    p.textContent = state.searchError === 'NO_ROUTE' ? t('no_route') : (state.searchError === 'empty_results' ? t('empty_results') : state.searchError);
    wrap.append(p);
  }
  const grid = document.createElement('div');
  grid.className = 'grid';
  for (const item of state.results || []) grid.append(card(item.title, item.channel, () => openItem(item)));
  wrap.append(grid);
  return wrap;
}

function renderSimple(message, items) {
  const wrap = document.createElement('div');
  if (message) {
    const p = document.createElement('div');
    p.className = 'notice';
    p.textContent = message;
    wrap.append(p);
  }
  const grid = document.createElement('div');
  grid.className = 'grid';
  if (!items.length) grid.append(card(t('empty'), ''));
  for (const item of items) grid.append(card(item.title || item.name, item.channel || '', item.id ? () => openItem(item) : null));
  wrap.append(grid);
  return wrap;
}

function renderNetwork() {
  const wrap = document.createElement('div');
  const form = document.createElement('form');
  form.className = 'form';
  const link = document.createElement('textarea');
  link.placeholder = t('field_link');
  const sub = document.createElement('input');
  sub.placeholder = 'https://';
  const consent = document.createElement('label');
  consent.className = 'toggle';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = state.boot.settings.allowDirectFallback === true;
  consent.append(box, document.createTextNode(' ' + t('network_direct_consent')));
  const importButton = document.createElement('button');
  importButton.className = 'primary';
  importButton.type = 'submit';
  importButton.textContent = t('network_import');
  const fetchButton = document.createElement('button');
  fetchButton.type = 'button';
  fetchButton.textContent = t('sub_fetch');
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = t('import_hint') + ' ' + t('qr_unavailable') + ' ' + t('iphone_vpn');
  form.append(link, importButton, sub, fetchButton, consent, hint);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const result = await rpc('import-text', { text: link.value });
    state.notice = result.ok ? null : result.code;
    state.boot = await rpc('bootstrap');
    render();
  });
  fetchButton.addEventListener('click', async () => {
    const result = await rpc('import-subscription', { url: sub.value });
    state.notice = result.ok ? null : result.code;
    state.boot = await rpc('bootstrap');
    render();
  });
  box.addEventListener('change', async () => {
    await rpc('connect', { mode: 'automatic', allowDirectFallback: box.checked });
    state.boot = await rpc('bootstrap');
    render();
  });
  wrap.append(form);
  if (state.notice) {
    const p = document.createElement('p');
    p.textContent = t(state.notice.toLowerCase()) || state.notice;
    wrap.append(p);
  }
  for (const profile of state.boot.profiles) {
    const row = document.createElement('div');
    row.className = 'row';
    const text = document.createElement('div');
    const err = profile.lastError;
    text.innerHTML = '<strong></strong><div class="muted"></div>';
    text.querySelector('strong').textContent = profile.name + ' · ' + profile.kind;
    const bits = [
      profile.host + ':' + profile.port,
      t('role') + ': ' + profile.role,
      t('latency') + ': ' + (profile.lastLatencyMs == null ? '—' : profile.lastLatencyMs + ' ' + t('ms')),
      t('last_ok') + ': ' + (profile.lastOkAt || t('never')),
      t('bytes') + ': ' + ((profile.bytesSent || 0) + (profile.bytesReceived || 0)),
    ];
    if (err) bits.push((t('status_' + err.status) || err.code) + ' — ' + t(err.actionKey || ''));
    text.querySelector('.muted').textContent = bits.join(' · ');
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      action(t('network_test'), async () => {
        const result = await rpc('check-profile', { id: profile.id });
        state.notice = result.code || (result.live ? 'probe_ok' : 'status_no_internet');
        state.boot = await rpc('bootstrap');
        render();
      }),
      action(t('network_apply'), async () => { await rpc('connect', { mode: 'manual', profileId: profile.id }); state.boot = await rpc('bootstrap'); render(); }),
      action(t('network_primary'), async () => { await rpc('update-profile', { id: profile.id, patch: { role: 'primary' } }); state.boot = await rpc('bootstrap'); render(); }),
      action(t('network_fallback'), async () => { await rpc('update-profile', { id: profile.id, patch: { role: 'fallback' } }); state.boot = await rpc('bootstrap'); render(); }),
      action(t('network_delete'), async () => { await rpc('delete-profile', { id: profile.id }); state.boot = await rpc('bootstrap'); render(); }),
    );
    row.append(text, actions);
    wrap.append(row);
  }
  const auto = action(t('network_auto'), async () => { await rpc('connect', { mode: 'automatic' }); state.boot = await rpc('bootstrap'); render(); });
  wrap.append(auto);
  return wrap;
}

function action(label, fn) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', fn);
  return button;
}

function renderSettings() {
  const wrap = document.createElement('div');
  wrap.className = 'form';
  const lang = document.createElement('select');
  for (const [value, label] of [['ru', 'Русский'], ['en', 'English']]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    if (value === state.lang) option.selected = true;
    lang.append(option);
  }
  lang.addEventListener('change', async () => {
    await rpc('set-lang', { lang: lang.value });
    await loadStrings(lang.value);
    state.boot = await rpc('bootstrap');
    render();
  });
  const quality = document.createElement('select');
  for (const value of ['auto', '720', '480', '360']) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value === 'auto' ? t('quality_auto') : value;
    if (value === state.boot.settings.quality) option.selected = true;
    quality.append(option);
  }
  quality.addEventListener('change', async () => {
    await rpc('set-quality', { quality: quality.value });
    state.boot = await rpc('bootstrap');
  });
  const motion = document.createElement('label');
  motion.className = 'toggle';
  const motionBox = document.createElement('input');
  motionBox.type = 'checkbox';
  motionBox.checked = state.boot.settings.allowVideoWhileDriving === true;
  const motionText = document.createElement('span');
  motionText.textContent = t('motion_video');
  motion.append(motionBox, motionText);
  const motionWarn = document.createElement('p');
  motionWarn.className = 'warn';
  motionWarn.textContent = t('motion_video_warn');
  motionBox.addEventListener('change', async () => {
    await rpc('set-motion-video', { enabled: motionBox.checked });
    state.boot = await rpc('bootstrap');
    render();
  });
  const cache = document.createElement('p');
  cache.textContent = t('cache') + ': ' + state.boot.library.cache.bytes + ' / ' + state.boot.library.cache.limit;
  const clear = action(t('clear_cache'), async () => { await rpc('clear-cache'); state.boot = await rpc('bootstrap'); render(); });
  wrap.append(lang, quality, motion, motionWarn, cache, clear);
  return wrap;
}

async function renderDiagnostics() {
  const wrap = document.createElement('div');
  const data = await rpc('diagnostics');
  for (const check of data.checks) {
    const row = document.createElement('div');
    row.className = 'check ' + (check.ok ? 'ok' : 'bad');
    const name = document.createElement('strong');
    name.textContent = check.id;
    const detail = document.createElement('div');
    const parts = [check.ok ? 'OK' : (check.code || 'FAIL')];
    if (check.detail) parts.push(String(check.detail));
    if (check.actionKey) parts.push(t(check.actionKey));
    if (check.state) parts.push(check.state);
    detail.textContent = parts.join(' — ');
    row.append(name, detail);
    wrap.append(row);
  }
  const save = document.createElement('a');
  save.href = '/api/report';
  save.textContent = t('diagnostics_save');
  save.className = 'primary';
  save.style.display = 'inline-flex';
  save.style.alignItems = 'center';
  save.style.marginTop = '8px';
  const note = document.createElement('p');
  note.className = 'muted';
  note.textContent = t('report_note');
  wrap.append(save, note);
  return wrap;
}

async function openItem(item) {
  const result = await rpc('player-open', { item });
  state.boot = await rpc('bootstrap');
  state.playerMessage = result.ok ? null : result.code;
  render();
}

function renderPlayer() {
  const player = state.boot.player;
  if (!player || !player.active) {
    playerEl.hidden = true;
    playerEl.innerHTML = '';
    return;
  }
  playerEl.hidden = false;
  playerEl.innerHTML = '';
  const title = document.createElement('div');
  title.innerHTML = '<strong></strong><div class="muted"></div>';
  title.querySelector('strong').textContent = player.title;
  let note = player.phase;
  if (player.experimental) note = t('motion_video_active');
  else if (player.code === 'VEHICLE_UNKNOWN') note = t('unknown_block');
  else if (!player.video && state.boot.vehicle.state === 'driving') note = t('audio_mode');
  title.querySelector('.muted').textContent = note;
  playerEl.append(title);
  if (player.phase === 'blocked') return;
  if (player.source === 'local' && player.audio) {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = '/api/media?id=' + encodeURIComponent(player.id);
    audio.addEventListener('timeupdate', () => rpc('player-tick', { position: audio.currentTime }));
    playerEl.append(audio);
  }
  const pause = action(player.phase === 'paused' ? t('play') : t('pause'), async () => {
    await rpc(player.phase === 'paused' ? 'player-play' : 'player-pause');
    state.boot = await rpc('bootstrap');
    render();
  });
  playerEl.append(pause);
}

async function render() {
  renderStatus();
  renderRail();
  let view;
  const lib = state.boot.library;
  if (state.page === 'home') view = renderHome();
  else if (state.page === 'search') view = renderSearch();
  else if (state.page === 'subs') view = renderSubs();
  else if (state.page === 'later') view = renderSimple('', lib.watchLater);
  else if (state.page === 'lists') view = renderSimple('', lib.playlists.map((item) => ({ title: item.name, id: null })));
  else if (state.page === 'history') view = renderSimple('', lib.history);
  else if (state.page === 'library') view = renderSimple(t('sample_note'), lib.local);
  else if (state.page === 'network') view = renderNetwork();
  else if (state.page === 'settings') view = renderSettings();
  else view = await renderDiagnostics();
  main.innerHTML = '';
  main.append(view);
  renderPlayer();
  watchAuth();
}

langButton.addEventListener('click', async () => {
  const next = state.lang === 'ru' ? 'en' : 'ru';
  await rpc('set-lang', { lang: next });
  await loadStrings(next);
  render();
});

for (const name of ['parked', 'driving', 'unknown']) {
  document.getElementById('veh-' + name).addEventListener('click', async () => {
    await rpc('set-vehicle', { state: name });
    state.boot = await rpc('bootstrap');
    render();
  });
}

loadStrings('ru').then(() => rpc('bootstrap')).then((boot) => {
  state.boot = boot;
  return render();
}).catch((err) => {
  banner.textContent = String(err && err.message || err);
});
