'use strict';

// Byte-mode QR, error correction L, versions 1–6. Enough for a YouTube
// device URL. The image is drawn locally; the URL is not sent anywhere.

const ECC = {
  1: { data: 19, ecc: 7, blocks: 1 },
  2: { data: 34, ecc: 10, blocks: 1 },
  3: { data: 55, ecc: 15, blocks: 1 },
  4: { data: 80, ecc: 20, blocks: 1 },
  5: { data: 108, ecc: 26, blocks: 1 },
  6: { data: 136, ecc: 18, blocks: 2 },
};

const ALIGN = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

function gfMul(a, b) {
  let result = 0;
  while (b) {
    if (b & 1) result ^= a;
    a <<= 1;
    if (a & 0x100) a ^= 0x11d;
    b >>= 1;
  }
  return result;
}

function rsGenerator(length) {
  let poly = [1];
  for (let i = 0; i < length; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= gfMul(poly[j], gfPow(2, i));
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly;
}

const EXP = (() => {
  const exp = new Array(512);
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    exp[i] = x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) exp[i] = exp[i - 255];
  return exp;
})();

function gfPow(base, power) {
  if (base !== 2) throw new Error('qr base');
  return EXP[power];
}

function rsRemainder(data, eccLen) {
  const gen = rsGenerator(eccLen);
  const out = data.concat(new Array(eccLen).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const factor = out[i];
    if (!factor) continue;
    for (let j = 0; j < gen.length; j += 1) out[i + j] ^= gfMul(gen[j], factor);
  }
  return out.slice(data.length);
}

function bitsToBytes(bits) {
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let b = 0; b < 8; b += 1) value = (value << 1) | (bits[i + b] || 0);
    out.push(value);
  }
  return out;
}

function pushBits(bits, value, length) {
  for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
}

function encodeData(text, version) {
  const spec = ECC[version];
  const bytes = Buffer.from(String(text), 'utf8');
  const bits = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 8);
  for (const byte of bytes) pushBits(bits, byte, 8);
  const capacity = spec.data * 8;
  const terminator = Math.min(4, capacity - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = bitsToBytes(bits);
  const pads = [0xec, 0x11];
  let pad = 0;
  while (data.length < spec.data) {
    data.push(pads[pad]);
    pad ^= 1;
  }
  if (spec.blocks === 1) return data.concat(rsRemainder(data, spec.ecc));
  const size = spec.data / spec.blocks;
  const blocks = [];
  const eccBlocks = [];
  for (let i = 0; i < spec.blocks; i += 1) {
    const block = data.slice(i * size, (i + 1) * size);
    blocks.push(block);
    eccBlocks.push(rsRemainder(block, spec.ecc));
  }
  const out = [];
  for (let i = 0; i < size; i += 1) for (const block of blocks) out.push(block[i]);
  for (let i = 0; i < spec.ecc; i += 1) for (const block of eccBlocks) out.push(block[i]);
  return out;
}

function inFinder(row, col, size) {
  const zones = [[0, 0], [0, size - 7], [size - 7, 0]];
  return zones.some(([r, c]) => row >= r && row < r + 7 && col >= c && col < c + 7);
}

function finderBit(row, col, size) {
  const zones = [[0, 0], [0, size - 7], [size - 7, 0]];
  for (const [r, c] of zones) {
    if (row < r || row >= r + 7 || col < c || col >= c + 7) continue;
    const dr = row - r;
    const dc = col - c;
    if (dr === 0 || dr === 6 || dc === 0 || dc === 6) return 1;
    if (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4) return 1;
    return 0;
  }
  return 0;
}

function place(version, codewords) {
  const size = 17 + version * 4;
  const grid = Array.from({ length: size }, () => new Array(size).fill(null));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (row, col, bit) => {
    if (row < 0 || col < 0 || row >= size || col >= size || grid[row][col] != null) return;
    grid[row][col] = bit;
    reserved[row][col] = true;
  };
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (inFinder(row, col, size)) set(row, col, finderBit(row, col, size));
    }
  }
  for (let i = 0; i < 8; i += 1) {
    set(7, i, 0);
    set(7, size - 8 + i, 0);
    set(i, 7, 0);
    set(size - 8 + i, 7, 0);
  }
  for (let i = 0; i < size; i += 1) {
    set(6, i, i % 2 === 0 ? 1 : 0);
    set(i, 6, i % 2 === 0 ? 1 : 0);
  }
  set(size - 8, 8, 1);
  for (const r of ALIGN[version]) {
    for (const c of ALIGN[version]) {
      if (inFinder(r, c, size) || (r < 9 && c < 9)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const edge = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          set(r + dr, c + dc, edge ? 1 : 0);
        }
      }
    }
  }
  const bits = [];
  for (const byte of codewords) pushBits(bits, byte, 8);
  const remainder = version === 1 ? 0 : 7;
  for (let i = 0; i < remainder; i += 1) bits.push(0);
  let index = 0;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (grid[row][c] != null) continue;
        grid[row][c] = bits[index] || 0;
        index += 1;
      }
    }
    upward = !upward;
  }
  return { grid, reserved };
}

function maskBit(mask, row, col) {
  if (mask === 0) return (row + col) % 2 === 0;
  if (mask === 1) return row % 2 === 0;
  if (mask === 2) return col % 3 === 0;
  if (mask === 3) return (row + col) % 3 === 0;
  if (mask === 4) return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
  if (mask === 5) return ((row * col) % 2) + ((row * col) % 3) === 0;
  if (mask === 6) return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
  return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
}

function applyMask(grid, reserved, mask) {
  const size = grid.length;
  const out = grid.map((row) => row.slice());
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (reserved[row][col]) continue;
      if (maskBit(mask, row, col)) out[row][col] ^= 1;
    }
  }
  return out;
}

function formatBits(mask) {
  let data = (0b01 << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;
  const out = [];
  for (let i = 0; i < 15; i += 1) out.push((bits >>> i) & 1);
  return out;
}

function writeFormat(grid, mask) {
  const bits = formatBits(mask);
  const size = grid.length;
  const coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  coords.forEach(([row, col], i) => { grid[row][col] = bits[i]; });
  const other = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  other.forEach(([row, col], i) => { grid[row][col] = bits[i]; });
}

function penalty(grid) {
  const size = grid.length;
  let score = 0;
  for (let row = 0; row < size; row += 1) {
    let run = 1;
    for (let col = 1; col < size; col += 1) {
      if (grid[row][col] === grid[row][col - 1]) run += 1;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  return score;
}

function chooseVersion(text) {
  const length = Buffer.byteLength(String(text), 'utf8');
  for (const version of [1, 2, 3, 4, 5, 6]) {
    if (length <= ECC[version].data - 2) return version;
  }
  return 0;
}

function qrMatrix(text) {
  const version = chooseVersion(text);
  if (!version) return null;
  const raw = place(version, encodeData(text, version));
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = applyMask(raw.grid, raw.reserved, mask);
    writeFormat(grid, mask);
    const score = penalty(grid);
    if (score < bestScore) {
      best = grid;
      bestScore = score;
    }
  }
  return best;
}

function qrSvg(text) {
  const grid = qrMatrix(text);
  if (!grid) return null;
  const cell = 4;
  const quiet = 4;
  const size = grid.length * cell + quiet * 2 * cell;
  let body = '';
  for (let row = 0; row < grid.length; row += 1) {
    for (let col = 0; col < grid.length; col += 1) {
      if (!grid[row][col]) continue;
      const x = (col + quiet) * cell;
      const y = (row + quiet) * cell;
      body += '<rect x="' + x + '" y="' + y + '" width="' + cell + '" height="' + cell + '"/>';
    }
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" width="168" height="168" role="img"><rect width="100%" height="100%" fill="#fff"/>' + body + '</svg>';
}

module.exports = { qrMatrix, qrSvg, chooseVersion };
