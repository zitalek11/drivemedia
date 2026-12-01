'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { writePackage } = require('../tools/pack');

test('package checksum matches the catalog and xray stays a separate file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pack-'));
  const built = writePackage(dir);
  const catalog = JSON.parse(fs.readFileSync(path.join(dir, 'catalog.json'), 'utf8'));
  const entry = catalog.components[0];
  assert.equal(catalog.schema, 2);
  assert.equal(entry.artifact.sha256, built.sha256);
  assert.equal(entry.artifact.size, built.size);
  assert.equal(entry.mguHmi[0], 'ID7');
  const listed = fs.readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8');
  assert.match(listed, new RegExp('^' + built.sha256 + '  dm-drivemedia@0.1.0.tgz'));
  const extract = path.join(dir, 'out');
  fs.mkdirSync(extract);
  const tar = spawnSync('tar', ['-xzf', built.artifact, '-C', extract], { encoding: 'utf8' });
  assert.equal(tar.status, 0, tar.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(extract, 'component.json'), 'utf8'));
  assert.equal(manifest.id, 'dm-drivemedia');
  assert.equal(manifest.internet, true);
  assert.equal(manifest.uids, 'state/internet-uids');
  assert.ok(fs.existsSync(path.join(extract, 'files', 'src', 'service.js')));
  assert.ok(fs.existsSync(path.join(extract, 'files', 'xray')));
  assert.ok(fs.existsSync(path.join(extract, 'units', 'dm-drivemedia.service')));
  const xray = manifest.files.find((file) => file.path === 'xray');
  assert.equal(xray.mode, '0755');
  const body = fs.readFileSync(path.join(extract, 'component.json'), 'utf8');
  assert.equal(body.includes('privateKey'), false);
  assert.ok(fs.statSync(path.join(dir, 'dm-drivemedia.png')).size < 128 * 1024);
});
