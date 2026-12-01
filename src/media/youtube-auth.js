'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { qrSvg } = require('./qr');

// YouTube account link uses yt-dlp's own device-code login. DriveMedia
// never asks for a Google password. The refresh token stays in yt-dlp's
// cache directory and is not copied into logs or the diagnostic report.

function parseDevicePrompt(text) {
  const raw = String(text || '');
  const codeMatch = raw.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/);
  const urlMatch = raw.match(/https:\/\/[^\s)]+/i);
  if (!codeMatch && !urlMatch) return null;
  const userCode = codeMatch ? codeMatch[1] : null;
  let page = urlMatch ? urlMatch[0].replace(/[.,;]+$/, '') : 'https://www.google.com/device';
  let target;
  try { target = new URL(page); } catch (e) { return null; }
  if (target.protocol !== 'https:') return null;
  if (userCode && !target.searchParams.get('user_code')) target.searchParams.set('user_code', userCode);
  return { userCode, verificationUrl: target.toString() };
}

function defaultSpawn(args, dir) {
  const bin = process.env.DRIVEMEDIA_YTDLP || 'yt-dlp';
  return spawn(bin, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

class YoutubeAuth {
  constructor(options) {
    this.dir = options.dir;
    this.spawn = options.spawn || defaultSpawn;
    this.child = null;
    this.buffer = '';
    this.prompt = null;
    this.phase = 'idle';
    this.errorCode = null;
  }

  view() {
    const body = { phase: this.phase, errorCode: this.errorCode };
    if (this.phase === 'waiting' && this.prompt) {
      body.userCode = this.prompt.userCode;
      body.verificationUrl = this.prompt.verificationUrl;
      body.qr = qrSvg(this.prompt.verificationUrl);
    }
    return body;
  }

  start() {
    if (this.phase === 'waiting') return this.view();
    this.stopChild();
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(this.dir, 0o700); } catch (e) { /* the directory is ours */ }
    this.buffer = '';
    this.prompt = null;
    this.errorCode = null;
    this.phase = 'waiting';
    let child;
    try {
      child = this.spawn([
        '--cache-dir', this.dir,
        '--no-config',
        '--no-update',
        '--username', 'oauth',
        '--password', '',
        '--skip-download',
        '--flat-playlist',
        'https://www.youtube.com/feed/subscriptions',
      ], this.dir);
    } catch (err) {
      this.phase = 'failed';
      this.errorCode = err.code === 'ENOENT' ? 'YTDLP_MISSING' : 'YTDLP_FAILED';
      return this.view();
    }
    this.child = child;
    const take = (chunk) => {
      this.buffer = (this.buffer + chunk.toString('utf8')).slice(-4000);
      const parsed = parseDevicePrompt(this.buffer);
      if (parsed && parsed.userCode) this.prompt = parsed;
    };
    if (child.stdout) child.stdout.on('data', take);
    if (child.stderr) child.stderr.on('data', take);
    child.on('error', (err) => {
      this.phase = 'failed';
      this.errorCode = err.code === 'ENOENT' ? 'YTDLP_MISSING' : 'YTDLP_FAILED';
      this.child = null;
    });
    child.on('close', (code) => {
      this.child = null;
      if (this.phase !== 'waiting') return;
      if (code === 0) {
        this.phase = 'authorized';
        this.prompt = null;
        this.errorCode = null;
        return;
      }
      this.phase = 'failed';
      this.errorCode = this.prompt ? 'AUTH_NOT_FINISHED' : 'YTDLP_FAILED';
    });
    return this.view();
  }

  stopChild() {
    if (this.child) {
      try { this.child.kill('SIGTERM'); } catch (e) { /* already gone */ }
      this.child = null;
    }
  }

  cancel() {
    this.stopChild();
    this.phase = 'idle';
    this.prompt = null;
    this.errorCode = null;
    return this.view();
  }
}

function cacheDir(root) {
  return path.join(root, 'yt-dlp-cache');
}

module.exports = { YoutubeAuth, parseDevicePrompt, cacheDir };
