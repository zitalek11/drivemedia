'use strict';

const { SOCKS_HOST, SOCKS_PORT } = require('../constants');

function b64url(size, fill) {
  return Buffer.alloc(size, fill).toString('base64url');
}

function user(secret) {
  const row = { id: secret.uuid, encryption: 'none' };
  if (secret.flow) row.flow = secret.flow;
  return row;
}

function streamForVless(profile, secret) {
  const stream = { network: profile.network || 'tcp', security: profile.security || 'none' };
  if (profile.security === 'tls') {
    stream.tlsSettings = {
      serverName: profile.sni || profile.host,
      fingerprint: profile.fingerprint || 'chrome',
      allowInsecure: profile.allowInsecure === true,
    };
    if (profile.alpn) stream.tlsSettings.alpn = profile.alpn;
  }
  if (profile.security === 'reality') {
    stream.security = 'reality';
    stream.realitySettings = {
      serverName: profile.sni || profile.host,
      fingerprint: profile.fingerprint || 'chrome',
      publicKey: secret.publicKey,
      shortId: secret.shortId || '',
      spiderX: secret.spiderX || '/',
    };
  }
  if (profile.network === 'grpc') {
    stream.grpcSettings = { serviceName: profile.serviceName || '' };
  }
  if (profile.network === 'httpupgrade') {
    stream.httpupgradeSettings = { path: profile.path || '/', host: profile.hostHeader || profile.host };
  }
  if (profile.network === 'xhttp') {
    stream.xhttpSettings = {
      path: profile.path || '/',
      host: profile.hostHeader || profile.host,
      mode: profile.xhttpMode || 'auto',
    };
  }
  if (profile.network === 'ws') {
    stream.wsSettings = { path: profile.path || '/', host: profile.hostHeader || profile.host };
  }
  return stream;
}

function buildXrayConfig(profile, secret, options) {
  const socksPort = (options && options.socksPort) || SOCKS_PORT;
  const socksHost = (options && options.socksHost) || SOCKS_HOST;
  const outbound = outboundFor(profile, secret);
  return {
    log: { loglevel: 'warning', access: 'none' },
    inbounds: [{
      listen: socksHost,
      port: socksPort,
      protocol: 'socks',
      settings: { udp: true, auth: 'noauth' },
      sniffing: { enabled: false },
    }],
    outbounds: [outbound],
  };
}

function outboundFor(profile, secret) {
  if (profile.protocol === 'hysteria2') {
    const stream = {
      network: 'hysteria',
      security: 'tls',
      hysteriaSettings: { version: 2, auth: secret.auth },
      tlsSettings: {
        serverName: profile.sni || profile.host,
        alpn: ['h3'],
        allowInsecure: profile.allowInsecure === true,
      },
    };
    if (secret.obfs === 'salamander' && secret.obfsPassword) {
      stream.udpmasks = [{ type: 'salamander', settings: { password: secret.obfsPassword } }];
    }
    return {
      protocol: 'hysteria',
      tag: 'proxy',
      settings: { version: 2, address: profile.host, port: profile.port },
      streamSettings: stream,
    };
  }
  if (profile.kind === 'wireguard' || profile.protocol === 'wireguard') {
    const addresses = String(profile.address || '10.0.0.2/32').split(',').map((item) => item.trim()).filter(Boolean);
    const allowed = String(profile.allowedIps || '0.0.0.0/0').split(',').map((item) => item.trim()).filter(Boolean);
    const peer = {
      publicKey: secret.peerPublicKey,
      endpoint: profile.host + ':' + profile.port,
      allowedIPs: allowed,
      keepAlive: profile.keepalive || 25,
    };
    if (secret.presharedKey) peer.preSharedKey = secret.presharedKey;
    return {
      protocol: 'wireguard',
      tag: 'proxy',
      settings: {
        secretKey: secret.privateKey,
        address: addresses,
        peers: [peer],
        mtu: profile.mtu || 1280,
        workers: 1,
      },
    };
  }
  const flowUser = user({ uuid: secret.uuid, flow: profile.flow });
  return {
    protocol: 'vless',
    tag: 'proxy',
    settings: {
      vnext: [{
        address: profile.host,
        port: profile.port,
        users: [flowUser],
      }],
    },
    streamSettings: streamForVless(profile, secret),
  };
}

function sampleMaterial() {
  return {
    uuid: '11111111-1111-4111-8111-111111111111',
    publicKey: b64url(32, 7),
    shortId: '0123456789abcdef',
    privateKey: b64url(32, 3),
    peerPublicKey: b64url(32, 9),
    auth: 'sample-auth',
  };
}

module.exports = { buildXrayConfig, sampleMaterial, b64url };
