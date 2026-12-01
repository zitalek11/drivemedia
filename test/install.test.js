'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { install, rollback, uninstall } = require('../tools/install');

test('install, rollback and uninstall stay inside DriveMedia paths', () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-root-'));
  const marker = path.join(dest, 'keep-me');
  fs.writeFileSync(marker, 'stock');
  install(dest, '0.1.0');
  install(dest, '0.1.1');
  assert.match(fs.readlinkSync(path.join(dest, 'var/opt/dm-drivemedia/current')), /0\.1\.1$/);
  assert.equal(fs.readFileSync(path.join(dest, 'var/opt/dm-drivemedia/state/internet-uids'), 'utf8').trim(), '39941');
  const rolled = rollback(dest);
  assert.match(rolled, /0\.1\.0$/);
  assert.equal(fs.existsSync(path.join(dest, 'var/opt/dm-drivemedia/versions/0.1.1')), true);
  uninstall(dest);
  assert.equal(fs.existsSync(path.join(dest, 'var/opt/dm-drivemedia')), false);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'stock');
  const refused = spawnSync('/bin/sh', [path.join(__dirname, '..', 'native/dm-drivemedia/activate.sh')], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /nothing was changed/);
});

test('service sources parse on this Node', () => {
  const node = process.execPath;
  const root = path.join(__dirname, '..', 'native/dm-drivemedia');
  const result = spawnSync('/bin/sh', [path.join(root, 'check.sh')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DRIVEMEDIA_CHECK_NODE: node },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});
