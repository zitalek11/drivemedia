'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createContext } = require('../app/create');
const { handle } = require('../api/handlers');
const { UI_HOST, UI_PORT } = require('../constants');

const ROOT = path.join(__dirname, '..', '..');
const SIM = path.join(ROOT, 'simulator');
const I18N = path.join(ROOT, 'src', 'i18n');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wav': 'audio/wav',
};

function start(options) {
  const opts = options || {};
  const ctx = opts.ctx || createContext({
    root: opts.root || path.join(ROOT, '.drivemedia'),
    simulator: true,
    xrayBinary: opts.xrayBinary || path.join(ROOT, 'vendor', 'xray', process.platform + '-' + process.arch, 'xray'),
    egressPort: opts.egressPort,
    socksPort: opts.socksPort,
  });
  const server = http.createServer((req, res) => onRequest(ctx, req, res));
  const host = opts.host || UI_HOST;
  const port = opts.port == null ? UI_PORT : opts.port;
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      resolve({ server, ctx, port: server.address().port, host });
    });
  });
}

async function onRequest(ctx, req, res) {
  const host = req.headers.host || '';
  if (!/^127\.0\.0\.1(:\d+)?$/.test(host) && !/^localhost(:\d+)?$/.test(host)) {
    send(res, 403, { ok: false, code: 'HOST' });
    return;
  }
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/') return sendFile(res, path.join(SIM, 'index.html'));
  if (req.method === 'GET' && url.pathname.startsWith('/static/')) {
    const rel = url.pathname.slice('/static/'.length);
    const file = path.resolve(SIM, rel);
    if (!file.startsWith(SIM + path.sep)) return send(res, 403, { ok: false, code: 'PATH_DENIED' });
    return sendFile(res, file);
  }
  if (req.method === 'GET' && url.pathname.startsWith('/i18n/')) {
    const lang = url.pathname.endsWith('en.json') ? 'en.json' : 'ru.json';
    return sendFile(res, path.join(I18N, lang));
  }
  if (req.method === 'GET' && url.pathname === '/api/media') return sendMedia(ctx, url, req, res);
  if (req.method === 'GET' && (url.pathname === '/api/bootstrap' || url.pathname === '/api/state')) {
    return send(res, 200, await handle(ctx, { op: 'bootstrap' }));
  }
  if (req.method === 'GET' && url.pathname === '/api/report') {
    const result = await handle(ctx, { op: 'report' });
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': 'attachment; filename="drivemedia-report.json"',
    });
    res.end(JSON.stringify(result.report, null, 2));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/rpc') {
    const body = await readBody(req);
    if (body.error) return send(res, body.error, { ok: false, code: body.code });
    try {
      const result = await handle(ctx, body.json);
      return send(res, 200, result);
    } catch (err) {
      ctx.log.write('error', 'rpc', { code: err.code || 'EIO' });
      return send(res, 500, { ok: false, code: err.code || 'EIO' });
    }
  }
  send(res, 404, { ok: false, code: 'NOT_FOUND' });
}

function sendMedia(ctx, url, req, res) {
  const id = url.searchParams.get('id') || '';
  let file;
  try { file = ctx.library.resolveLocal(id); } catch (err) {
    return send(res, err.code === 'NOT_FOUND' ? 404 : 403, { ok: false, code: err.code || 'PATH_DENIED' });
  }
  const stat = fs.statSync(file);
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!match) return send(res, 416, { ok: false, code: 'RANGE' });
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : stat.size - 1;
    if (start >= stat.size || end >= stat.size || start > end) {
      res.writeHead(416, { 'content-range': 'bytes */' + stat.size });
      res.end();
      return;
    }
    res.writeHead(206, {
      'content-type': type,
      'content-length': end - start + 1,
      'content-range': 'bytes ' + start + '-' + end + '/' + stat.size,
      'accept-ranges': 'bytes',
    });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    'content-type': type,
    'content-length': stat.size,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) {
        resolve({ error: 413, code: 'TOO_LARGE' });
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve({ json: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }); }
      catch (e) { resolve({ error: 400, code: 'BAD_JSON' }); }
    });
  });
}

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function sendFile(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    send(res, 404, { ok: false, code: 'NOT_FOUND' });
    return;
  }
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': type });
  fs.createReadStream(file).pipe(res);
}

if (require.main === module) {
  start().then(({ port }) => {
    process.stdout.write('DriveMedia simulator http://127.0.0.1:' + port + '\n');
  });
}

module.exports = { start };
