'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { start } = require('../src/server/index');
const { handle } = require('../src/api/handlers');

async function boot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-api-'));
  const started = await start({
    root,
    port: 0,
    egressPort: 0,
    socksPort: 18765,
    ctx: null,
  });
  // The default server builds its own context. Rebuild is unnecessary.
  return { ...started, root };
}

test('simulator starts unknown, blocks video, and plays the local tone when parked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-api-'));
  const { createContext } = require('../src/app/create');
  const ctx = createContext({
    root,
    simulator: true,
    egressPort: 0,
    probe: async (profile) => {
      if (profile.kind === 'direct') return { ok: true, latencyMs: 3, status: 'connected', code: 'OK' };
      return { ok: false, code: 'ECONNREFUSED', status: 'refused', stage: 'tcp', actionKey: 'action_refused' };
    },
  });
  const started = await start({ ctx, port: 0 });
  const base = 'http://127.0.0.1:' + started.port;
  const page = await getRaw(base + '/');
  assert.match(page.toString('utf8'), /DriveMedia/);
  const boot = await get(base + '/api/bootstrap');
  assert.equal(boot.simulator, true);
  assert.equal(boot.carVerified, false);
  assert.equal(boot.vehicle.state, 'unknown');
  const sample = boot.library.local.find((item) => item.id === 'local:sample-tone.wav');
  assert.ok(sample);
  const blocked = await rpc(base, { op: 'player-open', item: sample });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'VEHICLE_UNKNOWN');
  await rpc(base, { op: 'set-vehicle', state: 'driving' });
  const driving = await rpc(base, { op: 'player-open', item: { ...sample, video: false } });
  assert.equal(driving.player.video, false);
  assert.equal(driving.player.audio, true);
  await rpc(base, { op: 'set-vehicle', state: 'parked' });
  const parked = await rpc(base, { op: 'player-open', item: sample });
  assert.equal(parked.ok, true);
  assert.equal(parked.player.video, false);
  assert.equal(parked.player.audio, true);
  const media = await getRaw(base + '/api/media?id=' + encodeURIComponent(sample.id));
  assert.equal(media.slice(0, 4).toString(), 'RIFF');
  const outside = await handle(ctx, { op: 'import-file', file: '/etc/passwd' });
  assert.equal(outside.code, 'PATH_DENIED');
  await closeServer(started.server);
});

test('import keeps the uuid out of the profile list and the report', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-api-'));
  const { createContext } = require('../src/app/create');
  const ctx = createContext({ root, simulator: true, egress: null, probe: async () => ({ ok: false, code: 'ENETUNREACH', status: 'no_internet', stage: 'route', actionKey: 'action_no_internet' }) });
  const uuid = '22222222-2222-4222-8222-222222222222';
  const imported = await handle(ctx, { op: 'import-text', text: 'vless://' + uuid + '@vpn.example:443?type=grpc&security=tls&sni=vpn.example#Car' });
  assert.equal(imported.ok, true);
  const boot = await handle(ctx, { op: 'bootstrap' });
  const dumped = JSON.stringify(boot);
  assert.equal(dumped.includes(uuid), false);
  const reported = await handle(ctx, { op: 'report' });
  assert.equal(JSON.stringify(reported).includes(uuid), false);
  assert.equal(reported.report.carVerified, false);
  const check = await handle(ctx, { op: 'check-profile', id: imported.added[0].id });
  assert.equal(check.live, false);
  assert.equal(check.code, 'CONFIG_READY');
  const server = http.createServer((req, res) => {
    const body = Buffer.from('vless://' + uuid + '@vpn.example:443?type=tcp&security=tls&sni=vpn.example').toString('base64');
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sub = await handle(ctx, { op: 'import-subscription', url: 'http://127.0.0.1:' + server.address().port + '/sub' });
  assert.equal(sub.ok, true);
  assert.equal(JSON.stringify(sub).includes(uuid), false);
  assert.equal(fs.readFileSync(path.join(root, 'profiles.json'), 'utf8').includes(uuid), false);
  await closeServer(server);
});

test('search does not pretend to have results without a route', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-api-'));
  const { createContext } = require('../src/app/create');
  const ctx = createContext({ root, simulator: true, egress: null });
  const result = await handle(ctx, { op: 'search', query: 'bmw' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NO_ROUTE');
  assert.deepEqual(result.searches, ['bmw']);
});

function closeServer(server) {
  return new Promise((resolve) => {
    if (server.closeAllConnections) server.closeAllConnections();
    server.close(() => resolve());
  });
}

function get(url) {
  return getRaw(url).then((buf) => JSON.parse(buf.toString('utf8')));
}

function getRaw(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

function rpc(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(url + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, host: '127.0.0.1' } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
    });
    req.on('error', reject);
    req.end(data);
  });
}
