'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const net = require('net');
const { buildXrayConfig } = require('./xray-config');
const { fail } = require('./errors');
const { SOCKS_HOST, SOCKS_PORT } = require('../constants');

class XraySupervisor {
  constructor(options) {
    this.binary = options.binary;
    this.dir = options.dir;
    this.host = options.host || SOCKS_HOST;
    this.port = options.port || SOCKS_PORT;
    this.child = null;
    this.configPath = null;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  running() {
    return !!(this.child && this.child.exitCode == null && !this.child.killed);
  }

  async start(profile, secret) {
    await this.stop();
    if (!this.binary || !fs.existsSync(this.binary)) throw fail('XRAY_MISSING');
    const config = buildXrayConfig(profile, secret, { socksHost: this.host, socksPort: this.port });
    this.configPath = path.join(this.dir, 'xray.json');
    fs.writeFileSync(this.configPath, JSON.stringify(config), { mode: 0o600 });
    const child = spawn(this.binary, ['run', '-c', this.configPath], {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: false,
    });
    this.child = child;
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2000);
    });
    const ready = await this._waitReady(child);
    if (!ready) {
      const err = fail('LOCAL_SERVICE_DOWN');
      err.detail = stderr.slice(-300);
      await this.stop();
      throw err;
    }
    return { host: this.host, port: this.port };
  }

  async stop() {
    const child = this.child;
    this.child = null;
    if (child && child.exitCode == null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode == null) child.kill('SIGKILL');
          resolve();
        }, 1000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    if (this.configPath) {
      fs.rmSync(this.configPath, { force: true });
      this.configPath = null;
    }
  }

  _waitReady(child) {
    const deadline = Date.now() + 4000;
    return new Promise((resolve) => {
      const tick = () => {
        if (child.exitCode != null) return resolve(false);
        const socket = net.connect({ host: this.host, port: this.port });
        const done = (ok) => {
          socket.destroy();
          if (ok) return resolve(true);
          if (Date.now() > deadline) return resolve(false);
          setTimeout(tick, 80);
        };
        socket.once('connect', () => done(true));
        socket.once('error', () => done(false));
      };
      tick();
    });
  }
}

module.exports = { XraySupervisor };
