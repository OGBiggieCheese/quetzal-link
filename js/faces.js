// Caras de los Pokémon, sacadas del dibujo de combate de la ROM del jugador.
// Todo ocurre en el dispositivo: no se sube ni se copia ningún dibujo.
// Los dibujos usan la compresión "smol" de pokeemerald-expansion y las
// paletas, la LZ77 de la GBA.

const ROM_BASE = 0x08000000;
const SIZE = 64;        // dibujo de combate
const FACE = 32;        // recorte de la cara

function unpackFreqs(words) {
  const f = new Array(16).fill(0);
  words.forEach((w, i) => {
    for (let j = 0; j < 5; j++) f[i * 5 + j] = (w >>> (6 * j)) & 0x3f;
    f[15] += (w >>> 30) << (2 * i);
  });
  return f;
}

function buildTable(freqs) {
  const table = [];
  freqs.forEach((f, sym) => {
    for (let x = f; x < 2 * f; x++) {
      const k = 6 - (31 - Math.clz32(x));
      table.push({ sym, k, y: (x << k) - 64 });
    }
  });
  return table;
}

// Instrucciones tipo LZ que combinan los bytes de control con los símbolos.
function expand(lo, syms) {
  const out = [];
  let p = 0;
  let s = 0;
  const number = () => {
    let v = lo[p] & 0x7f;
    if (lo[p++] & 0x80) v |= lo[p++] << 7;
    return v;
  };
  while (p < lo.length) {
    const length = number();
    const offset = number();
    if (length) {
      out.push(syms[s++]);
      for (let i = 0; i < length; i++) out.push(out[out.length - offset]);
    } else {
      for (let i = 0; i < offset; i++) out.push(syms[s++]);
    }
  }
  return out;
}

export function smol(rom, view, at) {
  const w0 = view.getUint32(at, true);
  const w1 = view.getUint32(at + 4, true);
  const mode = w0 & 15;
  const symSize = w0 >>> 18;
  const bitWords = (w1 >>> 6) & 0x1fff;
  const loSize = w1 >>> 19;
  if (mode < 1 || mode > 6 || !loSize || !symSize) return null;
  const loPacked = mode >= 4;
  const symPacked = mode !== 1 && mode !== 4;
  const delta = mode === 3 || mode === 6;
  let table = at + 8;
  const bits = table + 12 * (loPacked + symPacked);
  let raw = mode === 1 ? table : bits + 4 * bitWords;
  let state = w1 & 0x3f;
  let bit = 0;
  const decode = (count) => {
    const t = buildTable(unpackFreqs([0, 4, 8].map((o) => view.getUint32(table + o, true))));
    table += 12;
    const out = new Uint8Array(count);
    for (let n = 0; n < count; n++) {
      const entry = t[state];
      if (!entry) throw new Error('dibujo dañado');
      out[n] = entry.sym;
      let v = 0;
      for (let i = 0; i < entry.k; i++, bit++) v |= ((rom[bits + (bit >> 3)] >> (bit & 7)) & 1) << i;
      state = entry.y + v;
    }
    return out;
  };
  let lo = null;
  let syms = null;
  if (loPacked) {
    const nibbles = decode(2 * loSize);
    lo = Uint8Array.from({ length: loSize }, (_, i) => nibbles[2 * i] | (nibbles[2 * i + 1] << 4));
  }
  if (symPacked) {
    const nibbles = decode(4 * symSize);
    if (delta) for (let i = 1; i < nibbles.length; i++) nibbles[i] = (nibbles[i] + nibbles[i - 1]) & 15;
    syms = Uint16Array.from({ length: symSize }, (_, i) => nibbles[4 * i] | (nibbles[4 * i + 1] << 4)
      | (nibbles[4 * i + 2] << 8) | (nibbles[4 * i + 3] << 12));
  } else {
    syms = Uint16Array.from({ length: symSize }, (_, i) => view.getUint16(raw + 2 * i, true));
    raw += 2 * symSize;
  }
  if (!loPacked) lo = rom.subarray(raw, raw + loSize);
  return new Uint8Array(Uint16Array.from(expand(lo, syms)).buffer);
}

function lz77(rom, view, at) {
  if (rom[at] !== 0x10) return null;
  const out = new Uint8Array(view.getUint32(at, true) >>> 8);
  let p = at + 4;
  let n = 0;
  while (n < out.length) {
    const flags = rom[p++];
    for (let i = 0; i < 8 && n < out.length; i++) {
      if (!(flags & (0x80 >> i))) {
        out[n++] = rom[p++];
        continue;
      }
      const a = rom[p++];
      const back = (((a & 15) << 8) | rom[p++]) + 1;
      for (let k = (a >> 4) + 3; k > 0 && n < out.length; k--, n++) out[n] = out[n - back];
    }
  }
  return out;
}

// Tabla de la ROM: una entrada de 8 bytes por especie, que empieza con un
// puntero. Se reconoce porque `matches` acierta cientos de veces seguidas.
// `nth` elige cuál, si hay varias con la misma forma.
function findTable(view, matches, nth = 0) {
  const fits = (at, i) => {
    const v = view.getUint32(at, true) - ROM_BASE;
    return v >= 0 && v < view.byteLength && matches(at, i);
  };
  for (let at = 8; at + 8 * 300 < view.byteLength; at += 4) {
    let n = 0;
    while (at + n * 8 + 8 <= view.byteLength && fits(at + n * 8, n + 1)) n++;
    if (n < 300) continue;
    if (!nth--) return at - 8;
    at += n * 8 - 4;
  }
  return null;
}

const isSkin = (r, g, b) => r >= 160 && g >= 104 && b >= 72 && r > g && g > b
  && r - b >= 40 && r - b <= 130 && b > g * 0.65;

// Cuadrado alrededor de la cara: se centra en la piel de la parte de arriba
// y, si el dibujo casi no tiene, en la parte de arriba del dibujo.
function crop(pixels, color) {
  let top = SIZE;
  for (let i = pixels.length - 1; i >= 0; i--) if (pixels[i]) top = (i / SIZE) | 0;
  const skin = { x: [], y: [] };
  const all = { x: [], y: [] };
  for (let y = top; y < Math.min(SIZE, top + FACE); y++) {
    for (let x = 0; x < SIZE; x++) {
      const c = pixels[y * SIZE + x];
      if (!c) continue;
      all.x.push(x);
      if (!isSkin(...color(c))) continue;
      skin.x.push(x);
      skin.y.push(y);
    }
  }
  const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1] ?? SIZE / 2;
  const found = skin.x.length >= 20;
  const clamp = (v) => Math.max(0, Math.min(SIZE - FACE, v));
  return {
    x: clamp(middle(found ? skin.x : all.x) - FACE / 2),
    y: clamp(found ? Math.max(top - 2, middle(skin.y) - Math.round(FACE * 0.6)) : top - 2),
  };
}

// Devuelve una función especie → imagen (data URL), o null si no se puede.
// Con `full` da el dibujo entero y con `shiny`, sus colores shiny.
export function createFaces(rom) {
  const view = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  let sheets;
  let palettes;
  let shinyPalettes;
  const cache = new Map();

  function draw(species, { shiny, full }) {
    const sheet = view.getUint32(sheets + species * 8, true) - ROM_BASE;
    const palette = view.getUint32((shiny ? shinyPalettes : palettes) + species * 8, true) - ROM_BASE;
    const tiles = smol(rom, view, sheet);
    const colors = lz77(rom, view, palette);
    if (!tiles || tiles.length < SIZE * SIZE / 2 || !colors) return null;
    const pixels = new Uint8Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const b = tiles[((y >> 3) * 8 + (x >> 3)) * 32 + (y & 7) * 4 + ((x & 7) >> 1)];
        pixels[y * SIZE + x] = x & 1 ? b >> 4 : b & 15;
      }
    }
    const color = (c) => {
      const v = colors[c * 2] | (colors[c * 2 + 1] << 8);
      return [(v & 31) << 3, ((v >> 5) & 31) << 3, ((v >> 10) & 31) << 3];
    };
    const size = full ? SIZE : FACE;
    const from = full ? { x: 0, y: 0 } : crop(pixels, color);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const c = pixels[(from.y + y) * SIZE + from.x + x];
        if (!c) continue;
        image.data.set([...color(c), 255], (y * size + x) * 4);
      }
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }

  return (species, options = {}) => {
    const key = `${species}.${!!options.shiny}.${!!options.full}`;
    if (cache.has(key)) return cache.get(key);
    let url = null;
    try {
      sheets ??= findTable(view, (at, i) => view.getUint16(at + 4, true) === 0x800 && view.getUint16(at + 6, true) === i, 1);
      palettes ??= findTable(view, (at, i) => view.getUint16(at + 4, true) === i && view.getUint16(at + 6, true) === 0);
      // La tabla shiny numera sus paletas desde 5000.
      if (options.shiny) shinyPalettes ??= findTable(view, (at, i) => view.getUint16(at + 4, true) === i + 5000 && view.getUint16(at + 6, true) === 0);
      const colors = options.shiny ? shinyPalettes : palettes;
      if (sheets !== null && palettes !== null && colors !== null && species > 0) url = draw(species, options);
    } catch (_) { /* sin cara: la tarjeta se muestra igual */ }
    cache.set(key, url);
    return url;
  };
}
