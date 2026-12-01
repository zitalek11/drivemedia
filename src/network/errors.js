'use strict';

// Socket errors stay distinct. ECONNREFUSED and EHOSTUNREACH are different
// faults and must not collapse into one "proxy failed" message.

const TABLE = {
  ECONNREFUSED: {
    status: 'refused',
    stage: 'tcp',
    actionKey: 'action_refused',
  },
  EHOSTUNREACH: {
    status: 'unreachable',
    stage: 'route',
    actionKey: 'action_unreachable',
  },
  ENETUNREACH: {
    status: 'no_internet',
    stage: 'route',
    actionKey: 'action_no_internet',
  },
  ENETDOWN: {
    status: 'no_internet',
    stage: 'route',
    actionKey: 'action_no_internet',
  },
  ETIMEDOUT: {
    status: 'timeout',
    stage: 'tcp',
    actionKey: 'action_timeout',
  },
  EAI_AGAIN: {
    status: 'dns',
    stage: 'dns',
    actionKey: 'action_dns',
  },
  ENOTFOUND: {
    status: 'dns',
    stage: 'dns',
    actionKey: 'action_dns',
  },
  EAUTH: {
    status: 'auth',
    stage: 'auth',
    actionKey: 'action_auth',
  },
  EPROTO: {
    status: 'proxy_down',
    stage: 'proxy',
    actionKey: 'action_not_proxy',
  },
  LOCAL_SERVICE_DOWN: {
    status: 'proxy_down',
    stage: 'local_service',
    actionKey: 'action_local_service',
  },
  TLS_CONTENT: {
    status: 'tls',
    stage: 'tls',
    actionKey: 'action_tls_content',
  },
  TLS: {
    status: 'tls',
    stage: 'tls',
    actionKey: 'action_tls',
  },
  PORT_IN_USE: {
    status: 'proxy_down',
    stage: 'local_service',
    actionKey: 'action_port_in_use',
  },
  XRAY_MISSING: {
    status: 'proxy_down',
    stage: 'local_service',
    actionKey: 'action_xray_missing',
  },
  BAD_PORT: {
    status: 'proxy_down',
    stage: 'config',
    actionKey: 'action_bad_port',
  },
  CORRUPT_PROFILE: {
    status: 'proxy_down',
    stage: 'config',
    actionKey: 'action_corrupt_profile',
  },
};

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_INVALID_PROTOCOL_VERSION',
  'EPROTO',
]);

function isLoopback(host) {
  const h = String(host || '').toLowerCase();
  return h === '127.0.0.1' || h === '::1' || h === 'localhost';
}

function classifyError(err, context) {
  const ctx = context || {};
  const raw = err && (err.code || err.errno) ? String(err.code || '') : '';
  let code = raw || 'EIO';
  if (code === 'ECONNREFUSED' && isLoopback(ctx.host)) code = 'LOCAL_SERVICE_DOWN';
  if (!TABLE[code] && (TLS_CODES.has(code) || /CERT|TLS|HANDSHAKE/i.test(String(err && err.message)))) {
    code = 'TLS';
  }
  const row = TABLE[code] || {
    status: 'server_down',
    stage: ctx.stage || 'tcp',
    actionKey: 'action_server',
  };
  return {
    ok: false,
    code,
    status: row.status,
    stage: ctx.stage || row.stage,
    actionKey: row.actionKey,
    latencyMs: ctx.latencyMs || null,
  };
}

function fail(code, extra) {
  const err = new Error(code);
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

module.exports = { classifyError, fail, isLoopback, TABLE };
