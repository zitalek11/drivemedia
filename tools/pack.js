'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const COMP = path.join(ROOT, 'native', 'dm-drivemedia');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function oct(value, width) {
  const digits = width - 1;
  const body = value.toString(8).padStart(digits, '0');
  if (body.length !== digits) throw new Error('tar field overflow');
  return body + '\0';
}

function tarHeader(name, size, mode) {
  if (name.length > 99) throw new Error('tar name too long: ' + name);
  const buf = Buffer.alloc(512, 0);
  buf.write(name, 0, 100, 'utf8');
  buf.write(oct(mode, 8), 100, 8, 'utf8');
  buf.write(oct(0, 8), 108, 8, 'utf8');
  buf.write(oct(0, 8), 116, 8, 'utf8');
  buf.write(oct(size, 12), 124, 12, 'utf8');
  buf.write(oct(0, 12), 136, 12, 'utf8');
  buf.fill(0x20, 148, 156);
  buf.write('0', 156, 1, 'utf8');
  buf.write('ustar\0', 257, 6, 'utf8');
  buf.write('00', 263, 2, 'utf8');
  let sum = 0;
  for (const byte of buf) sum += byte;
  buf.write(oct(sum, 7), 148, 7, 'utf8');
  buf.write(' ', 155, 1, 'utf8');
  return buf;
}

function tgz(entries) {
  const chunks = [];
  const sorted = entries.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of sorted) {
    chunks.push(tarHeader(entry.name, entry.data.length, entry.mode));
    chunks.push(entry.data);
    const pad = (512 - (entry.data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 });
}

function safeRel(value) {
  return typeof value === 'string' && value !== '' && !value.startsWith('/') &&
    !value.split('/').includes('..') && !value.includes('\\');
}

function listedSources() {
  const found = [];
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      if (fs.statSync(abs).isDirectory()) walk(abs);
      else found.push(path.relative(ROOT, abs).split(path.sep).join('/'));
    }
  }
  walk(path.join(ROOT, 'src'));
  return found;
}

function buildArtifact() {
  const source = JSON.parse(fs.readFileSync(path.join(COMP, 'component.json'), 'utf8'));
  if (source.id !== 'dm-drivemedia' || source.kind !== 'tool' || source.version !== '0.1.0') {
    throw new Error('component.json id/kind/version drifted');
  }
  const covered = new Set((source.files || []).map((file) => file.path));
  for (const rel of listedSources()) {
    if (!covered.has(rel)) throw new Error('component.json is missing ' + rel);
  }
  const entries = [];
  const files = (source.files || []).map((file) => {
    if (!safeRel(file.path) || !/^[0-7]{4}$/.test(file.mode || '')) throw new Error('bad file entry ' + file.path);
    const from = path.resolve(COMP, file.from || file.path);
    if (!from.startsWith(ROOT + path.sep) && from !== path.join(ROOT, 'LICENSE')) {
      throw new Error('file escapes the repo: ' + file.path);
    }
    if (!fs.existsSync(from) || !fs.statSync(from).isFile()) throw new Error('missing ' + file.path + ' (fetch-xray first if this is xray)');
    const data = fs.readFileSync(from);
    entries.push({ name: 'files/' + file.path, data, mode: parseInt(file.mode, 8) });
    return { path: file.path, mode: file.mode, sha256: sha256(data) };
  });
  const units = (source.units || []).map((unit) => {
    const from = path.join(COMP, unit.from || unit.name);
    const data = fs.readFileSync(from);
    entries.push({ name: 'units/' + unit.name, data, mode: 0o644 });
    return { name: unit.name };
  });
  const manifest = {
    id: source.id,
    kind: source.kind,
    version: source.version,
    title: source.title,
    description: source.description,
    files,
    units,
    enable: source.enable || [],
    recmgr: source.recmgr || [],
    restart: source.restart || [],
    internet: source.internet,
    uids: source.uids,
    mguHmi: source.mguHmi,
    crashNames: source.crashNames,
    check: source.check,
    activate: source.activate,
    deactivate: source.deactivate,
  };
  entries.push({ name: 'component.json', data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n'), mode: 0o644 });
  const data = tgz(entries);
  const name = source.id + '@' + source.version + '.tgz';
  return { name, data, manifest };
}

function writePackage(outDir) {
  const built = buildArtifact();
  fs.mkdirSync(outDir, { recursive: true });
  const artifact = path.join(outDir, built.name);
  fs.writeFileSync(artifact, built.data);
  const sum = sha256(built.data);
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sum + '  ' + built.name + '\n');
  const icon = path.join(outDir, 'dm-drivemedia.png');
  if (!fs.existsSync(icon)) {
    require('./icon').write(icon);
  }
  const iconBytes = fs.readFileSync(icon);
  if (iconBytes.length > 128 * 1024) throw new Error('icon is over 128 KiB');
  const catalog = {
    schema: 2,
    components: [{
      id: 'dm-drivemedia',
      kind: 'tool',
      title: 'DriveMedia',
      description: built.manifest.description,
      version: '0.1.0',
      author: 'DriveMedia',
      artifact: {
        name: built.name,
        size: built.data.length,
        sha256: sum,
        url: process.env.DRIVEMEDIA_CATALOG_BASE
          ? process.env.DRIVEMEDIA_CATALOG_BASE.replace(/\/$/, '') + '/' + built.name
          : built.name,
      },
      icon: 'dm-drivemedia.png',
      iconSha256: sha256(iconBytes),
      requires: { 'mgu-deploy': '0.7.0', 'jap-node22': '22.23.4' },
      uninstallable: true,
      mguHmi: ['ID7'],
      texts: {
        ru: {
          title: 'DriveMedia',
          description: 'Фоновая служба для iDrive 7. Экрана YouTube не добавляет: в пакете нет приложения iDrive, декодера видео и штатного звука. Ставится рядом с RideTube.',
        },
      },
    }],
  };
  fs.writeFileSync(path.join(outDir, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
  const store = {
    apps: {
      'dm-drivemedia': {
        title: 'DriveMedia',
        description: built.manifest.description,
        author: 'DriveMedia',
        icon: 'dm-drivemedia.png',
        iconSha256: sha256(iconBytes),
        texts: catalog.components[0].texts,
      },
    },
  };
  fs.writeFileSync(path.join(outDir, 'mgu-store.json'), JSON.stringify(store, null, 2) + '\n');
  return { artifact, sha256: sum, size: built.data.length };
}

module.exports = { buildArtifact, writePackage, sha256, tgz };

if (require.main === module) {
  const out = writePackage(path.join(ROOT, 'dist'));
  process.stdout.write(out.sha256 + '  ' + out.size + '  ' + out.artifact + '\n');
}
