'use strict';

const SECRET_KEYS = new Set([
  'uuid', 'password', 'pass', 'publickey', 'shortid', 'privatekey',
  'peerpublickey', 'presharedkey',   'auth', 'obfspassword', 'secret',
  'token', 'sid', 'pbk', 'link', 'subscription',
  'upstream', 'url', 'proxy',
]);

function mask(value) {
  const text = String(value);
  if (text.length <= 8) return '[redacted]';
  return text.slice(0, 2) + '…' + text.slice(-2);
}

function redactValue(value, secrets) {
  if (typeof value === 'string') {
    let out = value;
    for (const secret of secrets) {
      if (secret && secret.length >= 6 && out.includes(secret)) {
        out = out.split(secret).join('[redacted]');
      }
    }
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEYS.has(key.toLowerCase())) out[key] = '[redacted]';
      else out[key] = redactValue(item, secrets);
    }
    return out;
  }
  return value;
}

function collectSecrets(obj, into) {
  if (!obj || typeof obj !== 'object') return;
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string' && SECRET_KEYS.has(key.toLowerCase()) && value.length >= 6) {
      into.push(value);
    } else if (value && typeof value === 'object') collectSecrets(value, into);
  }
}

module.exports = { redactValue, collectSecrets, mask, SECRET_KEYS };
