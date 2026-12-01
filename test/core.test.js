'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const tls = require('tls');
const { classifyError, fail } = require('../src/network/errors');
const { SecretStore, ProfileStore } = require('../src/network/store');
const { Logger } = require('../src/network/log');
const { parseImport, parseShare } = require('../src/network/sharelink');
const { buildXrayConfig, sampleMaterial } = require('../src/network/xray-config');
const { Engine, delayFor } = require('../src/network/engine');
const { SettingsStore } = require('../src/network/store');
const { Egress } = require('../src/network/egress');
const { httpTunnel, socksTunnel, tlsProbe, connectTcp } = require('../src/network/probe');
const { gatePlayback } = require('../src/media/safety');
const { qrMatrix } = require('../src/media/qr');
const { parseDevicePrompt, YoutubeAuth } = require('../src/media/youtube-auth');
const { EventEmitter } = require('events');
const { Library } = require('../src/media/library');
const { Player } = require('../src/media/player');
const { formatFor } = require('../src/media/ytdlp');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dm-'));
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('refused and unreachable stay different problems', () => {
  const refused = classifyError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), { host: '172.20.10.1' });
  const unreachable = classifyError(Object.assign(new Error('x'), { code: 'EHOSTUNREACH' }), { host: '172.16.222.105' });
  assert.notEqual(refused.code, unreachable.code);
  assert.notEqual(refused.status, unreachable.status);
  assert.notEqual(refused.actionKey, unreachable.actionKey);
  assert.equal(refused.actionKey, 'action_refused');
  assert.equal(unreachable.actionKey, 'action_unreachable');
});

test('loopback refusal is the local service, not a remote proxy', () => {
  const local = classifyError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), { host: '127.0.0.1' });
  assert.equal(local.code, 'LOCAL_SERVICE_DOWN');
  assert.equal(local.actionKey, 'action_local_service');
});

test('secrets stay out of the profile file and the log', () => {
  const dir = tmp();
  const secrets = new SecretStore(path.join(dir, 'secrets'));
  const profiles = new ProfileStore(path.join(dir, 'profiles.json'), secrets);
  const uuid = '11111111-1111-4111-8111-111111111111';
  const added = profiles.add({
    name: 'Example',
    kind: 'xray',
    protocol: 'vless',
    host: 'example.com',
    port: 443,
    protected: true,
    role: 'primary',
  }, { uuid, password: 'super-secret-password' });
  const onDisk = fs.readFileSync(path.join(dir, 'profiles.json'), 'utf8');
  assert.equal(onDisk.includes(uuid), false);
  assert.equal(onDisk.includes('super-secret-password'), false);
  const log = new Logger(path.join(dir, 'logs'), { secrets: () => secrets.values(), maxBytes: 5000, files: 2 });
  log.write('info', 'debug', { note: 'uuid ' + uuid + ' password super-secret-password' });
  const text = log.readTail();
  assert.equal(text.includes(uuid), false);
  assert.equal(text.includes('super-secret-password'), false);
  assert.equal(profiles.get(added.id).host, 'example.com');
  const mode = fs.statSync(path.join(dir, 'secrets', added.id + '.json')).mode & 0o777;
  assert.equal(mode, 0o600);
});

test('a corrupt profile is quarantined and not applied', () => {
  const dir = tmp();
  const file = path.join(dir, 'profiles.json');
  fs.writeFileSync(file, '{');
  const store = new ProfileStore(file, new SecretStore(path.join(dir, 'secrets')));
  assert.equal(store.list().length, 0);
  assert.equal(store.loadError.code, 'CORRUPT_PROFILE');
  assert.equal(fs.existsSync(file), false);
  assert.ok(fs.readdirSync(dir).some((name) => name.startsWith('profiles.json.quarantine')));
});

test('share links keep material in the secret and reject a bad port', () => {
  const sample = sampleMaterial();
  const link = 'vless://' + sample.uuid + '@example.com:443?type=tcp&security=reality&pbk=' + sample.publicKey + '&sid=ab&sni=www.microsoft.com#Home';
  const parsed = parseShare(link);
  assert.equal(parsed.profile.kind, 'xray');
  assert.equal(parsed.profile.protected, true);
  assert.equal(parsed.secret.uuid, sample.uuid);
  assert.equal(JSON.stringify(parsed.profile).includes(sample.uuid), false);
  const config = buildXrayConfig(parsed.profile, parsed.secret);
  assert.equal(config.inbounds[0].listen, '127.0.0.1');
  assert.equal(config.inbounds[0].port, 18765);
  assert.equal(config.outbounds[0].streamSettings.security, 'reality');
  assert.equal(config.log.access, 'none');
  assert.throws(() => parseShare('vless://' + sample.uuid + '@example.com:99999?security=tls'), /LINK_PORT/);
  const hy2 = parseShare('hysteria2://secret-auth@hy.example:443?sni=hy.example#hy');
  const hyConfig = buildXrayConfig(hy2.profile, hy2.secret);
  assert.equal(hyConfig.outbounds[0].protocol, 'hysteria');
  assert.equal(hyConfig.outbounds[0].streamSettings.network, 'hysteria');
  const many = parseImport(link + '\nnot a link\n' + link);
  assert.equal(many.entries.length, 2);
  assert.equal(many.rejected, 1);
});

test('wireguard text and http proxy links parse without echoing the key', () => {
  const text = [
    '[Interface]',
    'PrivateKey = ' + sampleMaterial().privateKey,
    'Address = 10.0.0.2/32',
    'MTU = 1280',
    '[Peer]',
    'PublicKey = ' + sampleMaterial().peerPublicKey,
    'Endpoint = vpn.example:51820',
    'AllowedIPs = 0.0.0.0/0',
    'PersistentKeepalive = 25',
  ].join('\n');
  const parsed = parseImport(text);
  assert.equal(parsed.entries[0].profile.kind, 'wireguard');
  assert.equal(parsed.entries[0].profile.protected, true);
  assert.equal(JSON.stringify(parsed.entries[0].profile).includes(sampleMaterial().privateKey), false);
  const proxy = parseShare('socks5://user:s3cret@10.1.1.1:1080');
  assert.equal(proxy.profile.kind, 'socks5');
  assert.equal(proxy.secret.password, 's3cret');
  assert.equal(proxy.profile.username, 'user');
  assert.throws(() => parseShare('https://provider.example/sub/path'), /SUBSCRIPTION_URL/);
});

test('automatic mode does not fall through to direct', async () => {
  const dir = tmp();
  const secrets = new SecretStore(path.join(dir, 'secrets'));
  const profiles = new ProfileStore(path.join(dir, 'profiles.json'), secrets);
  const settings = new SettingsStore(path.join(dir, 'settings.json'));
  const vpn = profiles.add({ name: 'vpn', kind: 'xray', protocol: 'vless', role: 'primary', protected: true, enabled: true, host: 'vpn.example', port: 443 }, { uuid: '11111111-1111-4111-8111-111111111111' });
  const direct = profiles.add({ name: 'Direct', kind: 'direct', protocol: 'direct', role: 'fallback', protected: false, enabled: true, host: 'direct', port: 443 }, null);
  const calls = [];
  const engine = new Engine({
    profiles,
    secrets,
    settings,
    log: new Logger(path.join(dir, 'logs'), { secrets: () => [] }),
    supervisor: { host: '127.0.0.1', port: 9, running() { return false; }, async start() {}, async stop() {} },
    egress: null,
    probe: async (profile) => {
      calls.push(profile.id);
      return classifyError(fail('ECONNREFUSED'), { host: profile.host });
    },
  });
  const snap = await engine.select('test');
  assert.deepEqual(calls, [vpn.id]);
  assert.equal(snap.profileId, null);
  assert.notEqual(snap.status, 'connected');
  settings.update({ allowDirectFallback: true });
  calls.length = 0;
  await engine.noteNetworkChange();
  assert.deepEqual(calls, [vpn.id, direct.id]);
  await engine.stop();
});

test('backoff pauses instead of spinning', async () => {
  const dir = tmp();
  const secrets = new SecretStore(path.join(dir, 'secrets'));
  const profiles = new ProfileStore(path.join(dir, 'profiles.json'), secrets);
  const settings = new SettingsStore(path.join(dir, 'settings.json'));
  profiles.add({ name: 'vpn', kind: 'socks5', protocol: 'socks5', role: 'primary', protected: true, enabled: true, host: '10.0.0.8', port: 1080 }, {});
  const clock = { t: 0, timers: [], n: 0 };
  const engine = new Engine({
    profiles,
    secrets,
    settings,
    log: new Logger(path.join(dir, 'logs'), { secrets: () => [] }),
    egress: null,
    now: () => clock.t,
    setTimer: (fn, ms) => {
      const id = ++clock.n;
      clock.timers.push({ id, at: clock.t + ms, fn });
      return id;
    },
    clearTimer: (id) => { clock.timers = clock.timers.filter((item) => item.id !== id); },
    probe: async () => classifyError(fail('ETIMEDOUT'), { host: '10.0.0.8' }),
  });
  await engine.select('start');
  for (let i = 1; i < 8; i += 1) {
    assert.equal(clock.timers.length, 1);
    const wait = clock.timers[0].at - clock.t;
    assert.equal(wait, delayFor(i));
    clock.t = clock.timers[0].at;
    const fn = clock.timers.shift().fn;
    await fn();
  }
  assert.equal(engine.phase, 'paused');
  assert.equal(clock.timers.length, 0);
  await engine.noteNetworkChange();
  assert.notEqual(engine.phase, 'paused');
});

test('concurrent select is one flight', async () => {
  const dir = tmp();
  const secrets = new SecretStore(path.join(dir, 'secrets'));
  const profiles = new ProfileStore(path.join(dir, 'profiles.json'), secrets);
  const settings = new SettingsStore(path.join(dir, 'settings.json'));
  profiles.add({ name: 'Direct', kind: 'direct', role: 'primary', enabled: true, protected: false, host: 'direct', port: 443 }, null);
  let flights = 0;
  const engine = new Engine({
    profiles,
    secrets,
    settings,
    log: new Logger(path.join(dir, 'logs'), { secrets: () => [] }),
    egress: null,
    probe: async () => {
      flights += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return { ok: true, latencyMs: 4, status: 'connected', code: 'OK' };
    },
  });
  const first = engine.select('a');
  const second = engine.select('b');
  assert.equal(first, second);
  await first;
  assert.equal(flights, 1);
  assert.equal(engine.phase, 'connected');
});

test('video stays off unless the car is known to be parked', () => {
  assert.equal(gatePlayback('parked').video, true);
  assert.equal(gatePlayback('driving').video, false);
  assert.equal(gatePlayback('driving').audio, true);
  assert.equal(gatePlayback('unknown').video, false);
  assert.equal(gatePlayback('unknown').audio, false);
  assert.equal(gatePlayback(undefined).code, 'VEHICLE_UNKNOWN');
  const moving = gatePlayback('driving', { allowVideoWhileDriving: true });
  assert.equal(moving.video, true);
  assert.equal(moving.experimental, true);
  const unknown = gatePlayback('unknown', { allowVideoWhileDriving: true });
  assert.equal(unknown.video, true);
  assert.equal(unknown.experimental, true);
  assert.equal(gatePlayback('driving', { allowVideoWhileDriving: false }).video, false);
});

test('youtube device prompt stays local and draws a code', async () => {
  const parsed = parseDevicePrompt('visit https://www.google.com/device and enter code ABCD-EFGH');
  assert.equal(parsed.userCode, 'ABCD-EFGH');
  assert.match(parsed.verificationUrl, /user_code=ABCD-EFGH/);
  const grid = qrMatrix(parsed.verificationUrl);
  assert.equal(grid[0][0], 1);
  assert.equal(grid[grid.length - 1][0], 1);
  assert.equal(grid[0][grid.length - 1], 1);
  const dir = tmp();
  const auth = new YoutubeAuth({
    dir,
    spawn(args) {
      assert.equal(args.includes('oauth'), true);
      assert.equal(args[args.indexOf('--password') + 1], '');
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setTimeout(() => child.stderr.emit('data', 'code ABCD-EFGH at https://www.google.com/device\n'), 0);
      return child;
    },
  });
  auth.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const view = auth.view();
  assert.equal(view.userCode, 'ABCD-EFGH');
  assert.equal(view.qr.startsWith('<svg'), true);
  assert.equal(JSON.stringify(view).includes('BEGIN PRIVATE'), false);
  auth.cancel();
});

test('player blocks unknown, keeps audio while driving, and resumes', async () => {
  const dir = tmp();
  const library = new Library(dir);
  const id = library.ensureSample();
  let state = 'unknown';
  const player = new Player({
    library,
    engine: { childProxy: () => null, snapshot: () => ({ latencyMs: 10 }) },
    vehicle: () => state,
    resolve: async () => { throw new Error('not used'); },
  });
  const blocked = await player.open({ id, title: 'tone', source: 'local', video: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'VEHICLE_UNKNOWN');
  state = 'driving';
  const released = player.view();
  assert.equal(released.audio, true);
  assert.equal(released.video, false);
  assert.equal(released.phase, 'playing');
  const driving = await player.open({ id, title: 'tone', source: 'local', video: false });
  assert.equal(driving.ok, true);
  assert.equal(driving.player.video, false);
  assert.equal(driving.player.audio, true);
  state = 'parked';
  const parked = await player.open({ id, title: 'clip', source: 'local', video: true });
  assert.equal(parked.player.video, true);
  player.seek(12);
  player.onNetworkLost();
  assert.equal(player.view().phase, 'recovering');
  player.onNetworkRestored();
  assert.equal(player.view().phase, 'playing');
  assert.equal(player.view().position, 12);
});

test('local paths cannot escape the library', () => {
  const library = new Library(tmp());
  assert.throws(() => library.resolveLocal('local:../secrets.json'), /PATH_DENIED/);
  const id = library.ensureSample();
  const file = library.resolveLocal(id);
  assert.equal(fs.readFileSync(file).slice(0, 4).toString(), 'RIFF');
});

test('quality follows latency and logs stay bounded', () => {
  assert.match(formatFor('auto', 80), /720/);
  assert.match(formatFor('auto', 900), /480/);
  const dir = tmp();
  const log = new Logger(dir, { secrets: () => [], maxBytes: 300, files: 2 });
  for (let i = 0; i < 40; i += 1) log.write('info', 'tick', { i, padding: 'x'.repeat(40) });
  const names = fs.readdirSync(dir);
  assert.ok(names.length <= 3);
  const total = names.reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0);
  assert.ok(total < 300 * 4);
});

function finish(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    if (server.closeAllConnections) server.closeAllConnections();
    server.close(() => resolve());
  });
}

test('egress is loopback and pipes only CONNECT', async () => {
  const egress = new Egress({ port: 0 });
  const extras = [];
  let seen = null;
  egress.setRouter(async (host, port) => {
    seen = host + ':' + port;
    const upstream = net.createServer((socket) => socket.end('pong'));
    extras.push(upstream);
    const upPort = await listen(upstream);
    const connected = await connectTcp('127.0.0.1', upPort, 1000);
    return connected.socket;
  });
  await egress.listen();
  assert.equal(egress.address().host, '127.0.0.1');
  const port = egress.address().port;
  const socket = net.connect(port, '127.0.0.1');
  const body = await new Promise((resolve, reject) => {
    let data = '';
    socket.on('data', (chunk) => { data += chunk.toString(); if (data.includes('pong')) resolve(data); });
    socket.on('error', reject);
    socket.write('CONNECT media.example:443 HTTP/1.1\r\nHost: media.example:443\r\n\r\n');
  });
  assert.match(body, /200/);
  assert.equal(seen, 'media.example:443');
  socket.destroy();
  await egress.close();
  await Promise.all(extras.map(finish));
});

test('http proxy auth and socks refusal are distinct', async () => {
  const proxy = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.indexOf('\r\n\r\n') < 0) return;
      const head = buf.toString('latin1');
      if (!head.includes('Proxy-Authorization: Basic ' + Buffer.from('user:right').toString('base64'))) {
        socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
        return;
      }
      socket.end('HTTP/1.1 200 Connection Established\r\n\r\n');
    });
  });
  const port = await listen(proxy);
  await assert.rejects(httpTunnel({ host: '127.0.0.1', port, username: 'user', password: 'wrong' }, 'example.com', 443, 1000), (err) => err.code === 'EAUTH');
  const closed = net.createServer();
  const closedPort = await listen(closed);
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(connectTcp('127.0.0.1', closedPort, 1000), (err) => err.code === 'ECONNREFUSED');
  const socks = net.createServer((socket) => {
    socket.once('data', () => {
      socket.write(Buffer.from([0x05, 0x00]));
      socket.once('data', () => {
        const reply = Buffer.alloc(10);
        reply[0] = 5;
        reply[1] = 4;
        reply[3] = 1;
        socket.end(reply);
      });
    });
  });
  const socksPort = await listen(socks);
  await assert.rejects(socksTunnel({ host: '127.0.0.1', port: socksPort }, 'media.example', 443, 1000), (err) => err.code === 'EHOSTUNREACH');
  await finish(proxy);
  await finish(socks);
});

test('strict TLS rejects a self-signed peer', async () => {
  const key = fs.readFileSync(path.join(__dirname, 'fixtures', 'key.pem'), 'utf8');
  const cert = fs.readFileSync(path.join(__dirname, 'fixtures', 'cert.pem'), 'utf8');
  const server = tls.createServer({ key, cert }, (socket) => socket.end());
  const port = await listen(server);
  await assert.rejects(tlsProbe('127.0.0.1', port, 1000, { rejectUnauthorized: true, servername: 'localhost' }), (err) => /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(err.code || err.message));
  const ok = await tlsProbe('127.0.0.1', port, 1000, { rejectUnauthorized: false, servername: 'localhost' });
  assert.equal(ok.ok, true);
  await finish(server);
});
