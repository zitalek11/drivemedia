'use strict';

const { spawn } = require('child_process');
const { redactValue } = require('../network/redact');

function findBinary(env) {
  if (env.DRIVEMEDIA_YTDLP) return env.DRIVEMEDIA_YTDLP;
  return 'yt-dlp';
}

function run(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(Object.assign(new Error('YTDLP_TIMEOUT'), { code: 'YTDLP_TIMEOUT' }));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-1500); });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (err.code === 'ENOENT') reject(Object.assign(new Error('YTDLP_MISSING'), { code: 'YTDLP_MISSING' }));
      else reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const error = Object.assign(new Error('YTDLP_FAILED'), { code: 'YTDLP_FAILED' });
        error.stderr = redactValue(stderr, []);
        reject(error);
        return;
      }
      resolve(stdout);
    });
  });
}

function assertHttpUrl(value) {
  let url;
  try { url = new URL(value); } catch (e) { throw Object.assign(new Error('URL'), { code: 'BAD_URL' }); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw Object.assign(new Error('URL'), { code: 'BAD_URL' });
  }
  return url.toString();
}

function formatFor(quality, latencyMs) {
  let height = 720;
  if (quality === '360') height = 360;
  else if (quality === '480') height = 480;
  else if (quality === '720') height = 720;
  else if (latencyMs != null && latencyMs > 400) height = 480;
  return 'b[ext=mp4][height<=' + height + ']/b[height<=' + height + ']/b';
}

async function search(query, options) {
  const text = String(query || '').replace(/[\r\n]/g, ' ').trim().slice(0, 120);
  if (!text) return { items: [], empty: true };
  const args = ['--flat-playlist', '--no-warnings', '--no-progress', '-J', 'ytsearch10:' + text];
  if (options.proxy) args.unshift('--proxy', options.proxy);
  const stdout = await run(options.binary || findBinary(options.env || process.env), args, options.timeoutMs || 20000);
  const parsed = JSON.parse(stdout);
  const entries = parsed.entries || [];
  const items = entries.map((entry) => ({
    id: entry.id,
    title: entry.title || entry.id,
    channel: entry.channel || entry.uploader || '',
    duration: entry.duration || null,
    source: 'youtube',
  })).filter((item) => item.id);
  return { items, empty: items.length === 0, query: text };
}

async function resolveMedia(pageUrl, options) {
  const url = assertHttpUrl(pageUrl);
  const height = formatFor(options.quality || 'auto', options.latencyMs);
  const args = ['--no-playlist', '--no-warnings', '--no-progress', '-J', '-f', height, url];
  if (options.proxy) args.unshift('--proxy', options.proxy);
  const stdout = await run(options.binary || findBinary(options.env || process.env), args, options.timeoutMs || 25000);
  const parsed = JSON.parse(stdout);
  const requested = parsed.requested_formats || (parsed.url ? [parsed] : []);
  const progressive = requested.length === 1 && requested[0].url;
  if (!progressive) {
    throw Object.assign(new Error('FORMAT_NEEDS_MUX'), { code: 'FORMAT_NEEDS_MUX' });
  }
  const format = requested[0];
  return {
    id: parsed.id,
    title: parsed.title,
    channel: parsed.channel || parsed.uploader || '',
    duration: parsed.duration || null,
    url: format.url,
    ext: format.ext || 'mp4',
    height: format.height || null,
  };
}

module.exports = { search, resolveMedia, formatFor, findBinary, assertHttpUrl };
