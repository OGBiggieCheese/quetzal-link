// Envoltorio del motor WASM: de 1 a 4 consolas unidas por un cable virtual.
export const FPS = 59.7275;
export const WIDTH = 240;
export const HEIGHT = 160;

let module = null;

export async function loadEngine() {
  if (!module) module = await window.MgbaSplitScreenWasm();
  return module;
}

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
    this.M._mgs_hold_clock(ms);
  }

  hash() {
    return this.M._mgs_hash() >>> 0;
  }
}
