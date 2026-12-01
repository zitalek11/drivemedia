'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const VERSION_DEFAULT = '0.1.0';

function install(dest, version) {
  const versionDir = path.join(dest, 'var/opt/dm-drivemedia/versions', version);
  fs.rmSync(versionDir, { recursive: true, force: true });
  fs.mkdirSync(versionDir, { recursive: true });
  fs.cpSync(path.join(ROOT, 'src'), path.join(versionDir, 'src'), { recursive: true });
  for (const name of ['start.sh', 'check.sh', 'activate.sh', 'deactivate.sh']) {
    const target = path.join(versionDir, name);
    fs.copyFileSync(path.join(ROOT, 'native/dm-drivemedia', name), target);
    fs.chmodSync(target, 0o755);
  }
  fs.cpSync(path.join(ROOT, 'native/dm-drivemedia/systemd/dm-drivemedia.service'), path.join(versionDir, 'dm-drivemedia.service'));
  const unitDir = path.join(dest, 'etc/systemd/system');
  fs.mkdirSync(unitDir, { recursive: true });
  fs.copyFileSync(path.join(versionDir, 'dm-drivemedia.service'), path.join(unitDir, 'dm-drivemedia.service'));
  const link = path.join(dest, 'var/opt/dm-drivemedia/current');
  if (fs.existsSync(link)) {
    fs.writeFileSync(path.join(dest, 'var/opt/dm-drivemedia/previous'), fs.readlinkSync(link));
    fs.rmSync(link);
  }
  fs.symlinkSync(versionDir, link);
  const result = spawnSync('/bin/sh', [path.join(versionDir, 'activate.sh')], {
    env: { ...process.env, DRIVEMEDIA_DESTDIR: dest },
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'activate failed');
  }
  return { versionDir, link };
}

function rollback(dest) {
  const previousFile = path.join(dest, 'var/opt/dm-drivemedia/previous');
  const previous = fs.readFileSync(previousFile, 'utf8').trim();
  const link = path.join(dest, 'var/opt/dm-drivemedia/current');
  fs.rmSync(link);
  fs.symlinkSync(previous, link);
  return fs.readlinkSync(link);
}

function uninstall(dest) {
  const script = path.join(dest, 'var/opt/dm-drivemedia/current/deactivate.sh');
  const result = spawnSync('/bin/sh', [script], {
    env: { ...process.env, DRIVEMEDIA_DESTDIR: dest },
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(result.stderr || 'deactivate failed');
}

module.exports = { install, rollback, uninstall, VERSION_DEFAULT };
