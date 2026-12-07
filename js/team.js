// Lee de la memoria del juego el equipo de cada consola y si está en combate.
// Direcciones averiguadas en Moemon Quetzal español Alpha 9v1. En otra versión
// pueden no coincidir: si los datos no tienen sentido, no se muestra nada.

const PARTY_COUNT = 0x235c9;  // en la RAM externa (0x20235C9)
const PARTY = 0x235cc;
const MON_SIZE = 104;         // 100 en Esmeralda; Quetzal usa 104 y sin cifrar
const IN_BATTLE = 0x2640 + 0x439; // gMain.inBattle, en la RAM interna
const NAME_SIZE = 13;
// El juego mueve sus bloques de datos: se siguen los punteros de la RAM interna.
const BLOCK1_PTR = 0x559c;
const BLOCK2_PTR = 0x55a0;
const BADGES = 0x314c;        // en el bloque 1: un bit por medalla de Kanto
const MONEY = 0x918;          // en el bloque 1, cifrado con una clave del bloque 2
const MONEY_KEY = 0x2c;
const PLAY_HOURS = 0x10;      // en el bloque 2
const PLAY_MINUTES = 0x14;

// Medallas, dinero y tiempo jugado, comprobados contra la pantalla del juego.
function readTrainer(wram, iwram) {
  const inner = new DataView(iwram.buffer, iwram.byteOffset, iwram.byteLength);
  const block1 = inner.getUint32(BLOCK1_PTR, true) - 0x02000000;
  const block2 = inner.getUint32(BLOCK2_PTR, true) - 0x02000000;
  if (block1 < 0 || block1 + BADGES >= wram.length || block2 < 0 || block2 + 0x100 >= wram.length) return null;
  const memory = new DataView(wram.buffer, wram.byteOffset, wram.byteLength);
  const hours = memory.getUint16(block2 + PLAY_HOURS, true);
  const minutes = wram[block2 + PLAY_MINUTES];
  const money = (memory.getUint32(block1 + MONEY, true) ^ memory.getUint32(block2 + MONEY_KEY, true)) >>> 0;
  if (hours > 9999 || minutes > 59 || money > 999999999) return null;
  let badges = 0;
  for (let bits = wram[block1 + BADGES]; bits; bits >>= 1) badges += bits & 1;
  return { badges, money, hours, minutes };
}

const letters = (text) => Uint8Array.from(text, (c) =>
  c >= 'a' ? 0xd5 + c.charCodeAt(0) - 97 : 0xbb + c.charCodeAt(0) - 65);

const EXTRA = { 0x00: ' ', 0x1b: 'é', 0x2d: '&', 0xab: '!', 0xac: '?', 0xad: '.', 0xae: '-', 0xb4: '’', 0xb5: '♂', 0xb6: '♀', 0xf2: 'ö' };

function decode(bytes) {
  let out = '';
  for (const c of bytes) {
    if (c === 0xff) break;
    if (c >= 0xbb && c <= 0xd4) out += String.fromCharCode(65 + c - 0xbb);
    else if (c >= 0xd5 && c <= 0xee) out += String.fromCharCode(97 + c - 0xd5);
    else if (c >= 0xa1 && c <= 0xaa) out += String(c - 0xa1);
    else out += EXTRA[c] || '';
  }
  return out.trim();
}

function matches(rom, at, bytes) {
  for (let i = 0; i < bytes.length; i++) if (rom[at + i] !== bytes[i]) return false;
  return rom[at + bytes.length] === 0xff;
}

// La tabla de nombres se localiza por contenido: Bulbasaur es la especie 1 y
// Carnivine la 455. Con varios idiomas, el español va el último.
function findNameTable(rom) {
  const first = letters('Bulbasaur');
  const check = letters('Carnivine');
  let table = -1;
  for (let at = rom.indexOf(first[0]); at >= 0; at = rom.indexOf(first[0], at + 1)) {
    if (matches(rom, at, first) && matches(rom, at + 454 * NAME_SIZE, check)) table = at - NAME_SIZE;
  }
  return table;
}

export function createTeamReader(rom) {
  const title = String.fromCharCode(...rom.subarray(0xa0, 0xab));
  if (title !== 'PKM QUETZAL') return null;
  const table = findNameTable(rom);
  if (table < 0) return null;
  const species = (id) => decode(rom.subarray(table + id * NAME_SIZE, table + (id + 1) * NAME_SIZE));

  return function read(wram, iwram) {
    const count = wram[PARTY_COUNT];
    if (count < 1 || count > 6) return null;
    const view = new DataView(wram.buffer, wram.byteOffset + PARTY, count * MON_SIZE);
    const team = [];
    for (let i = 0; i < count; i++) {
      const base = i * MON_SIZE;
      const id = view.getUint16(base + 40, true);
      const level = view.getUint8(base + 88);
      const hp = view.getUint16(base + 35, true) & 0x3fff;
      const max = view.getUint16(base + 90, true);
      if (!id || id > 2000 || level < 1 || level > 100 || !max || max > 999 || hp > max) return null;
      const kind = species(id);
      const nick = decode(wram.subarray(PARTY + base + 8, PARTY + base + 18));
      // El primer número de cada Pokémon lo identifica aunque cambie de puesto.
      team.push({ id: view.getUint32(base, true), dex: id, name: nick || kind, species: kind, level, hp, max });
    }
    return { team, battle: (iwram[IN_BATTLE] & 2) !== 0, trainer: readTrainer(wram, iwram) };
  };
}
