'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { XRAY_VERSION } = require('../src/constants');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'vendor', 'xray');
const BASE = 'https://github.com/XTLS/Xray-core/releases/download/' + XRAY_VERSION + '/';

const ASSETS = [
  { id: 'darwin-arm64', zip: 'Xray-macos-arm64-v8a.zip' },
  { id: 'linux-x64', zip: 'Xray-linux-64.zip' },
];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseDgst(text) {
  const line = text.split('\n').find((row) => row.startsWith('SHA2-256='));
  if (!line) throw new Error('dgst has no SHA2-256');
  const hex = line.slice('SHA2-256='.length).trim();
  if (!/^[a-f0-9]{64}$/.test(hex)) throw new Error('dgst SHA2-256 is not 64 hex chars');
  return hex;
}

async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(url + ' ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function one(asset) {
  const dgst = (await get(BASE + asset.zip + '.dgst')).toString('utf8');
  const expect = parseDgst(dgst);
  const zip = await get(BASE + asset.zip);
  const got = sha256(zip);
  if (got !== expect) throw new Error(asset.zip + ' sha256 ' + got + ' != ' + expect);
  const dir = path.join(OUT, asset.id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const zipPath = path.join(dir, asset.zip);
  fs.writeFileSync(zipPath, zip);
  execFileSync('unzip', ['-o', zipPath, '-d', dir], { stdio: 'ignore' });
  fs.rmSync(zipPath);
  const binary = path.join(dir, 'xray');
  if (!fs.existsSync(binary)) throw new Error(asset.id + ' has no xray binary');
  fs.chmodSync(binary, 0o755);
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), expect + '  ' + asset.zip + '\n');
  return { id: asset.id, zip: asset.zip, sha256: expect, bytes: zip.length };
}

async function main() {
  const rows = [];
  for (const asset of ASSETS) rows.push(await one(asset));
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ version: XRAY_VERSION, assets: rows }, null, 2) + '\n');
  process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack || err) + '\n');
  process.exit(1);
});
