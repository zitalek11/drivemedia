'use strict';

const { gatePlayback } = require('./safety');

class Player {
  constructor(options) {
    this.library = options.library;
    this.engine = options.engine;
    this.vehicle = options.vehicle || (() => 'unknown');
    this.resolve = options.resolve;
    this.allowVideoWhileDriving = options.allowVideoWhileDriving || (() => false);
    this.session = null;
  }

  gate() {
    return gatePlayback(this.vehicle(), { allowVideoWhileDriving: this.allowVideoWhileDriving() === true });
  }

  view() {
    if (!this.session) return { active: false };
    this._applyGate();
    const gate = this.gate();
    return {
      active: true,
      id: this.session.id,
      title: this.session.title,
      channel: this.session.channel || '',
      source: this.session.source,
      position: this.session.position,
      duration: this.session.duration,
      phase: this.session.phase,
      video: gate.video && this.session.wantsVideo === true,
      experimental: gate.experimental === true,
      audio: gate.audio && this.session.phase !== 'blocked',
      quality: this.session.quality,
      code: this.session.phase === 'blocked' ? gate.code : this.session.error || null,
      resumeAt: this.session.resumeAt || 0,
    };
  }

  async open(item) {
    const gate = this.gate();
    if (!gate.audio) {
      this.session = {
        id: item.id,
        title: item.title || item.id,
        source: item.source,
        position: 0,
        duration: item.duration || null,
        phase: 'blocked',
        wantsVideo: item.video === true,
        videoFile: false,
        quality: 'auto',
        error: 'VEHICLE_UNKNOWN',
      };
      return { ok: false, code: 'VEHICLE_UNKNOWN', player: this.view() };
    }
    if (item.source === 'local') {
      this.library.resolveLocal(item.id);
      const history = this.library.touchHistory(item);
      this.session = {
        id: item.id,
        title: item.title || item.id,
        source: 'local',
        position: history.position || 0,
        duration: item.duration || null,
        phase: 'playing',
        wantsVideo: item.video === true,
        videoFile: item.video === true,
        quality: 'local',
        upstream: null,
      };
      return { ok: true, player: this.view() };
    }
    if (!this.engine.childProxy()) {
      return { ok: false, code: 'NO_ROUTE', player: this.view() };
    }
    let media;
    try {
      media = await this.resolve(item, { proxy: this.engine.childProxy(), quality: item.quality || 'auto', latencyMs: this.engine.snapshot().latencyMs });
    } catch (err) {
      return { ok: false, code: err.code || 'YTDLP_FAILED', player: this.view() };
    }
    const history = this.library.touchHistory({ ...item, title: media.title, duration: media.duration, source: 'youtube' });
    this.session = {
      id: media.id,
      title: media.title,
      channel: media.channel,
      source: 'youtube',
      position: history.position || 0,
      duration: media.duration,
      phase: 'playing',
      wantsVideo: true,
      videoFile: true,
      quality: item.quality || 'auto',
      upstream: media.url,
      resumeAt: history.position || 0,
    };
    return { ok: true, player: this.view() };
  }

  pause() {
    if (!this.session || this.session.phase === 'blocked') return this.view();
    this.session.phase = 'paused';
    return this.view();
  }

  play() {
    if (!this.session) return this.view();
    const gate = this.gate();
    if (!gate.audio) {
      this.session.phase = 'blocked';
      this.session.error = 'VEHICLE_UNKNOWN';
      return this.view();
    }
    this.session.phase = 'playing';
    return this.view();
  }

  seek(position) {
    if (!this.session) return this.view();
    this.session.position = Math.max(0, Number(position) || 0);
    this.session.resumeAt = this.session.position;
    this.library.setPosition(this.session.id, this.session.position, this.session.duration);
    return this.view();
  }

  tick(position) {
    if (!this.session) return this.view();
    this.session.position = Math.max(0, Number(position) || 0);
    this.library.setPosition(this.session.id, this.session.position, this.session.duration);
    return this.view();
  }

  quality(quality) {
    if (!this.session) return this.view();
    this.session.quality = quality;
    return this.view();
  }

  onNetworkLost() {
    if (!this.session || this.session.phase === 'blocked') return this.view();
    this.session.resumeAt = this.session.position;
    this.session.phase = 'recovering';
    return this.view();
  }

  onNetworkRestored() {
    if (!this.session || this.session.phase !== 'recovering') return this.view();
    this.session.position = this.session.resumeAt || this.session.position;
    this.session.phase = 'playing';
    return this.view();
  }

  _applyGate() {
    const gate = this.gate();
    if (!gate.audio) {
      this.session.phase = 'blocked';
      this.session.error = gate.code || 'VEHICLE_UNKNOWN';
      this.session.videoFile = false;
      return;
    }
    if (this.session.phase === 'blocked') {
      this.session.phase = 'playing';
      this.session.error = null;
    }
    this.session.videoFile = !!(gate.video && this.session.wantsVideo);
  }

  upstream() {
    return this.session && this.session.upstream;
  }
}

module.exports = { Player };
