'use strict';

const fs = require('fs');
const zlib = require('zlib');

function crc(buf) {
  return zlib.crc32(buf) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([length, body, sum]);
}

function png(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  const bg = [7, 8, 10];
  const accent = [60, 141, 255];
  const white = [236, 240, 244];
  for (let y = 0; y < size; y += 1) {
    const start = y * row;
    raw[start] = 0;
    for (let x = 0; x < size; x += 1) {
      const inPanel = x > 18 && x < size - 18 && y > 28 && y < size - 28;
      const play = x > 54 && x < 96 && y > 50 && y < 90 && (x - 54) > Math.abs(y - 70) * 0.7;
      const color = play ? white : inPanel ? accent : bg;
      const at = start + 1 + x * 3;
      raw[at] = color[0];
      raw[at + 1] = color[1];
      raw[at + 2] = color[2];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function write(file) {
  const data = png(140);
  fs.mkdirSync(require('path').dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return data.length;
}

module.exports = { write, png };

if (require.main === module) {
  const file = process.argv[2] || require('path').join(__dirname, '..', 'dist', 'dm-drivemedia.png');
  process.stdout.write(String(write(file)) + ' ' + file + '\n');
}
