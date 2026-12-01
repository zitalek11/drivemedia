'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fail } = require('./errors');

function newId(prefix) {
  return prefix + crypto.randomBytes(8).toString('hex');
}

function writeJson(file, value, mode) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: mode || 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, mode || 0o600);
}

class SecretStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch (e) { /* windows */ }
  }

  put(id, secret) {
    const ref = id || newId('s_');
    writeJson(path.join(this.dir, ref + '.json'), secret || {});
    return ref;
  }

  get(ref) {
    if (!ref || !/^[ps]_[a-f0-9]+$/.test(ref)) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, ref + '.json'), 'utf8'));
    } catch (e) {
      return null;
    }
  }

  delete(ref) {
    if (!ref || !/^[ps]_[a-f0-9]+$/.test(ref)) return;
    fs.rmSync(path.join(this.dir, ref + '.json'), { force: true });
  }

  values() {
    const out = [];
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (e) { return out; }
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
        for (const value of Object.values(parsed)) {
          if (typeof value === 'string' && value.length >= 6) out.push(value);
        }
      } catch (e) { /* skip unreadable */ }
    }
    return out;
  }
}

const PUBLIC_FIELDS = [
  'id', 'name', 'kind', 'protocol', 'role', 'enabled', 'protected',
  'host', 'port', 'network', 'security', 'sni', 'fingerprint', 'flow',
  'serviceName', 'path', 'hostHeader', 'xhttpMode', 'timeoutMs', 'remoteDns',
  'address', 'mtu', 'allowedIps', 'keepalive', 'username', 'secretRef',
  'lastOkAt', 'lastLatencyMs', 'lastError', 'bytesSent', 'bytesReceived',
  'createdAt', 'updatedAt', 'allowInsecure',
];

function publicProfile(profile) {
  const out = {};
  for (const key of PUBLIC_FIELDS) {
    if (profile[key] !== undefined) out[key] = profile[key];
  }
  return out;
}

class ProfileStore {
  constructor(file, secrets) {
    this.file = file;
    this.secrets = secrets;
    this.profiles = [];
    this.loadError = null;
    this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) {
      this.profiles = [];
      return;
    }
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) {
      this.loadError = { code: 'CORRUPT_PROFILE', message: 'unreadable' };
      return;
    }
    try {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.profiles)) throw fail('CORRUPT_PROFILE');
      this.profiles = parsed.profiles.map(publicProfile);
      this.loadError = null;
    } catch (e) {
      const quarantine = this.file + '.quarantine-' + Date.now();
      try { fs.renameSync(this.file, quarantine); } catch (err) { /* keep going */ }
      this.profiles = [];
      this.loadError = { code: 'CORRUPT_PROFILE', quarantine: path.basename(quarantine) };
    }
  }

  save() {
    writeJson(this.file, { version: 1, profiles: this.profiles.map(publicProfile) });
  }

  list() {
    return this.profiles.map(publicProfile);
  }

  get(id) {
    return this.profiles.find((item) => item.id === id) || null;
  }

  add(profile, secret) {
    const id = profile.id || newId('p_');
    const now = new Date().toISOString();
    const secretRef = secret ? this.secrets.put(id, secret) : null;
    const row = publicProfile({
      ...profile,
      id,
      secretRef,
      enabled: profile.enabled !== false,
      role: profile.role || 'none',
      protected: profile.protected === true,
      timeoutMs: profile.timeoutMs || 8000,
      remoteDns: profile.remoteDns !== false,
      bytesSent: 0,
      bytesReceived: 0,
      lastOkAt: null,
      lastLatencyMs: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
    this.profiles.push(row);
    this.save();
    return publicProfile(row);
  }

  update(id, patch) {
    const row = this.get(id);
    if (!row) return null;
    const nextSecret = patch.secret;
    delete patch.secret;
    delete patch.secretRef;
    delete patch.id;
    Object.assign(row, publicProfile({ ...row, ...patch, updatedAt: new Date().toISOString() }));
    if (nextSecret) row.secretRef = this.secrets.put(id, { ...(this.secrets.get(id) || {}), ...nextSecret });
    this.save();
    return publicProfile(row);
  }

  remove(id) {
    const row = this.get(id);
    if (!row) return false;
    if (row.secretRef) this.secrets.delete(row.secretRef);
    this.secrets.delete(id);
    this.profiles = this.profiles.filter((item) => item.id !== id);
    this.save();
    return true;
  }

  note(id, fields) {
    const row = this.get(id);
    if (!row) return;
    if (fields.lastError) {
      row.lastError = {
        code: fields.lastError.code,
        status: fields.lastError.status,
        stage: fields.lastError.stage,
        actionKey: fields.lastError.actionKey,
        at: new Date().toISOString(),
      };
    }
    if (fields.ok) {
      row.lastOkAt = new Date().toISOString();
      row.lastLatencyMs = fields.latencyMs;
      row.lastError = null;
    } else if (fields.latencyMs != null) row.lastLatencyMs = fields.latencyMs;
    if (fields.bytesSent) row.bytesSent += fields.bytesSent;
    if (fields.bytesReceived) row.bytesReceived += fields.bytesReceived;
    row.updatedAt = new Date().toISOString();
    this.save();
  }
}

class SettingsStore {
  constructor(file) {
    this.file = file;
    this.data = {
      lang: 'ru',
      mode: 'automatic',
      allowDirectFallback: false,
      manualProfileId: null,
      quality: 'auto',
      allowVideoWhileDriving: false,
      cacheLimitBytes: 512 * 1024 * 1024,
    };
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...this.data, ...parsed };
    } catch (e) {
      if (fs.existsSync(this.file)) {
        try { fs.renameSync(this.file, this.file + '.quarantine-' + Date.now()); } catch (err) { /* ignore */ }
      }
    }
  }

  save() {
    writeJson(this.file, this.data);
  }

  update(patch) {
    const allowed = ['lang', 'mode', 'allowDirectFallback', 'manualProfileId', 'quality', 'allowVideoWhileDriving', 'cacheLimitBytes'];
    for (const key of allowed) {
      if (patch[key] !== undefined) this.data[key] = patch[key];
    }
    this.save();
    return { ...this.data };
  }
}

module.exports = { SecretStore, ProfileStore, SettingsStore, publicProfile, newId };
