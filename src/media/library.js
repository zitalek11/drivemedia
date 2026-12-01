'use strict';

const fs = require('fs');
const path = require('path');

const LOCAL_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mp3', '.m4a', '.aac', '.wav', '.flac']);

class Library {
  constructor(dir, options) {
    this.dir = dir;
    this.mediaDir = path.join(dir, 'media');
    this.cacheDir = path.join(dir, 'cache');
    this.file = path.join(dir, 'library.json');
    this.cacheLimit = (options && options.cacheLimit) || 512 * 1024 * 1024;
    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.data = {
      favorites: [],
      history: [],
      watchLater: [],
      playlists: [],
      searches: [],
    };
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...this.data, ...parsed };
    } catch (e) {
      if (fs.existsSync(this.file)) {
        try { fs.renameSync(this.file, this.file + '.quarantine-' + Date.now()); } catch (err) { /* ignore */ }
      }
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  snapshot() {
    return {
      favorites: this.data.favorites,
      history: this.data.history.slice(0, 50),
      watchLater: this.data.watchLater,
      playlists: this.data.playlists,
      searches: this.data.searches.slice(0, 20),
      continue: this.data.history.find((item) => item.position > 0 && !item.finished) || null,
      local: this.localFiles(),
      subscriptions: { available: false, reason: 'NO_ACCOUNT_LINK' },
      cache: this.cacheUsage(),
    };
  }

  localFiles() {
    const names = fs.readdirSync(this.mediaDir);
    return names.filter((name) => LOCAL_EXT.has(path.extname(name).toLowerCase())).map((name) => {
      const st = fs.statSync(path.join(this.mediaDir, name));
      return {
        id: 'local:' + name,
        title: name,
        source: 'local',
        duration: null,
        bytes: st.size,
        video: ['.mp4', '.m4v', '.mov', '.webm'].includes(path.extname(name).toLowerCase()),
      };
    });
  }

  resolveLocal(id) {
    if (!id.startsWith('local:')) throw Object.assign(new Error('LOCAL_ID'), { code: 'LOCAL_ID' });
    const name = id.slice('local:'.length);
    if (name !== path.basename(name) || name.includes('..')) {
      throw Object.assign(new Error('PATH_DENIED'), { code: 'PATH_DENIED' });
    }
    const full = path.resolve(this.mediaDir, name);
    const root = path.resolve(this.mediaDir) + path.sep;
    if (!full.startsWith(root)) throw Object.assign(new Error('PATH'), { code: 'PATH_DENIED' });
    if (!fs.existsSync(full)) throw Object.assign(new Error('MISSING'), { code: 'NOT_FOUND' });
    return full;
  }

  touchHistory(item) {
    const row = {
      id: item.id,
      title: item.title,
      channel: item.channel || '',
      source: item.source,
      position: item.position || 0,
      duration: item.duration || null,
      finished: false,
      at: new Date().toISOString(),
    };
    this.data.history = [row, ...this.data.history.filter((entry) => entry.id !== item.id)].slice(0, 100);
    this.save();
    return row;
  }

  setPosition(id, position, duration) {
    const row = this.data.history.find((entry) => entry.id === id);
    if (!row) return null;
    row.position = Math.max(0, Number(position) || 0);
    if (duration) row.duration = duration;
    row.finished = row.duration ? row.position >= row.duration - 1 : false;
    row.at = new Date().toISOString();
    this.save();
    return row;
  }

  toggle(list, item) {
    const key = list === 'favorites' ? 'favorites' : 'watchLater';
    const exists = this.data[key].some((entry) => entry.id === item.id);
    if (exists) this.data[key] = this.data[key].filter((entry) => entry.id !== item.id);
    else this.data[key].unshift({ id: item.id, title: item.title, channel: item.channel || '', source: item.source, at: new Date().toISOString() });
    this.save();
    return !exists;
  }

  rememberSearch(query) {
    const text = String(query || '').trim();
    if (!text) return;
    this.data.searches = [text, ...this.data.searches.filter((entry) => entry !== text)].slice(0, 20);
    this.save();
  }

  addPlaylist(name) {
    const row = { id: 'pl_' + Date.now().toString(36), name: String(name || 'Playlist').slice(0, 60), items: [] };
    this.data.playlists.push(row);
    this.save();
    return row;
  }

  addToPlaylist(playlistId, item) {
    const playlist = this.data.playlists.find((entry) => entry.id === playlistId);
    if (!playlist) return null;
    if (!playlist.items.some((entry) => entry.id === item.id)) {
      playlist.items.push({ id: item.id, title: item.title, source: item.source });
    }
    this.save();
    return playlist;
  }

  cacheUsage() {
    const bytes = directorySize(this.cacheDir);
    return { bytes, limit: this.cacheLimit };
  }

  clearCache() {
    for (const name of fs.readdirSync(this.cacheDir)) {
      const full = path.resolve(this.cacheDir, name);
      if (!full.startsWith(path.resolve(this.cacheDir) + path.sep)) continue;
      fs.rmSync(full, { recursive: true, force: true });
    }
    return this.cacheUsage();
  }

  ensureSample() {
    const file = path.join(this.mediaDir, 'sample-tone.wav');
    if (!fs.existsSync(file)) fs.writeFileSync(file, sampleWav());
    return 'local:sample-tone.wav';
  }
}

function directorySize(dir) {
  let total = 0;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isFile()) total += st.size;
  }
  return total;
}

function sampleWav() {
  const rate = 8000;
  const seconds = 1;
  const samples = rate * seconds;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000);
    data.writeInt16LE(value, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

module.exports = { Library, sampleWav };
