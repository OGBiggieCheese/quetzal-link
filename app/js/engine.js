// Envoltorio del motor WASM: de 1 a 4 consolas unidas por un cable virtual.
// Todos los equipos de una sala necesitan la misma: se sube con cada cambio que
// afecte a la emulación o a los mensajes.
export const PROTOCOL = 7;
export const FPS = 59.7275;
export const WIDTH = 240;
export const HEIGHT = 160;

// Un motor nuevo por partida: su memoria es fija y no aguanta arrancar tres
// consolas dos veces. El anterior lo libera el navegador.
export async function loadEngine() {
  const M = await window.MgbaSplitScreenWasm();
  // En PC se reservan los 512 MB de entrada: pedir y soltar un bloque grande
  // agranda la memoria del motor. En móvil crece solo cuando hace falta.
  if (window.matchMedia('(pointer: fine)').matches) {
    const block = M._malloc(RESERVE);
    if (block) M._free(block);
  }
  return M;
}
const RESERVE = 508 * 1024 * 1024;

export class Engine {
  constructor(M) {
    this.M = M;
    this.count = 0;
  }

  // Todos los equipos que llamen con los mismos datos arrancan en el mismo estado.
  // rtcMs es la hora local del anfitrión, expresada como si fuera UTC.
  start(count, rom, saves, rtcMs) {
    const M = this.M;
    M._mgs_quit();
    M._mgs_init(count);
    this.count = count;
    this.held = 0;
    const rc = this.withBytes(rom, (ptr) => M._mgs_load_rom(ptr, rom.length));
    if (rc !== 0) throw new Error(`La ROM no cargó (código ${rc})`);
    // El juego lee la hora con la zona horaria del navegador: la compensamos
    // para que todos vean la misma hora de reloj que el anfitrión.
    M._mgs_set_rtc(rtcMs + new Date(rtcMs).getTimezoneOffset() * 60000);
    for (let seat = 0; seat < count; seat++) {
      const save = saves[seat];
      const err = save && save.length
        ? this.withBytes(save, (ptr) => M._mgs_load_save(seat, ptr, save.length))
        : M._mgs_load_save(seat, 0, 0);
      if (err !== 0) throw new Error(`La partida del jugador ${seat + 1} no cargó`);
    }
    M._mgs_reset_all();
    this.setCable(new Array(count).fill(0));
  }

  // Arranca desde una foto de la partida (snapshot). Todos los que la carguen
  // así quedan idénticos. Una consola sin estado (recién llegada) empieza de cero.
  boot(rom, { parts, groups, held, rtc }) {
    this.start(parts.length, rom, parts.map((p) => p.save), rtc);
    this.holdClock(held);
    this.groups = groups.slice();
    this.restore(parts);
  }

  withBytes(bytes, fn) {
    const ptr = this.M._malloc(bytes.length);
    if (!ptr) throw new Error('Sin memoria');
    this.M.HEAPU8.set(bytes, ptr);
    try {
      return fn(ptr);
    } finally {
      this.M._free(ptr);
    }
  }

  setCable(groups) {
    this.groups = groups.slice();
    const g = [0, 1, 2, 3].map((i) => (i < groups.length ? groups[i] : -1));
    this.M._mgs_set_cable(...g);
  }

  runFrame(keys) {
    for (let i = 0; i < this.count; i++) this.M._mgs_set_keys(i, keys[i] || 0);
    this.M._mgs_run_frame();
  }

  // Vista viva sobre la memoria del motor: usarla antes del siguiente fotograma.
  video(seat) {
    const ptr = this.M._mgs_get_video(seat);
    return this.M.HEAPU8.subarray(ptr, ptr + WIDTH * HEIGHT * 4);
  }

  // Audio pendiente de una consola: estéreo intercalado de 16 bits.
  audio(seat) {
    const ptr = this.M._mgs_player_audio(seat);
    const frames = this.M._mgs_audio_frames();
    return this.M.HEAP16.slice(ptr >> 1, (ptr >> 1) + frames * 2);
  }

  // Frecuencia de muestreo de esa consola.
  audioRate(seat) {
    return this.M._mgs_player_rate(seat);
  }

  exportSave(seat) {
    const size = this.M._mgs_export_save(seat);
    if (!size) return null;
    const ptr = this.M._mgs_save_ptr();
    return this.M.HEAPU8.slice(ptr, ptr + size);
  }

  // Vistas de solo lectura de la RAM de una consola.
  wram(seat) {
    const ptr = this.M._mgs_wram(seat);
    return this.M.HEAPU8.subarray(ptr, ptr + 0x40000);
  }

  iwram(seat) {
    const ptr = this.M._mgs_iwram(seat);
    return this.M.HEAPU8.subarray(ptr, ptr + 0x8000);
  }

  holdClock(ms) {
    this.held += ms;
    this.M._mgs_hold_clock(ms);
  }

  // Todo lo que hace falta para seguir la partida en otro navegador.
  snapshot() {
    const M = this.M;
    const copy = (ptr, size) => M.HEAPU8.slice(ptr, ptr + size);
    return Array.from({ length: this.count }, (_, seat) => {
      const save = this.exportSave(seat) || new Uint8Array(0);
      const size = M._mgs_save_state(seat);
      if (!size) throw new Error('No se pudo copiar la partida');
      const state = copy(M._mgs_state_ptr(), size);
      const length = M._mgs_save_link(seat);
      return { save, state, link: copy(M._mgs_link_ptr(), length) };
    });
  }

  // Quien ya jugaba y quien vuelve cargan igual, y así siguen idénticos.
  // El orden importa: soltar el cable, reiniciar, cargar y volver a conectar.
  restore(parts) {
    const M = this.M;
    const load = (bytes, fn) => {
      if (this.withBytes(bytes, fn) !== 0) throw new Error('No se pudo cargar la partida');
    };
    M._mgs_set_cable(-1, -1, -1, -1);
    M._mgs_reset_all();
    parts.forEach(({ state }, seat) => {
      if (state.length) load(state, (ptr) => M._mgs_load_state_bytes(seat, ptr, state.length));
    });
    this.setCable(this.groups);
    // El estado del cable solo se repone si en ese cable había una conexión ya
    // establecida. Reponerlo sin ella dejaba el cable inservible: al reconectar,
    // el coop esperaba para siempre. Solo con el enlace establecido el líder
    // activa la interrupción del temporizador 3 (bit 6 de IE, byte 0x600 del estado).
    const inUse = (group) => parts.some(({ state }, seat) => this.groups[seat] === group && state[0x600] & 0x40);
    parts.forEach(({ link }, seat) => {
      if (link.length && inUse(this.groups[seat])) load(link, (ptr) => M._mgs_load_link(seat, ptr, link.length));
    });
  }

  hash() {
    return this.M._mgs_hash() >>> 0;
  }
}
