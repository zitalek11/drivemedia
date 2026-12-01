'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { createContext } = require('./app/create');
const { handle } = require('./api/handlers');

function listen(ctx, socketPath) {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true });
  fs.rmSync(socketPath, { force: true });
  const server = net.createServer((socket) => {
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      if (buf.length > 256 * 1024) {
        socket.end(JSON.stringify({ ok: false, code: 'TOO_LARGE' }) + '\n');
        return;
      }
      let index;
      while ((index = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, index);
        buf = buf.slice(index + 1);
        let body;
        try { body = JSON.parse(line || '{}'); } catch (e) {
          socket.write(JSON.stringify({ ok: false, code: 'BAD_JSON' }) + '\n');
          continue;
        }
        handle(ctx, body).then((result) => {
          socket.write(JSON.stringify(result) + '\n');
        }).catch((err) => {
          socket.write(JSON.stringify({ ok: false, code: err.code || 'EIO' }) + '\n');
        });
      }
    });
  });
  return new Promise((resolve) => server.listen(socketPath, () => resolve(server)));
}

async function main() {
  const root = process.env.DRIVEMEDIA_ROOT || '/var/opt/dm-drivemedia/data';
  const ctx = createContext({
    root,
    simulator: false,
    xrayBinary: process.env.DRIVEMEDIA_XRAY || path.join(__dirname, '..', 'xray'),
  });
  const socketPath = process.env.DRIVEMEDIA_SOCKET || '/run/dm-drivemedia/ctl.sock';
  await listen(ctx, socketPath);
  ctx.log.write('info', 'service-start', { socket: socketPath });
  await ctx.engine.select('startup');
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write((err && err.code) || 'service failed');
    process.stderr.write('\n');
    process.exit(1);
  });
}

module.exports = { listen, main };
