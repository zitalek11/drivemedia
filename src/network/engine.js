'use strict';

const { probeProfile } = require('./probe');
const { socksTunnel, httpTunnel, connectTcp } = require('./probe');
const { buildXrayConfig } = require('./xray-config');
const { classifyError, fail } = require('./errors');
const { MAX_ATTEMPTS } = require('../constants');
const { Egress } = require('./egress');

const NEEDS_PROCESS = new Set(['xray', 'wireguard']);

function delayFor(attempt) {
  return Math.min(30000, 1000 * (2 ** Math.max(0, attempt - 1)));
}

class Engine {
  constructor(options) {
    this.profiles = options.profiles;
    this.secrets = options.secrets;
    this.settings = options.settings;
    this.log = options.log;
    this.probe = options.probe || probeProfile;
    this.supervisor = options.supervisor || null;
    this.egress = options.egress || null;
    this.now = options.now || (() => Date.now());
    this.setTimer = options.setTimer || ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = options.clearTimer || ((id) => clearTimeout(id));
    this.attempts = new Map();
    this.timer = null;
    this.current = null;
    this.phase = 'idle';
    this.status = 'no_internet';
    this.lastError = null;
    this._run = null;
    this._generation = 0;
  }

  snapshot() {
    const profile = this.current ? this.profiles.get(this.current) : null;
    return {
      phase: this.phase,
      status: this.status,
      profileId: this.current,
      profileName: profile ? profile.name : null,
      protected: profile ? profile.protected === true : false,
      latencyMs: profile ? profile.lastLatencyMs : null,
      lastOkAt: profile ? profile.lastOkAt : null,
      lastError: this.lastError,
      mode: this.settings.data.mode,
      allowDirectFallback: this.settings.data.allowDirectFallback === true,
      socksListening: !!(this.supervisor && this.supervisor.running && this.supervisor.running()),
      egress: this.egress && this.egress.server ? this.egress.proxyUrl() : null,
      bytesSent: this.egress ? this.egress.bytesSent : 0,
      bytesReceived: this.egress ? this.egress.bytesReceived : 0,
    };
  }

  childProxy() {
    if (!this.egress || !this.egress.server || this.phase !== 'connected') return null;
    return this.egress.proxyUrl();
  }

  select(reason) {
    if (this._run) return this._run;
    const generation = ++this._generation;
    this._run = this._select(reason, generation).finally(() => { this._run = null; });
    return this._run;
  }

  noteNetworkChange() {
    this.attempts.clear();
    this.log.write('info', 'network-change', {});
    return this.select('network-change');
  }

  setMode(mode, extra) {
    const patch = { mode };
    if (extra && extra.allowDirectFallback !== undefined) patch.allowDirectFallback = extra.allowDirectFallback === true;
    if (extra && extra.manualProfileId) patch.manualProfileId = extra.manualProfileId;
    if (mode === 'manual' && extra && extra.profileId) patch.manualProfileId = extra.profileId;
    this.settings.update(patch);
    return this.select('mode');
  }

  async _select(reason, generation) {
    this._clearTimer();
    const order = this._order();
    if (!order.length) {
      await this._down();
      this.phase = 'paused';
      this.status = 'no_internet';
      this.lastError = classifyError(fail('ENETUNREACH'), { stage: 'route' });
      this.log.write('info', 'select-empty', { reason });
      return this.snapshot();
    }
    this.phase = 'checking';
    this.status = 'checking';
    let last = null;
    for (const profile of order) {
      if (generation !== this._generation) return this.snapshot();
      const slot = this.attempts.get(profile.id) || { n: 0, paused: false, nextAt: 0 };
      if (slot.paused || slot.nextAt > this.now()) continue;
      const result = await this._try(profile);
      if (generation !== this._generation) return this.snapshot();
      if (result.ok) {
        this.attempts.set(profile.id, { n: 0, paused: false, nextAt: 0 });
        this.current = profile.id;
        this.phase = 'connected';
        this.status = 'connected';
        this.lastError = null;
        await this._routeWith(profile);
        this.log.write('info', 'connected', { profileId: profile.id, kind: profile.kind, latencyMs: result.latencyMs });
        return this.snapshot();
      }
      last = result;
      this._bump(profile.id, result);
      this.log.write('warn', 'probe-failed', { profileId: profile.id, code: result.code, status: result.status, stage: result.stage });
    }
    await this._down();
    this.current = null;
    this.lastError = last;
    const paused = [...this.attempts.values()].some((slot) => slot.paused);
    this.phase = paused ? 'paused' : 'reconnecting';
    this.status = (last && last.status) || 'no_internet';
    if (!paused) this._schedule();
    return this.snapshot();
  }

  _order() {
    const all = this.profiles.list().filter((item) => item.enabled);
    const settings = this.settings.data;
    if (settings.mode === 'manual') {
      return all.filter((item) => item.id === settings.manualProfileId);
    }
    const protectedOn = all.some((item) => item.protected);
    const allowDirect = settings.allowDirectFallback === true;
    const usable = all.filter((item) => {
      if (item.kind === 'direct' && protectedOn && !allowDirect) return false;
      return item.role === 'primary' || item.role === 'fallback' || (item.kind === 'direct' && !protectedOn);
    });
    const rank = { primary: 0, fallback: 1, none: 2 };
    return usable.slice().sort((a, b) => {
      const role = (rank[a.role] ?? 2) - (rank[b.role] ?? 2);
      if (role) return role;
      return (a.lastLatencyMs ?? 1e9) - (b.lastLatencyMs ?? 1e9);
    });
  }

  async _try(profile) {
    const secret = profile.secretRef ? this.secrets.get(profile.secretRef) : this.secrets.get(profile.id);
    try {
      if (NEEDS_PROCESS.has(profile.kind) || profile.protocol === 'hysteria2' || profile.protocol === 'vless') {
        if (!this.supervisor) return classifyError(fail('XRAY_MISSING'), { stage: 'local_service' });
        await this.supervisor.start(profile, secret || {});
        const result = await this.probe(profile, secret, {
          localSocks: { host: this.supervisor.host, port: this.supervisor.port },
        });
        this.profiles.note(profile.id, result.ok ? { ok: true, latencyMs: result.latencyMs } : { lastError: result, latencyMs: result.latencyMs });
        if (!result.ok) await this.supervisor.stop();
        return result;
      }
      if (this.supervisor && this.supervisor.running && this.supervisor.running()) await this.supervisor.stop();
      const result = await this.probe(profile, secret, {});
      this.profiles.note(profile.id, result.ok ? { ok: true, latencyMs: result.latencyMs } : { lastError: result, latencyMs: result.latencyMs });
      return result;
    } catch (err) {
      const result = classifyError(err, { host: '127.0.0.1', stage: 'local_service' });
      this.profiles.note(profile.id, { lastError: result });
      if (this.supervisor) await this.supervisor.stop();
      return result;
    }
  }

  _bump(id, result) {
    const slot = this.attempts.get(id) || { n: 0, paused: false, nextAt: 0 };
    slot.n += 1;
    slot.last = { code: result.code, status: result.status };
    if (slot.n >= MAX_ATTEMPTS) {
      slot.paused = true;
      slot.nextAt = Infinity;
    } else {
      slot.nextAt = this.now() + delayFor(slot.n);
    }
    this.attempts.set(id, slot);
  }

  _schedule() {
    let next = Infinity;
    for (const slot of this.attempts.values()) {
      if (!slot.paused && slot.nextAt < next) next = slot.nextAt;
    }
    if (!Number.isFinite(next)) return;
    const wait = Math.max(0, next - this.now());
    this.timer = this.setTimer(() => this.select('retry'), wait);
  }

  _clearTimer() {
    if (this.timer != null) this.clearTimer(this.timer);
    this.timer = null;
  }

  async _routeWith(profile) {
    if (!this.egress) return;
    const secret = profile.secretRef ? this.secrets.get(profile.secretRef) : this.secrets.get(profile.id);
    this.egress.setRouter((host, port) => this._dial(profile, secret, host, port));
    if (!this.egress.server) await this.egress.listen();
  }

  _dial(profile, secret, host, port) {
    if (profile.kind === 'direct') return connectTcp(host, port, profile.timeoutMs || 8000).then((r) => r.socket);
    if (profile.kind === 'http') {
      return httpTunnel({
        host: profile.host,
        port: profile.port,
        username: profile.username,
        password: secret && secret.password,
      }, host, port, profile.timeoutMs || 8000);
    }
    if (profile.kind === 'socks5') {
      return socksTunnel({
        host: profile.host,
        port: profile.port,
        username: profile.username,
        password: secret && secret.password,
      }, host, port, profile.timeoutMs || 8000);
    }
    return socksTunnel({ host: this.supervisor.host, port: this.supervisor.port }, host, port, profile.timeoutMs || 8000);
  }

  async _down() {
    if (this.supervisor && this.supervisor.running && this.supervisor.running()) await this.supervisor.stop();
    if (this.egress) await this.egress.close();
  }

  async stop() {
    this._generation += 1;
    this._clearTimer();
    await this._down();
    this.phase = 'idle';
    this.current = null;
  }

  addBytes(sent, received) {
    if (!this.current) return;
    this.profiles.note(this.current, { bytesSent: sent, bytesReceived: received });
  }
}

module.exports = { Engine, delayFor, NEEDS_PROCESS, buildXrayConfig };
