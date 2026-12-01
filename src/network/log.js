'use strict';

const fs = require('fs');
const path = require('path');
const { redactValue } = require('./redact');
const { MAX_LOG_BYTES, LOG_FILES } = require('../constants');

class Logger {
  constructor(dir, options) {
    this.dir = dir;
    this.maxBytes = (options && options.maxBytes) || MAX_LOG_BYTES;
    this.files = (options && options.files) || LOG_FILES;
    this.secrets = (options && options.secrets) || (() => []);
    this.file = path.join(dir, 'drivemedia.log');
    fs.mkdirSync(dir, { recursive: true });
  }

  write(level, event, fields) {
    const secrets = this.secrets() || [];
    const line = JSON.stringify({
      t: new Date().toISOString(),
      level,
      event,
      ...redactValue(fields || {}, secrets),
    });
    this._rotate();
    fs.appendFileSync(this.file, line + '\n', { mode: 0o600 });
  }

  _rotate() {
    let size = 0;
    try { size = fs.statSync(this.file).size; } catch (e) { return; }
    if (size < this.maxBytes) return;
    const oldest = path.join(this.dir, 'drivemedia.log.' + this.files);
    fs.rmSync(oldest, { force: true });
    for (let i = this.files - 1; i >= 1; i -= 1) {
      const from = path.join(this.dir, 'drivemedia.log.' + i);
      const to = path.join(this.dir, 'drivemedia.log.' + (i + 1));
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    fs.renameSync(this.file, path.join(this.dir, 'drivemedia.log.1'));
  }

  readTail() {
    try { return fs.readFileSync(this.file, 'utf8'); } catch (e) { return ''; }
  }
}

module.exports = { Logger };
