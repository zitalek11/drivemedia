'use strict';

const { fail } = require('./errors');

function decodeHash(url) {
  const raw = url.hash ? url.hash.slice(1) : '';
  try { return decodeURIComponent(raw); } catch (e) { return ''; }
}

function cleanName(value, fallback) {
  const text = String(value || fallback || 'profile').replace(/[\u0000-\u001f]/g, '').trim();
  return text.slice(0, 60) || 'profile';
}

function requirePort(url) {
  const port = Number(url.port);
  if (!url.hostname) throw fail('LINK_HOST');
  if (!(port > 0 && port < 65536)) throw fail('LINK_PORT');
  return port;
}

function parseVless(url) {
  const uuid = decodeURIComponent(url.username || '');
  if (!/^[0-9a-fA-F-]{36}$/.test(uuid)) throw fail('LINK_ID');
  const port = requirePort(url);
  const q = url.searchParams;
  const network = (q.get('type') || 'tcp').toLowerCase();
  const allowed = new Set(['tcp', 'grpc', 'httpupgrade', 'xhttp', 'ws']);
  if (!allowed.has(network)) throw fail('LINK_TRANSPORT');
  const security = (q.get('security') || 'none').toLowerCase();
  if (!new Set(['none', 'tls', 'reality']).has(security)) throw fail('LINK_SECURITY');
  const profile = {
    kind: 'xray',
    protocol: 'vless',
    name: cleanName(decodeHash(url), url.hostname),
    host: url.hostname,
    port,
    network,
    security,
    sni: q.get('sni') || q.get('peer') || url.hostname,
    fingerprint: q.get('fp') || 'chrome',
    flow: q.get('flow') || '',
    serviceName: q.get('serviceName') || q.get('serviceName'.toLowerCase()) || '',
    path: q.get('path') || '/',
    hostHeader: q.get('host') || '',
    xhttpMode: q.get('mode') || 'auto',
    protected: true,
    remoteDns: true,
    allowInsecure: false,
  };
  if (!q.get('serviceName') && q.get('serviceName') !== '') {
    const sn = q.get('serviceName');
    if (sn) profile.serviceName = sn;
  }
  const secret = {
    uuid,
    publicKey: q.get('pbk') || '',
    shortId: q.get('sid') || '',
    spiderX: q.get('spx') || '/',
  };
  if (security === 'reality' && !secret.publicKey) throw fail('LINK_KEY');
  return { profile, secret };
}

function parseHysteria(url) {
  const port = requirePort(url);
  let auth = '';
  try { auth = decodeURIComponent(url.username || ''); } catch (e) { throw fail('LINK_AUTH'); }
  if (url.password) {
    try { auth = auth + ':' + decodeURIComponent(url.password); } catch (e) { throw fail('LINK_AUTH'); }
  }
  if (!auth) throw fail('LINK_AUTH');
  const q = url.searchParams;
  return {
    profile: {
      kind: 'xray',
      protocol: 'hysteria2',
      name: cleanName(decodeHash(url), url.hostname),
      host: url.hostname,
      port,
      network: 'hysteria',
      security: 'tls',
      sni: q.get('sni') || url.hostname,
      protected: true,
      remoteDns: true,
      allowInsecure: false,
      tlsInsecureRequested: q.get('insecure') === '1',
    },
    secret: {
      auth,
      obfsPassword: q.get('obfs-password') || '',
      obfs: q.get('obfs') || '',
    },
  };
}

function parseProxy(url, kind) {
  if (url.pathname && url.pathname !== '/') throw fail('SUBSCRIPTION_URL');
  const port = url.port ? Number(url.port) : (kind === 'http' ? 80 : 1080);
  if (!url.hostname) throw fail('LINK_HOST');
  if (!(port > 0 && port < 65536)) throw fail('LINK_PORT');
  let username = '';
  let password = '';
  try {
    username = decodeURIComponent(url.username || '');
    password = decodeURIComponent(url.password || '');
  } catch (e) { throw fail('LINK_AUTH'); }
  return {
    profile: {
      kind,
      protocol: kind,
      name: cleanName(decodeHash(url), url.hostname + ':' + port),
      host: url.hostname,
      port,
      username,
      protected: false,
      remoteDns: kind === 'socks5',
    },
    secret: password ? { password } : {},
  };
}

function parseWireGuard(text) {
  const lines = String(text).split(/\r?\n/);
  const bag = {};
  let section = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const head = /^\[(.+)\]$/.exec(trimmed);
    if (head) { section = head[1].toLowerCase(); continue; }
    const eq = /^([A-Za-z0-9]+)\s*=\s*(.*)$/.exec(trimmed);
    if (!eq) continue;
    bag[section + '.' + eq[1].toLowerCase()] = eq[2].trim();
  }
  const endpoint = bag['peer.endpoint'] || '';
  const ep = /^(.+):(\d+)$/.exec(endpoint);
  if (!ep) throw fail('LINK_HOST');
  const port = Number(ep[2]);
  if (!(port > 0 && port < 65536)) throw fail('LINK_PORT');
  if (!bag['interface.privatekey'] || !bag['peer.publickey']) throw fail('LINK_KEY');
  return {
    profile: {
      kind: 'wireguard',
      protocol: 'wireguard',
      name: 'WireGuard ' + ep[1],
      host: ep[1].replace(/^\[|\]$/g, ''),
      port,
      address: bag['interface.address'] || '',
      mtu: Number(bag['interface.mtu'] || 1280),
      allowedIps: bag['peer.allowedips'] || '0.0.0.0/0',
      keepalive: Number(bag['peer.persistentkeepalive'] || 25),
      protected: true,
      remoteDns: true,
    },
    secret: {
      privateKey: bag['interface.privatekey'],
      peerPublicKey: bag['peer.publickey'],
      presharedKey: bag['peer.presharedkey'] || '',
    },
  };
}

function parseShare(text) {
  const raw = String(text || '').trim();
  if (!raw) throw fail('LINK_EMPTY');
  const explicitPort = /:(\d{1,8})(?:[/?#]|$)/.exec(raw);
  if (explicitPort && Number(explicitPort[1]) > 65535) throw fail('LINK_PORT');
  if (raw.includes('[Interface]') || raw.includes('[Peer]')) return parseWireGuard(raw);
  let url;
  try { url = new URL(raw); } catch (e) { throw fail('LINK_UNSUPPORTED'); }
  if (url.protocol === 'vless:') return parseVless(url);
  if (url.protocol === 'hysteria2:' || url.protocol === 'hy2:') return parseHysteria(url);
  if (url.protocol === 'socks5:' || url.protocol === 'socks5h:') return parseProxy(url, 'socks5');
  if (url.protocol === 'http:' || url.protocol === 'https:') return parseProxy(url, 'http');
  throw fail('LINK_UNSUPPORTED');
}

function parseProfileDocument(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw fail('CORRUPT_PROFILE'); }
  const list = Array.isArray(parsed) ? parsed : parsed.profiles;
  if (!Array.isArray(list)) throw fail('CORRUPT_PROFILE');
  return list.map((item) => {
    if (item.link || item.share) return parseShare(item.link || item.share);
    if (!item.host || !item.kind) throw fail('CORRUPT_PROFILE');
    const secret = item.secret || {};
    const profile = { ...item };
    delete profile.secret;
    delete profile.link;
    delete profile.share;
    return { profile, secret };
  });
}

function parseImport(text) {
  const raw = String(text || '').trim();
  if (!raw) throw fail('LINK_EMPTY');
  if (raw.includes('[Interface]') || raw.includes('[Peer]')) {
    return { entries: [parseWireGuard(raw)], rejected: 0 };
  }
  if (raw.startsWith('{') || raw.startsWith('[')) {
    return { entries: parseProfileDocument(raw), rejected: 0 };
  }
  if (/^(dmss|https?):\/\//i.test(raw) && !raw.includes('\n') && raw.split('://')[1].indexOf('@') === -1 && !raw.startsWith('vless')) {
    // A bare subscription URL is not fetched here. The caller decides.
  }
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (lines.length > 1) {
    const out = [];
    let rejected = 0;
    for (const line of lines) {
      try { out.push(parseShare(line)); } catch (e) { rejected += 1; }
    }
    if (!out.length) throw fail('LINK_UNSUPPORTED');
    return { entries: out, rejected };
  }
  return { entries: [parseShare(raw)], rejected: 0 };
}

module.exports = { parseShare, parseImport, parseProfileDocument, parseWireGuard };
