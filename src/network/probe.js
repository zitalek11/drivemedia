'use strict';

const net = require('net');
const tls = require('tls');
const dns = require('dns').promises;
const { classifyError, fail } = require('./errors');
const { CONTENT_HOST, REACH_HOST, PROBE_TIMEOUT_MS } = require('../constants');

function withTimeout(socket, timeout, onFail) {
  const timer = setTimeout(() => {
    const err = fail('ETIMEDOUT');
    socket.destroy(err);
    onFail(err);
  }, timeout);
  if (timer.unref) timer.unref();
  return () => clearTimeout(timer);
}

function connectTcp(host, port, timeout) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clear();
      if (err) {
        socket.destroy();
        err.latencyMs = Date.now() - started;
        reject(err);
      } else resolve(value);
    };
    const clear = withTimeout(socket, timeout, (err) => finish(err));
    socket.once('error', (err) => finish(err));
    socket.once('connect', () => finish(null, { socket, latencyMs: Date.now() - started }));
  });
}

function tlsOver(socket, host, timeout, options) {
  const opts = options || {};
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const secure = tls.connect({
      socket,
      servername: opts.servername || host,
      rejectUnauthorized: opts.rejectUnauthorized !== false,
      ALPNProtocols: opts.alpn,
    });
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clear();
      if (err) {
        secure.destroy();
        socket.destroy();
        reject(err);
      } else resolve(value);
    };
    const clear = withTimeout(secure, timeout, (err) => finish(err));
    secure.once('error', (err) => finish(err));
    secure.once('secureConnect', () => finish(null, { socket: secure, latencyMs: Date.now() - started }));
  });
}

function readUntil(socket, predicate, cap) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > cap) {
        cleanup();
        reject(fail('EPROTO'));
        return;
      }
      const result = predicate(buf);
      if (result.bad) {
        cleanup();
        reject(result.bad);
        return;
      }
      if (result.hit) {
        cleanup();
        const rest = buf.slice(result.len);
        if (rest.length) socket.unshift(rest);
        resolve(buf.slice(0, result.len));
      }
    };
    const onErr = (err) => { cleanup(); reject(err); };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onErr);
    };
    socket.on('data', onData);
    socket.on('error', onErr);
  });
}

function deadline(work, timeout, socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (socket) socket.destroy();
      reject(fail('ETIMEDOUT'));
    }, timeout);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (err) => { clearTimeout(timer); reject(err); });
  });
}

async function httpTunnel(proxy, targetHost, targetPort, timeout) {
  const { socket } = await connectTcp(proxy.host, proxy.port, timeout);
  const target = targetHost + ':' + targetPort;
  const user = proxy.username || '';
  const pass = proxy.password || '';
  const auth = (user || pass)
    ? 'Proxy-Authorization: Basic ' + Buffer.from(user + ':' + pass).toString('base64') + '\r\n'
    : '';
  socket.write('CONNECT ' + target + ' HTTP/1.1\r\nHost: ' + target + '\r\n' + auth + '\r\n');
  try {
  await deadline(readUntil(socket, (buf) => {
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) return { hit: false };
    const line = buf.slice(0, end).toString('latin1').split('\r\n')[0] || '';
    const match = /^HTTP\/\d\.\d\s+(\d{3})/.exec(line);
    if (!match) return { bad: fail('EPROTO') };
    if (match[1] === '407') return { bad: fail('EAUTH') };
    if (match[1] !== '200') return { bad: fail('ECONNREFUSED') };
    return { hit: true, len: end + 4 };
  }, 8192), timeout, socket);
  } catch (err) {
    socket.destroy();
    throw err;
  }
  return socket;
}

function socksGreeting(auth) {
  return Buffer.from(auth ? [0x05, 0x01, 0x02] : [0x05, 0x01, 0x00]);
}

async function socksTunnel(proxy, targetHost, targetPort, timeout) {
  const { socket } = await connectTcp(proxy.host, proxy.port, timeout);
  const useAuth = !!(proxy.username || proxy.password);
  socket.write(socksGreeting(useAuth));
  let hello;
  try {
    hello = await deadline(readUntil(socket, (buf) => (buf.length >= 2 ? { hit: true, len: 2 } : { hit: false }), 32), timeout, socket);
  } catch (err) {
    socket.destroy();
    throw err;
  }
  if (hello[0] !== 0x05) throw fail('EPROTO');
  if (hello[1] === 0x02) {
    if (!useAuth) throw fail('EAUTH');
    const user = Buffer.from(proxy.username || '');
    const pass = Buffer.from(proxy.password || '');
    if (user.length > 255 || pass.length > 255) throw fail('EAUTH');
    socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]));
    const auth = await deadline(readUntil(socket, (buf) => (buf.length >= 2 ? { hit: true, len: 2 } : { hit: false }), 32), timeout, socket);
    if (auth[1] !== 0x00) throw fail('EAUTH');
  } else if (hello[1] !== 0x00) {
    throw fail('EAUTH');
  }
  let dst;
  if (net.isIPv4(targetHost)) {
    dst = Buffer.concat([Buffer.from([0x01]), Buffer.from(targetHost.split('.').map((n) => Number(n)))]);
  } else {
    const name = Buffer.from(targetHost);
    if (name.length > 255) throw fail('EPROTO');
    dst = Buffer.concat([Buffer.from([0x03, name.length]), name]);
  }
  const portBuf = Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]);
  socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), dst, portBuf]));
  try {
  await deadline(readUntil(socket, (buf) => {
    if (buf.length < 4) return { hit: false };
    if (buf[0] !== 0x05) return { bad: fail('EPROTO') };
    if (buf[1] === 0x05) return { bad: fail('ECONNREFUSED') };
    if (buf[1] === 0x04) return { bad: fail('EHOSTUNREACH') };
    if (buf[1] === 0x03) return { bad: fail('ENETUNREACH') };
    if (buf[1] !== 0x00) return { bad: fail('ECONNREFUSED') };
    const need = buf[3] === 0x01 ? 10 : buf[3] === 0x04 ? 22 : buf[3] === 0x03 ? (buf.length < 5 ? Infinity : 7 + buf[4]) : -1;
    if (need < 0) return { bad: fail('EPROTO') };
    return buf.length >= need ? { hit: true, len: need } : { hit: false };
  }, 600), timeout, socket);
  } catch (err) {
    socket.destroy();
    throw err;
  }
  return socket;
}

async function tlsProbe(host, port, timeout, options) {
  const opts = options || {};
  const tcp = opts.socket ? { socket: opts.socket, latencyMs: 0 } : await connectTcp(host, port, timeout);
  try {
    const secure = await tlsOver(tcp.socket, host, timeout, opts);
    const latency = (tcp.latencyMs || 0) + secure.latencyMs;
    secure.socket.destroy();
    return { ok: true, latencyMs: latency, stage: 'tls' };
  } catch (err) {
    tcp.socket.destroy();
    throw err;
  }
}

async function lookupHost(host, timeout) {
  const timer = new Promise((_, reject) => {
    const t = setTimeout(() => reject(fail('ETIMEDOUT')), timeout);
    if (t.unref) t.unref();
  });
  return Promise.race([dns.lookup(host), timer]);
}

async function probeDirect(profile, options) {
  const timeout = profile.timeoutMs || PROBE_TIMEOUT_MS;
  const content = options.contentHost || CONTENT_HOST;
  const reach = options.reachHost || REACH_HOST;
  const started = Date.now();
  try {
    await lookupHost(content, timeout);
  } catch (err) {
    return classifyError(err, { host: content, stage: 'dns', latencyMs: Date.now() - started });
  }
  let reachOk = false;
  try {
    const reachTls = await tlsProbe(reach, 443, timeout, { rejectUnauthorized: true });
    reachOk = !!reachTls.ok;
  } catch (err) {
    const classified = classifyError(err, { host: reach, stage: 'tls' });
    if (!reachOk && classified.code !== 'TLS') {
      return classified;
    }
  }
  try {
    const result = await tlsProbe(content, 443, timeout, { rejectUnauthorized: true });
    return { ok: true, code: 'OK', status: 'connected', stage: 'tls', latencyMs: result.latencyMs, actionKey: null };
  } catch (err) {
    if (reachOk) return classifyError(fail('TLS_CONTENT'), { host: content, stage: 'tls', latencyMs: Date.now() - started });
    return classifyError(err, { host: content, stage: 'tls', latencyMs: Date.now() - started });
  }
}

async function probeViaProxy(profile, secret, options) {
  const timeout = profile.timeoutMs || PROBE_TIMEOUT_MS;
  const target = options.contentHost || CONTENT_HOST;
  const proxy = {
    host: profile.host,
    port: profile.port,
    username: profile.username || '',
    password: (secret && secret.password) || '',
  };
  const started = Date.now();
  try {
    const socket = profile.kind === 'http'
      ? await httpTunnel(proxy, target, 443, timeout)
      : await socksTunnel(proxy, target, 443, timeout);
    const result = await tlsProbe(target, 443, timeout, { socket, rejectUnauthorized: true, servername: target });
    return { ok: true, code: 'OK', status: 'connected', stage: 'tls', latencyMs: (Date.now() - started) || result.latencyMs, actionKey: null };
  } catch (err) {
    return classifyError(err, { host: profile.host, stage: 'proxy', latencyMs: Date.now() - started });
  }
}

async function probeProfile(profile, secret, options) {
  const opts = options || {};
  if (!profile || !(profile.port > 0 && profile.port < 65536)) {
    return classifyError(fail('BAD_PORT'), { stage: 'config' });
  }
  if (profile.kind === 'direct') return probeDirect(profile, opts);
  if (profile.kind === 'http' || profile.kind === 'socks5') return probeViaProxy(profile, secret, opts);
  if (opts.localSocks) {
    return probeViaProxy({
      kind: 'socks5',
      host: opts.localSocks.host,
      port: opts.localSocks.port,
      timeoutMs: profile.timeoutMs,
    }, {}, opts);
  }
  return classifyError(fail('XRAY_MISSING'), { stage: 'local_service' });
}

module.exports = {
  connectTcp,
  tlsProbe,
  httpTunnel,
  socksTunnel,
  probeProfile,
  probeDirect,
  lookupHost,
};
