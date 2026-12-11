// Lee de la memoria del juego el equipo de cada consola y si está en combate.
// Direcciones averiguadas en Moemon Quetzal español Alpha 9v1. En otra versión
// pueden no coincidir: si los datos no tienen sentido, no se muestra nada.

const PARTY_COUNT = 0x235c9;  // en la RAM externa (0x20235C9)
const PARTY = 0x235cc;
const MON_SIZE = 104;         // 100 en Esmeralda; Quetzal usa 104 y sin cifrar
const IN_BATTLE = 0x2640 + 0x439; // gMain.inBattle, en la RAM interna
const NAME_SIZE = 13;
const BATTLE_OUTCOME = 0x233a4; // gBattleOutcome, en la RAM externa
const CAUGHT = 7;               // se mantiene hasta que empieza otro combate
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

// Los Pokémon salvajes que andan por el mapa son objetos del juego. El número
// de su dibujo es la especie más 256, y los shiny llevan además 5000. El dibujo
// no dice si es radiante (el juego solo lo tiñe): se calcula, como hace el juego,
// con los datos del salvaje y la probabilidad elegida en los ajustes.
const OBJECTS = 0x38d10;      // 16 objetos de 36 bytes en la RAM externa
const OBJECT_SIZE = 0x24;
const WILD_FIRST = 190;       // identificadores que usan los salvajes
const WILD_LAST = 208;
const SHINY = 5000;
const WILD_DATA = 0x23aac;    // datos de los 6 salvajes del mapa, por identificador
const WILD_SLOTS = 6;
const RADIANT_OFF = 0x2bc;    // en el bloque 2: con el bit 3 no hay radiantes
const RADIANT_ODDS = 0x2be;   // en el bloque 2: opción de probabilidad
const RADIANT_LIMITS = [128, 4, 16, 128, 1024, 4096, 65536]; // sobre 65536

// Es radiante si lleva la marca y su número entra en la probabilidad actual.
function isRadiant(wram, iwram, slot) {
  const inner = new DataView(iwram.buffer, iwram.byteOffset, iwram.byteLength);
  const block2 = inner.getUint32(BLOCK2_PTR, true) - 0x02000000;
  if (block2 < 0 || block2 + RADIANT_ODDS >= wram.length || wram[block2 + RADIANT_OFF] & 8) return false;
  const at = WILD_DATA + slot * MON_SIZE;
  const roll = wram[at + 38] | (wram[at + 39] << 8);
  return (wram[at + 19] & 0x10) !== 0 && roll <= (RADIANT_LIMITS[wram[block2 + RADIANT_ODDS]] ?? 0);
}

const PLAYER = 255;
const COORDS = 16;            // casilla x e y dentro de cada objeto
const CALLBACK = 0x2644;      // gMain.callback2, en la RAM interna
const OVERWORLD = 0x080c29fd; // valor mientras se camina por el mapa

// Casilla del jugador, solo si el mapa está en pantalla (para la flecha).
function playerSpot(wram, iwram) {
  const callback = new DataView(iwram.buffer, iwram.byteOffset, iwram.byteLength).getUint32(CALLBACK, true);
  if (callback !== OVERWORLD) return null;
  for (let i = 0; i < 16; i++) {
    const at = OBJECTS + i * OBJECT_SIZE;
    if (wram[at] & 1 && wram[at + 8] === PLAYER) return spot(wram, at);
  }
  return null;
}

const spot = (wram, at) => [0, 2].map((o) => ((wram[at + COORDS + o] | (wram[at + COORDS + o + 1] << 8)) << 16) >> 16);

// Devuelve los salvajes del mapa que son shiny, radiantes o ambos.
function findRare(wram, iwram, species) {
  const found = [];
  const player = playerSpot(wram, iwram);
  for (let i = 0; i < 16; i++) {
    const at = OBJECTS + i * OBJECT_SIZE;
    const local = wram[at + 8];
    if (!(wram[at] & 1) || local < WILD_FIRST || local > WILD_LAST) continue;
    const graphic = wram[at + 4] | (wram[at + 5] << 8);
    const slot = local - WILD_FIRST;
    const radiant = slot < WILD_SLOTS && isRadiant(wram, iwram, slot);
    let base = graphic;
    const shiny = base >= SHINY && base < SHINY * 2;
    if (shiny) base -= SHINY;
    const number = base - 256;
    if ((!shiny && !radiant) || number < 1 || number > 1100) continue;
    // A partir de la novena generación la tabla de nombres va 308 puestos más allá.
    const dex = number > 905 ? number + 308 : number;
    const name = species(dex) || 'un Pokémon';
    // El número propio del salvaje distingue a dos iguales en el mismo sitio.
    const own = slot < WILD_SLOTS ? wram.subarray(WILD_DATA + slot * MON_SIZE, WILD_DATA + slot * MON_SIZE + 4).join('-') : '';
    const [x, y] = spot(wram, at);
    found.push({ key: `${wram[at + 10]}.${wram[at + 9]}.${local}.${graphic}.${own}`, dex, name, shiny, radiant, ...(player && { dx: x - player[0], dy: y - player[1] }) });
  }
  return found;
}

const letters = (text) =>Uint8Array.from(text, (c) =>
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

// Dónde está: el mapa cargado dice su zona, y la ROM tiene una tabla de nombres
// (8 bytes por zona; el primer campo lleva a los nombres, el español en segundo).
const SECTION = 0x38cb0 + 0x14; // zona del mapa actual, en la RAM externa
const PLACES = 0x1235cd0;       // tabla en la ROM
const PLACE_COUNT = 213;
const ACCENTS = { 0x02: 'Á', 0x06: 'É', 0x0e: 'Ó', 0x12: 'Ú', 0x14: 'Ñ', 0x17: 'á', 0x23: 'ó', 0x27: 'ú', 0x29: 'ñ', 0x5a: 'Í', 0x6f: 'í' };
const SMALL = ['de', 'del', 'la', 'las', 'los', 'y'];

function placeName(rom, section) {
  if (section >= PLACE_COUNT) return '';
  const view = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
  const pointer = (at) => {
    const value = view.getUint32(at, true) - 0x08000000;
    return value > 0 && value < rom.length - 32 ? value : -1;
  };
  const names = pointer(PLACES + section * 8);
  const text = names < 0 ? -1 : pointer(names + 4);
  if (text < 0) return '';
  let out = '';
  for (const c of rom.subarray(text, text + 28)) {
    if (c === 0xff) break;
    out += ACCENTS[c] || decode([c, 0xff]) || ' ';
  }
  // Vienen en mayúsculas: se pasan a «Ciudad Verde».
  return out.toLocaleLowerCase('es').split(' ').filter(Boolean)
    .map((word, i) => (i && SMALL.includes(word) ? word : word[0].toLocaleUpperCase('es') + word.slice(1))).join(' ');
}

// Tipos de cada especie: se localiza la tabla por los datos de Bulbasaur.
const SPECIES_SIZE = 36;
const BULBASAUR = [45, 49, 49, 45, 65, 65, 12, 3]; // base, y planta y veneno
const TYPE_LAST = 18;

function findTypeTable(rom) {
  for (let at = rom.indexOf(BULBASAUR[0]); at >= 0; at = rom.indexOf(BULBASAUR[0], at + 1)) {
    if (BULBASAUR.every((value, i) => rom[at + i] === value)) return at - SPECIES_SIZE;
  }
  return -1;
}

// El rival en combate. La lista está donde, fuera de combate, van los salvajes
// del mapa. Se toma el primero ya herido o, si no, el primero en pie.
function readFoe(rom, types, wram, species) {
  const view = new DataView(wram.buffer, wram.byteOffset + WILD_DATA, 6 * MON_SIZE);
  let first = null;
  for (let i = 0; i < 6; i++) {
    const base = i * MON_SIZE;
    const id = view.getUint16(base + 40, true);
    const hp = view.getUint16(base + 35, true) & 0x3fff;
    const max = view.getUint16(base + 90, true);
    if (!id || id > 2000 || !hp || !max || hp > max) continue;
    const type = types < 0 ? -1 : rom[types + id * SPECIES_SIZE + 6];
    const foe = { name: species(id) || 'un Pokémon', type: type <= TYPE_LAST ? type : -1 };
    if (hp < max) return foe;
    first ||= foe;
  }
  return first;
}

export function createTeamReader(rom) {
  const title = String.fromCharCode(...rom.subarray(0xa0, 0xab));
  if (title !== 'PKM QUETZAL') return null;
  const table = findNameTable(rom);
  if (table < 0) return null;
  const species = (id) => decode(rom.subarray(table + id * NAME_SIZE, table + (id + 1) * NAME_SIZE));
  const types = findTypeTable(rom);

  read.species = species;
  return read;

  function read(wram, iwram) {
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
    const battle = (iwram[IN_BATTLE] & 2) !== 0;
    return { team, battle, foe: battle ? readFoe(rom, types, wram, species) : null, place: placeName(rom, wram[SECTION]),caught: wram[BATTLE_OUTCOME] === CAUGHT, outcome: wram[BATTLE_OUTCOME], trainer: readTrainer(wram, iwram), rare: battle ? [] : findRare(wram, iwram, species) };
  }
}
