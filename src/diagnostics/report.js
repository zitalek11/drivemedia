'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { redactValue } = require('../network/redact');
const { VERSION } = require('../constants');

function commandVersion(bin, args) {
  const result = spawnSync(bin, args, { encoding: 'utf8', timeout: 4000 });
  if (result.error && result.error.code === 'ENOENT') return { present: false, version: null };
  if (result.status !== 0) return { present: false, version: null, code: 'EXIT_' + result.status };
  const text = ((result.stdout || '') + (result.stderr || '')).trim().split('\n')[0];
  return { present: true, version: text.slice(0, 120) };
}

function diskFree(target) {
  const result = spawnSync('df', ['-k', target], { encoding: 'utf8', timeout: 4000 });
  if (result.status !== 0) return null;
  const lines = result.stdout.trim().split('\n');
  const cols = lines[lines.length - 1].split(/\s+/);
  const availableKb = Number(cols[3]);
  return Number.isFinite(availableKb) ? availableKb * 1024 : null;
}

function row(id, ok, extra) {
  return { id, ok: !!ok, ...extra };
}

function buildChecks(ctx) {
  const vehicle = ctx.vehicle || { state: 'unknown', source: 'no_adapter' };
  const engine = ctx.engine;
  const versions = ctx.versions || {};
  const freeRam = ctx.freeRam != null ? ctx.freeRam : os.freemem();
  const freeDisk = ctx.freeDisk != null ? ctx.freeDisk : diskFree(ctx.root || '.');
  const minRam = ctx.minRam;
  const minDisk = ctx.minDisk;
  const checks = [
    row('frontend', ctx.frontend === true, { stage: 'process' }),
    row('backend', ctx.backend === true, { stage: 'process' }),
    row('node', true, { stage: 'runtime', detail: process.version }),
    row('python', !!(versions.python && versions.python.present), { stage: 'runtime', detail: versions.python && versions.python.version }),
    row('yt-dlp', !!(versions.ytdlp && versions.ytdlp.present), { stage: 'media', detail: versions.ytdlp && versions.ytdlp.version, code: versions.ytdlp && versions.ytdlp.present ? null : 'YTDLP_MISSING' }),
    row('xray', !!(versions.xray && versions.xray.present), { stage: 'network', detail: versions.xray && versions.xray.version, code: versions.xray && versions.xray.present ? null : 'XRAY_MISSING' }),
    row('network', engine.status === 'connected', {
      stage: 'network',
      status: engine.status,
      code: engine.lastError && engine.lastError.code,
      actionKey: engine.lastError && engine.lastError.actionKey,
      profileId: engine.profileId,
    }),
    row('egress', !!engine.egress, { stage: 'local_service', detail: engine.egress }),
    row('dns', ctx.dns ? ctx.dns.ok : false, { stage: 'dns', code: ctx.dns && ctx.dns.code }),
    row('vehicle', vehicle.state === 'parked' || vehicle.state === 'driving', {
      stage: 'safety',
      state: vehicle.state,
      source: vehicle.source,
      code: vehicle.state === 'unknown' ? 'VEHICLE_UNKNOWN' : null,
    }),
    row('video_policy', vehicle.state === 'parked' || ctx.allowVideoWhileDriving === true, {
      stage: 'safety',
      video: vehicle.state === 'parked' || ctx.allowVideoWhileDriving === true,
      experimental: ctx.allowVideoWhileDriving === true,
      code: vehicle.state === 'parked' ? null : (ctx.allowVideoWhileDriving === true ? 'EXPERIMENTAL' : (vehicle.state === 'driving' ? 'DRIVING' : 'VEHICLE_UNKNOWN')),
    }),
    row('disk', freeDisk != null && freeDisk >= minDisk, { stage: 'resource', free: freeDisk, code: freeDisk != null && freeDisk < minDisk ? 'RESOURCE_DISK' : null }),
    row('memory', freeRam >= minRam, { stage: 'resource', free: freeRam, code: freeRam < minRam ? 'RESOURCE_RAM' : null }),
    row('cpu', true, { stage: 'resource', load: os.loadavg() }),
    row('versions', true, { stage: 'runtime', app: VERSION, node: process.version }),
    row('audio', ctx.audio === true, { stage: 'audio', code: ctx.audio === true ? null : 'AUDIO_NOT_WIRED' }),
    row('simulator', ctx.simulator === true, { stage: 'runtime', detail: ctx.simulator ? 'macos-simulator' : 'service' }),
  ];
  return checks;
}

function report(checks, meta) {
  return redactValue({
    app: 'DriveMedia',
    version: VERSION,
    at: new Date().toISOString(),
    simulator: !!(meta && meta.simulator),
    carVerified: false,
    checks,
    note: 'This report omits credentials, keys, and stream URLs. A passing simulator result is not a result from a BMW head unit.',
  }, (meta && meta.secrets) || []);
}

function defaultVersions() {
  return {
    python: commandVersion('python3', ['--version']),
    ytdlp: commandVersion('yt-dlp', ['--version']),
    xray: { present: false, version: null },
  };
}

module.exports = { buildChecks, report, commandVersion, diskFree, defaultVersions };
