'use strict';

const net = require('net');
const { EGRESS_HOST, EGRESS_PORT } = require('../constants');
const { fail } = require('./errors');

// Loopback HTTP CONNECT proxy. Child processes (yt-dlp) use it so proxy
// passwords and VPN material never appear on a command line. It does not
// change the host routing table.

class Egress {
  constructor(options) {
    this.host = (options && options.host) || EGRESS_HOST;
    this.port = (options && options.port) || EGRESS_PORT;
    this.router = async () => { throw fail('ENETUNREACH'); };
    this.server = null;
    this.sockets = new Set();
    this.bytesSent = 0;
    this.bytesReceived = 0;
  }

  setRouter(router) {
    this.router = router;
  }

  listen() {
    if (this.server) return Promise.resolve(this.address());
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => this._onClient(socket));
      server.once('error', reject);
      server.listen(this.port, this.host, () => {
        server.off('error', reject);
        server.on('error', () => {});
        this.server = server;
        resolve(this.address());
      });
    });
  }

  address() {
    const live = this.server && this.server.address();
    if (live && typeof live === 'object') return { host: live.address, port: live.port };
    return { host: this.host, port: this.port };
  }

  proxyUrl() {
    const addr = this.address();
    return 'http://' + (addr.host === '::' ? '127.0.0.1' : addr.host) + ':' + addr.port;
  }

  async close() {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => server.close(() => resolve()));
  }

  _onClient(socket) {
    if (!socket.remoteAddress || !isLocal(socket.remoteAddress)) {
      socket.destroy();
      return;
    }
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    let buf = Buffer.alloc(0);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buf.length > 16384) socket.destroy();
        return;
      }
      socket.off('data', onData);
      const head = buf.slice(0, end).toString('latin1');
      const rest = buf.slice(end + 4);
      this._handle(socket, head, rest);
    };
    socket.on('data', onData);
  }

  async _handle(socket, head, rest) {
    const request = head.split('\r\n')[0] || '';
    const match = /^CONNECT\s+([^:\s]+):(\d+)\s+HTTP\/1\.[01]$/i.exec(request);
    if (!match) {
      socket.end('HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n');
      return;
    }
    const host = match[1];
    const port = Number(match[2]);
    let upstream;
    try {
      upstream = await this.router(host, port);
    } catch (err) {
      const code = err && err.code === 'EAUTH' ? 407 : 502;
      socket.end('HTTP/1.1 ' + code + ' Tunnel failed\r\nConnection: close\r\n\r\n');
      return;
    }
    this.sockets.add(upstream);
    upstream.on('close', () => this.sockets.delete(upstream));
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (rest.length) upstream.write(rest);
    const count = (from, field) => {
      from.on('data', (chunk) => { this[field] += chunk.length; });
    };
    count(socket, 'bytesSent');
    count(upstream, 'bytesReceived');
    socket.pipe(upstream);
    upstream.pipe(socket);
    const drop = () => { socket.destroy(); upstream.destroy(); };
    socket.on('error', drop);
    upstream.on('error', drop);
  }
}

function isLocal(address) {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

module.exports = { Egress, isLocal };
