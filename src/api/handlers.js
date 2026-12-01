'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { parseImport } = require('../network/sharelink');
const { buildChecks, report, defaultVersions } = require('../diagnostics/report');
const { MIN_FREE_DISK, MIN_FREE_RAM, VERSION } = require('../constants');

function importEntries(ctx, parsed) {
  const added = [];
  for (const entry of parsed.entries) {
    if (entry.profile.tlsInsecureRequested) entry.profile.allowInsecure = false;
    const role = ctx.profiles.list().some((item) => item.role === 'primary' && item.protected) ? 'fallback' : 'primary';
    if (entry.profile.kind === 'direct') entry.profile.role = 'none';
    else if (!entry.profile.role || entry.profile.role === 'none') entry.profile.role = role;
    added.push(ctx.profiles.add(entry.profile, entry.secret));
  }
  return { ok: true, added: added.map((item) => ({ id: item.id, name: item.name, kind: item.kind })), rejected: parsed.rejected || 0 };
}

function insideRoot(root, file) {
  const base = path.resolve(root);
  const target = path.resolve(file);
  return target === base || target.startsWith(base + path.sep);
}

async function handle(ctx, body) {
  const op = body.op;
  if (op === 'bootstrap') return bootstrap(ctx);
  if (op === 'set-lang') return { ok: true, settings: ctx.settings.update({ lang: body.lang === 'en' ? 'en' : 'ru' }) };
  if (op === 'set-quality') {
    const allowed = ['auto', '720', '480', '360'];
    if (!allowed.includes(String(body.quality))) return { ok: false, code: 'BAD_QUALITY' };
    return { ok: true, settings: ctx.settings.update({ quality: String(body.quality) }) };
  }
  if (op === 'set-motion-video') {
    const settings = ctx.settings.update({ allowVideoWhileDriving: body.enabled === true });
    return { ok: true, settings, player: ctx.player.view() };
  }
  if (op === 'youtube-auth-start') return { ok: true, youtube: ctx.youtube.start() };
  if (op === 'youtube-auth-status') return { ok: true, youtube: ctx.youtube.view() };
  if (op === 'youtube-auth-cancel') return { ok: true, youtube: ctx.youtube.cancel() };
  if (op === 'set-vehicle') {
    if (!ctx.simulator) return { ok: false, code: 'SIMULATOR_ONLY' };
    if (!['parked', 'driving', 'unknown'].includes(body.state)) return { ok: false, code: 'BAD_STATE' };
    ctx.vehicleBox.state = body.state;
    return { ok: true, vehicle: ctx.vehicleBox };
  }
  if (op === 'import-text') {
    try { return importEntries(ctx, parseImport(body.text || '')); }
    catch (err) { return { ok: false, code: err.code || 'LINK_UNSUPPORTED' }; }
  }
  if (op === 'import-file') return importFile(ctx, body.file);
  if (op === 'import-subscription') return importSubscription(ctx, body.url);
  if (op === 'delete-profile') {
    ctx.profiles.remove(body.id);
    return { ok: true, profiles: ctx.profiles.list() };
  }
  if (op === 'update-profile') {
    const row = ctx.profiles.update(body.id, body.patch || {});
    if (!row) return { ok: false, code: 'NOT_FOUND' };
    return { ok: true, profile: row };
  }
  if (op === 'check-profile') return checkOne(ctx, body.id);
  if (op === 'connect') {
    const snap = await ctx.engine.setMode(body.mode || 'automatic', body);
    return { ok: snap.status === 'connected', engine: snap };
  }
  if (op === 'network-change') return { ok: true, engine: await ctx.engine.noteNetworkChange() };
  if (op === 'search') return doSearch(ctx, body.query);
  if (op === 'library') return { ok: true, library: ctx.library.snapshot() };
  if (op === 'library-toggle') {
    const on = ctx.library.toggle(body.list, body.item);
    return { ok: true, on, library: ctx.library.snapshot() };
  }
  if (op === 'playlist-add') return { ok: true, playlist: ctx.library.addPlaylist(body.name) };
  if (op === 'playlist-item') return { ok: true, playlist: ctx.library.addToPlaylist(body.playlistId, body.item) };
  if (op === 'clear-cache') return { ok: true, cache: ctx.library.clearCache() };
  if (op === 'player-open') return ctx.player.open(body.item || {});
  if (op === 'player-pause') return { ok: true, player: ctx.player.pause() };
  if (op === 'player-play') return { ok: true, player: ctx.player.play() };
  if (op === 'player-seek') return { ok: true, player: ctx.player.seek(body.position) };
  if (op === 'player-tick') return { ok: true, player: ctx.player.tick(body.position) };
  if (op === 'player-quality') return { ok: true, player: ctx.player.quality(body.quality) };
  if (op === 'network-lost') return { ok: true, player: ctx.player.onNetworkLost(), engine: await ctx.engine.select('playback-loss') };
  if (op === 'diagnostics') return { ok: true, checks: checksFor(ctx) };
  if (op === 'report') return { ok: true, report: report(checksFor(ctx), { simulator: ctx.simulator, secrets: ctx.secrets.values() }) };
  return { ok: false, code: 'BAD_OP' };
}

function bootstrap(ctx) {
  return {
    ok: true,
    version: VERSION,
    simulator: ctx.simulator,
    carVerified: false,
    vehicle: ctx.vehicleBox,
    settings: ctx.settings.data,
    profiles: ctx.profiles.list(),
    loadError: ctx.profiles.loadError,
    engine: ctx.engine.snapshot(),
    library: ctx.library.snapshot(),
    player: ctx.player.view(),
    youtube: ctx.youtube ? ctx.youtube.view() : { phase: 'idle' },
  };
}

function checksFor(ctx) {
  const xray = ctx.supervisor && ctx.supervisor.binary && fs.existsSync(ctx.supervisor.binary)
    ? { present: true, version: 'binary-present' }
    : { present: false, version: null };
  const versions = defaultVersions();
  versions.xray = xray;
  return buildChecks({
    frontend: ctx.simulator,
    backend: true,
    engine: ctx.engine.snapshot(),
    versions,
    vehicle: ctx.vehicleBox,
    allowVideoWhileDriving: ctx.settings.data.allowVideoWhileDriving === true,
    simulator: ctx.simulator,
    root: ctx.root,
    minRam: MIN_FREE_RAM,
    minDisk: MIN_FREE_DISK,
    audio: false,
  });
}

async function checkOne(ctx, id) {
  const profile = ctx.profiles.get(id);
  if (!profile) return { ok: false, code: 'NOT_FOUND' };
  const secret = ctx.secrets.get(profile.secretRef || profile.id) || {};
  if (profile.kind === 'xray' || profile.kind === 'wireguard' || profile.protocol === 'vless' || profile.protocol === 'hysteria2') {
    const { buildXrayConfig } = require('../network/xray-config');
    try { buildXrayConfig(profile, secret, {}); } catch (err) { return { ok: false, code: 'CORRUPT_PROFILE' }; }
    if (ctx.engine.current === id && ctx.engine.phase === 'connected') {
      return { ok: true, live: true, profile: ctx.profiles.get(id) };
    }
    return {
      ok: true,
      live: false,
      code: 'CONFIG_READY',
      profile,
      note: 'The configuration can be built. The tunnel is not started until this profile is applied.',
    };
  }
  const { probeProfile } = require('../network/probe');
  const result = await probeProfile(profile, secret, {});
  ctx.profiles.note(id, result.ok ? { ok: true, latencyMs: result.latencyMs } : { lastError: result, latencyMs: result.latencyMs });
  return { ok: !!result.ok, live: !!result.ok, result, profile: ctx.profiles.get(id) };
}

function importFile(ctx, file) {
  if (!file) return { ok: false, code: 'PATH_DENIED' };
  const allowed = (ctx.usbRoots || []).some((root) => insideRoot(root, file));
  if (!allowed) return { ok: false, code: 'PATH_DENIED' };
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return { ok: false, code: 'NOT_FOUND' }; }
  if (text.length > 256 * 1024) return { ok: false, code: 'TOO_LARGE' };
  try { return importEntries(ctx, parseImport(text)); }
  catch (err) { return { ok: false, code: err.code || 'CORRUPT_PROFILE' }; }
}

function importSubscription(ctx, url) {
  let target;
  try { target = new URL(url); } catch (e) { return Promise.resolve({ ok: false, code: 'BAD_URL' }); }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return Promise.resolve({ ok: false, code: 'BAD_URL' });
  const lib = target.protocol === 'https:' ? https : http;
  return new Promise((resolve) => {
    const req = lib.get(target, { timeout: 10000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve({ ok: false, code: 'REDIRECT_UNSUPPORTED' });
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > 256 * 1024) {
          req.destroy();
          resolve({ ok: false, code: 'TOO_LARGE' });
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let decoded = text;
        if (!text.includes('://')) {
          try { decoded = Buffer.from(text.trim(), 'base64').toString('utf8'); } catch (e) { decoded = text; }
        }
        try { resolve(importEntries(ctx, parseImport(decoded))); }
        catch (err) { resolve({ ok: false, code: err.code || 'LINK_UNSUPPORTED' }); }
      });
    });
    req.on('error', () => resolve({ ok: false, code: 'SUBSCRIPTION_UNREACHABLE' }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, code: 'ETIMEDOUT' }); });
  });
}

async function doSearch(ctx, query) {
  const { search } = require('../media/ytdlp');
  ctx.library.rememberSearch(query);
  if (ctx.engine.phase !== 'connected') {
    return { ok: false, code: 'NO_ROUTE', searches: ctx.library.snapshot().searches };
  }
  try {
    const result = await search(query, { proxy: ctx.engine.childProxy(), env: process.env });
    return { ok: true, ...result, searches: ctx.library.snapshot().searches };
  } catch (err) {
    return { ok: false, code: err.code || 'YTDLP_FAILED', searches: ctx.library.snapshot().searches };
  }
}

module.exports = { handle, bootstrap, insideRoot };
