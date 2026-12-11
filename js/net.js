// Canal rápido (sin reintentos ni orden) y formato de sus paquetes. Lo urgente
// va por aquí: un paquete perdido se sustituye por el siguiente en vez de
// detener todo lo que viene detrás, como hace el canal fiable de PeerJS.

export const FRAMES = 1;
export const KEYS = 2;
export const VIDEO = 3;
export const AUDIO = 4;

export const RECORD = 16; // bytes por fotograma: 4 teclas de 16 bits, marcas, intercambio, donación y dinero
export const SPEEDS = [1, 2, 4];
const CABLE_CHANGE = 0x10;
const BACKLOG_LIMIT = 64 * 1024;

// "negotiated": ambos lados lo crean con el mismo número, sin renegociar nada.
export function openLink(conn, onPacket) {
  const link = { conn, fast: null };
  try {
    const dc = conn.peerConnection.createDataChannel('quetzal-fast', {
      negotiated: true, id: 101, ordered: false, maxRetransmits: 0,
    });
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (e) => onPacket(new Uint8Array(e.data));
    link.fast = dc;
  } catch (err) {
    console.warn('Sin canal rápido, se usa el fiable:', err);
  }
  return link;
}

// Devuelve false si se descartó porque la conexión va atascada.
export function sendPacket(link, bytes) {
  if (!link?.conn.open) return false;
  const dc = link.fast;
  try {
    if (dc?.readyState === 'open') {
      if (dc.bufferedAmount > BACKLOG_LIMIT) return false;
      dc.send(bytes);
    } else {
      if ((link.conn.dataChannel?.bufferedAmount || 0) > BACKLOG_LIMIT) return false;
      link.conn.send({ t: 'bin', d: bytes.slice().buffer });
    }
    return true;
  } catch (_) {
    return false;
  }
}

function packet(type, byte1, header, payload) {
  const out = new Uint8Array(header + payload);
  out[0] = type;
  out[1] = byte1;
  return { out, view: new DataView(out.buffer) };
}

// ---- Fotogramas (anfitrión → invitados, modo A) ----
const RESYNC = 0x80;
// Un intercambio en un byte: 0 = ninguno; si no, qué pareja y qué dos puestos.
const PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];

export function makeRecord(keys, speedIndex, cable, resync, trade, money) {
  const record = new Uint8Array(RECORD);
  const view = new DataView(record.buffer);
  for (let i = 0; i < 4; i++) view.setUint16(i * 2, keys[i] || 0, true);
  let flags = speedIndex << 5;
  if (cable) flags |= CABLE_CHANGE | cable.reduce((bits, group, i) => bits | ((group & 1) << i), 0);
  if (resync) flags |= RESYNC; // alguien vuelve: todos recargan en este fotograma
  record[8] = flags;
  if (trade) {
    const [low, high] = trade.a.seat < trade.b.seat ? [trade.a, trade.b] : [trade.b, trade.a];
    const pair = PAIRS.findIndex(([x, y]) => x === low.seat && y === high.seat);
    record[9] = 1 + pair * 36 + low.slot * 6 + (high.slot || 0);
    // Donación: a da y b recibe. Se anota cuál de los dos puestos de la sala da.
    if (trade.gift) {
      record[9] = 1 + pair * 36 + (low === trade.a ? low.slot * 6 : high.slot);
      record[10] = low === trade.a ? 1 : 2;
    }
  }
  // Dinero que sube o baja: de quién y cuánto.
  // Con el bit alto es un Pokémon comprado: especie y nivel en vez de cantidad.
  if (money) {
    // Con el siguiente bit es un sacrificio: el puesto va en el byte alto.
    const kill = money.kill !== undefined;
    record[11] = (money.mon ? 0x80 : kill ? 0x40 : 0) | (1 + money.seat);
    view.setInt32(12, money.mon ? money.mon.species | (money.mon.level << 16) : kill ? money.delta | (money.kill << 24) : money.delta, true);
  }
  return record;
}

function readTrade(byte, gift) {
  if (!byte) return null;
  const value = byte - 1;
  const [a, b] = PAIRS[Math.floor(value / 36)];
  const low = { seat: a, slot: Math.floor(value / 6) % 6 };
  const high = { seat: b, slot: value % 6 };
  if (!gift) return { a: low, b: high };
  return { gift: true, a: gift === 1 ? low : high, b: { seat: gift === 1 ? b : a } };
}

export function readRecord(record, count) {
  const view = new DataView(record.buffer, record.byteOffset, RECORD);
  const flags = record[8];
  return {
    keys: [0, 1, 2, 3].map((i) => view.getUint16(i * 2, true)),
    speed: SPEEDS[(flags >> 5) & 3] || 1,
    resync: Boolean(flags & RESYNC),
    trade: readTrade(record[9], record[10]),
    money: !record[11] ? null : record[11] & 0x80
      ? { seat: (record[11] & 0x7f) - 1, mon: { species: view.getUint16(12, true), level: record[14] } }
      : record[11] & 0x40
        ? { seat: (record[11] & 0x3f) - 1, delta: view.getUint32(12, true) & 0xffffff, kill: record[15] }
        : { seat: record[11] - 1, delta: view.getInt32(12, true) },
    cable: flags & CABLE_CHANGE ? Array.from({ length: count }, (_, i) => (flags >> i) & 1) : null,
  };
}

export function packFrames(first, records) {
  const { out, view } = packet(FRAMES, records.length, 8, records.length * RECORD);
  view.setUint32(4, first, true);
  records.forEach((r, i) => out.set(r, 8 + i * RECORD));
  return out;
}

export function unpackFrames(bytes) {
  if (bytes.length < 8 || bytes.length < 8 + bytes[1] * RECORD) return null;
  const first = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const records = Array.from({ length: bytes[1] }, (_, i) => bytes.slice(8 + i * RECORD, 8 + (i + 1) * RECORD));
  return { first, records };
}

// ---- Teclas (invitado → anfitrión) ----
// Lleva los últimos cambios, así una pulsación corta sobrevive a una pérdida.

export function packKeys(ack, newestId, changes) {
  const { out, view } = packet(KEYS, changes.length, 12, changes.length * 2);
  view.setUint32(4, ack, true);
  view.setUint32(8, newestId, true);
  changes.forEach((k, i) => view.setUint16(12 + i * 2, k, true));
  return out;
}

export function unpackKeys(bytes) {
  const count = bytes[1];
  if (bytes.length < 12 || count > 8 || bytes.length < 12 + count * 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return {
    ack: view.getUint32(4, true),
    newestId: view.getUint32(8, true),
    changes: Array.from({ length: count }, (_, i) => view.getUint16(12 + i * 2, true) & 0x3ff),
  };
}

// ---- Imagen y sonido (modo B) ----

export function packVideo(seat, seq, image) {
  const { out, view } = packet(VIDEO, seat, 8, image.byteLength);
  view.setUint32(4, seq, true);
  out.set(new Uint8Array(image), 8);
  return out;
}

export function unpackVideo(bytes) {
  if (bytes.length <= 8) return null;
  const seq = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  return { seat: bytes[1], seq, image: bytes.slice(8) };
}

// El sonido viaja en mono: la mitad de datos.
export function packAudio(seq, rate, stereo) {
  const frames = stereo.length >> 1;
  const { out, view } = packet(AUDIO, 0, 12, frames * 2);
  view.setUint32(4, seq, true);
  view.setUint32(8, rate, true);
  for (let i = 0; i < frames; i++) view.setInt16(12 + i * 2, (stereo[i * 2] + stereo[i * 2 + 1]) >> 1, true);
  return out;
}

export function unpackAudio(bytes) {
  if (bytes.length < 14) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const pcm = new Int16Array(bytes.slice(12, 12 + ((bytes.length - 12) & ~1)).buffer);
  return { seq: view.getUint32(4, true), rate: view.getUint32(8, true), pcm };
}
