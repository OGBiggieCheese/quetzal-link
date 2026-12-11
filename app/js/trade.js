// Intercambio desde la web: mueve dos Pokémon entre la memoria de dos consolas,
// sin cable ni menús. Direcciones de Moemon Quetzal (ver team.js).
// El cambio queda en el juego abierto: cada uno tiene que guardar para conservarlo.

const PARTY_COUNT = 0x235c9;
const PARTY = 0x235cc;
const MON_SIZE = 104;
const HP = 35;
const MAIL = 89;             // 0xFF: no lleva carta
const CALLBACK = 0x2644;     // gMain.callback2, en la RAM interna
const OVERWORLD = 0x080c29fd; // valor mientras se camina por el mapa

const slotBytes = (engine, seat, slot) => engine.wram(seat).subarray(PARTY + slot * MON_SIZE, PARTY + (slot + 1) * MON_SIZE);
const idOf = (mon) => (mon[0] | (mon[1] << 8) | (mon[2] << 16) | (mon[3] << 24)) >>> 0;
const alive = (mon) => ((mon[HP] | (mon[HP + 1] << 8)) & 0x3fff) > 0;

function walking(engine, seat) {
  const ram = engine.iwram(seat);
  return ((ram[CALLBACK] | (ram[CALLBACK + 1] << 8) | (ram[CALLBACK + 2] << 16) | (ram[CALLBACK + 3] << 24)) >>> 0) === OVERWORLD;
}

// Busca en qué puesto está un Pokémon: puede haberse movido desde que se eligió.
export function findSlot(engine, seat, id) {
  const count = Math.min(engine.wram(seat)[PARTY_COUNT], 6);
  for (let slot = 0; slot < count; slot++) if (idOf(slotBytes(engine, seat, slot)) === id) return slot;
  return -1;
}

// Devuelve por qué no se puede hacer, o '' si se puede.
// a y b son { seat, slot, name }.
export function checkTrade(engine, a, b) {
  for (const { seat, slot, name } of [a, b]) {
    if (slot < 0) return `El Pokémon elegido ya no está en el equipo de ${name}`;
    if (!walking(engine, seat)) return `${name} tiene que estar caminando por el mapa, sin menús ni combates`;
    if (slotBytes(engine, seat, slot)[MAIL] !== 0xff) return `El Pokémon de ${name} lleva una carta: quítasela primero`;
  }
  for (const [mine, theirs] of [[a, b], [b, a]]) {
    const count = Math.min(engine.wram(mine.seat)[PARTY_COUNT], 6);
    const others = Array.from({ length: count }, (_, i) => i).filter((i) => i !== mine.slot);
    if (!alive(slotBytes(engine, theirs.seat, theirs.slot)) && !others.some((i) => alive(slotBytes(engine, mine.seat, i)))) {
      return `${mine.name} se quedaría sin ningún Pokémon en pie`;
    }
  }
  return '';
}

export function swapMons(engine, a, b) {
  const first = slotBytes(engine, a.seat, a.slot);
  const second = slotBytes(engine, b.seat, b.slot);
  const copy = first.slice();
  first.set(second);
  second.set(copy);
  // Cada consola registra lo que recibe y, si toca, lo evoluciona.
  runInGame(engine, a, speciesOf(second));
  runInGame(engine, b, speciesOf(first));
}

// ---- Donación: un Pokémon pasa al otro sin recibir nada a cambio ----

const partyCount = (engine, seat) => Math.min(engine.wram(seat)[PARTY_COUNT], 6);

// a es { seat, slot, name } (quien dona) y b es { seat, name } (quien recibe).
export function checkGift(engine, a, b) {
  if (a.slot < 0) return `El Pokémon elegido ya no está en el equipo de ${a.name}`;
  for (const { seat, name } of [a, b]) {
    if (!walking(engine, seat)) return `${name} tiene que estar caminando por el mapa, sin menús ni combates`;
  }
  if (slotBytes(engine, a.seat, a.slot)[MAIL] !== 0xff) return `El Pokémon de ${a.name} lleva una carta: quítasela primero`;
  const others = Array.from({ length: partyCount(engine, a.seat) }, (_, i) => i).filter((i) => i !== a.slot);
  if (!others.some((i) => alive(slotBytes(engine, a.seat, i)))) return `${a.name} se quedaría sin ningún Pokémon en pie`;
  const room = partyCount(engine, b.seat);
  if (room < 1 || room >= 6) return `${b.name} necesita un hueco libre en el equipo`;
  return '';
}

// ---- Sacrificio: un Pokémon desaparece del equipo para siempre ----

// Puestos que se pueden quitar: sin carta y dejando a otro en pie.
export function sacrificable(engine, seat) {
  const slots = Array.from({ length: partyCount(engine, seat) }, (_, i) => i);
  return slots.filter((slot) => slotBytes(engine, seat, slot)[MAIL] === 0xff
    && slots.some((i) => i !== slot && alive(slotBytes(engine, seat, i))));
}

// Los de detrás suben un puesto y el último queda vacío.
export function removeMon(engine, seat, slot) {
  const count = partyCount(engine, seat);
  engine.wram(seat).copyWithin(PARTY + slot * MON_SIZE, PARTY + (slot + 1) * MON_SIZE, PARTY + count * MON_SIZE);
  const last = slotBytes(engine, seat, count - 1);
  last.fill(0);
  last[MAIL] = 0xff;
  engine.wram(seat)[PARTY_COUNT] = count - 1;
}

export function giftMon(engine, a, b) {
  const slot = partyCount(engine, b.seat);
  const mon = slotBytes(engine, a.seat, a.slot).slice();
  slotBytes(engine, b.seat, slot).set(mon);
  engine.wram(b.seat)[PARTY_COUNT] = slot + 1;
  removeMon(engine, a.seat, a.slot);
  runInGame(engine, { seat: b.seat, slot }, 0);
}

// ---- Dinero desde la web ----

export const MONEY_AMOUNTS = [10000, 100000, 1000000];
const MONEY_TOP = 999999999;
const BLOCK1_PTR = 0x559c;   // en la RAM interna: dónde están los datos ahora
const BLOCK2_PTR = 0x55a0;
const MONEY = 0x918;         // en el bloque 1, cifrado con la clave del bloque 2
const MONEY_KEY = 0x2c;

export function checkMoney(engine, seat, name) {
  return walking(engine, seat) ? '' : `${name} tiene que estar caminando por el mapa, sin menús ni combates`;
}

export function addMoney(engine, seat, amount) {
  const wram = engine.wram(seat);
  const iwram = engine.iwram(seat);
  const inner = new DataView(iwram.buffer, iwram.byteOffset, iwram.byteLength);
  const memory = new DataView(wram.buffer, wram.byteOffset, wram.byteLength);
  const block1 = inner.getUint32(BLOCK1_PTR, true) - 0x02000000;
  const block2 = inner.getUint32(BLOCK2_PTR, true) - 0x02000000;
  if (block1 < 0 || block1 + MONEY + 4 > wram.length || block2 < 0 || block2 + MONEY_KEY + 4 > wram.length) return;
  const key = memory.getUint32(block2 + MONEY_KEY, true);
  const now = (memory.getUint32(block1 + MONEY, true) ^ key) >>> 0;
  if (now > MONEY_TOP) return; // no es dinero: mejor no tocar
  memory.setUint32(block1 + MONEY, (Math.max(0, Math.min(now + amount, MONEY_TOP)) ^ key) >>> 0, true);
}

// ---- Pokédex y evolución, con las funciones del propio juego ----

const SPECIES = 40;
const speciesOf = (mon) => mon[SPECIES] | (mon[SPECIES + 1] << 8);

const HELPER = 0x3ff00;      // trozo de RAM externa que el juego no usa
const GAME = {
  setCallback: 0x0800055d,       // SetMainCallback2
  overworld: 0x080c29fd,         // CB2_Overworld
  returnToField: 0x080c2f29,     // CB2_ReturnToField
  cleanup: 0x080c27a5,           // CleanupOverworldWindowsAndTilemaps
  getMonData: 0x0809eac5,
  nationalNumber: 0x080a278d,    // SpeciesToNationalPokedexNum
  pokedexFlag: 0x0811ccad,       // GetSetPokedexFlag (2: visto, 3: capturado)
  evolutionTarget: 0x080a1ad9,   // GetEvolutionTargetSpecies (modo 1: intercambio)
  evolutionScene: 0x081c7199,    // EvolutionScene
  afterEvolution: 0x03005958,   // gCB2_AfterEvolution
};

// Arma en código Thumb la función que el juego ejecutará como su siguiente paso.
// partner es la especie que se entregó (Karrablast y Shelmet la necesitan).
function helperCode(mon, slot, partner) {
  const code = [];
  const literals = [];
  const calls = [];
  const emit = (...words) => code.push(...words);
  const load = (reg, value) => { literals.push({ at: code.length, reg, value }); emit(0); };
  const call = (target) => { load(4, target); calls.push(code.length); emit(0, 0); };

  emit(0xb570);                             // push {r4-r6, lr}
  load(5, mon);
  emit(0x1c28, 0x210b, 0x2200);             // r0 = mon, r1 = especie, r2 = 0
  call(GAME.getMonData);
  call(GAME.nationalNumber);
  emit(0x1c06, 0x2102);                     // r6 = número, r1 = visto
  call(GAME.pokedexFlag);
  emit(0x1c30, 0x2103);                     // r0 = número, r1 = capturado
  call(GAME.pokedexFlag);
  emit(0x1c28, 0x2101, 0x2200);             // r0 = mon, r1 = por intercambio
  load(3, partner);
  call(GAME.evolutionTarget);
  emit(0x0400, 0x0c06, 0x2e00);             // r6 = a qué evoluciona; ¿ninguno?
  const skip = code.length;
  emit(0);
  call(GAME.cleanup);
  load(0, GAME.afterEvolution);
  load(1, GAME.returnToField);
  emit(0x6001);                             // al terminar, volver al mapa
  emit(0x1c28, 0x1c31, 0x2200, 0x2300 | slot);
  call(GAME.evolutionScene);                // sin poder cancelarla
  const done = code.length;
  emit(0);
  const none = code.length;
  load(0, GAME.overworld);
  call(GAME.setCallback);
  const end = code.length;
  emit(0xbc70, 0xbc01, 0x4700);             // pop {r4-r6}; volver
  const veneer = code.length;
  emit(0x4720);                             // bx r4

  code[skip] = 0xd000 | (none - skip - 2);  // beq
  code[done] = 0xe000 | (end - done - 2);   // b
  for (const at of calls) {                 // bl al trampolín
    const offset = (veneer - at - 2) * 2;
    code[at] = 0xf000 | ((offset >> 12) & 0x7ff);
    code[at + 1] = 0xf800 | ((offset >> 1) & 0x7ff);
  }
  if (code.length % 2) emit(0);
  for (const { at, reg, value } of literals) {
    const pc = (at * 2 + 4) & ~3;
    code[at] = 0x4800 | (reg << 8) | ((code.length * 2 - pc) / 4);
    code.push(value & 0xffff, value >>> 16);
  }
  return Uint8Array.from(code.flatMap((word) => [word & 0xff, word >> 8]));
}

function runInGame(engine, { seat, slot }, partner) {
  const bytes = helperCode(0x02000000 + PARTY + slot * MON_SIZE, slot, partner);
  engine.wram(seat).set(bytes, HELPER);
  const entry = 0x02000000 + HELPER + 1;
  engine.iwram(seat).set([entry & 0xff, (entry >> 8) & 0xff, (entry >> 16) & 0xff, entry >>> 24], CALLBACK);
}

// ---- Regalar un Pokémon nuevo, con la función que usa el propio juego ----

const SCRIPT_GIVE_MON = 0x08164eb9; // crea el Pokémon y lo pone en el equipo o la caja
const GIVE_RESULT = HELPER + 0x80;  // aquí deja dónde fue: 0 equipo, 1 caja, 2 sin sitio

function giveCode(species, level) {
  const literals = [species, SCRIPT_GIVE_MON, 0x02000000 + GIVE_RESULT, GAME.overworld, GAME.setCallback];
  const code = [
    0xb510, 0xb082,                 // push {r4, lr}; sub sp, #8
    0x20ff, 0x9000, 0x2000, 0x9001, // parámetros en la pila: 255 y 0
    0, 0x2100 | level, 0x2200, 0x2300, 0, 0, 0, // r0-r3 y llamada
    0, 0x7008,                      // guarda el resultado
    0, 0, 0, 0,                     // volver al mapa
    0xb002, 0xbc10, 0xbc01, 0x4700, // salir
    0x4720,                         // bx r4 (trampolín)
  ];
  const veneer = code.length - 1;
  const load = (at, reg, n) => { code[at] = 0x4800 | (reg << 8) | ((code.length * 2 + n * 4 - ((at * 2 + 4) & ~3)) / 4); };
  const call = (at) => {
    const offset = (veneer - at - 2) * 2;
    code[at] = 0xf000 | ((offset >> 12) & 0x7ff);
    code[at + 1] = 0xf800 | ((offset >> 1) & 0x7ff);
  };
  load(6, 0, 0); load(10, 4, 1); call(11);
  load(13, 1, 2);
  load(15, 0, 3); load(16, 4, 4); call(17);
  return Uint8Array.from([...code, ...literals.flatMap((v) => [v & 0xffff, v >>> 16])].flatMap((w) => [w & 0xff, w >> 8]));
}

// Solo se llama con el jugador caminando por el mapa.
export function giveMon(engine, seat, { species, level }) {
  engine.wram(seat).set(giveCode(species, level), HELPER);
  engine.wram(seat)[GIVE_RESULT] = 0xff;
  const entry = 0x02000000 + HELPER + 1;
  engine.iwram(seat).set([entry & 0xff, (entry >> 8) & 0xff, (entry >> 16) & 0xff, entry >>> 24], CALLBACK);
}

export const giveResult = (engine, seat) => engine.wram(seat)[GIVE_RESULT];
