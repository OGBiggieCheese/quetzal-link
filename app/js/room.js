// Salas. El que crea la sala es el centro: los demás solo hablan con él.
//
// Modo "inputs" (A): todos emulan todo. El anfitrión decide las teclas de cada
// fotograma y las reparte; los demás las ejecutan igual.
// Modo "video" (B): solo emula el anfitrión y envía imagen y sonido.
//
// Lo urgente (teclas, fotogramas, imagen, sonido) va por el canal rápido de
// net.js; lo que no puede perderse (partidas, chat, cable) por el de PeerJS.
import { Engine, FPS, PROTOCOL, loadEngine } from './engine.js';
import { startTicker, FrameEncoder } from './media.js';
import { readKeys } from './input.js';
import { sameBytes, isBlank, fingerprint, saveNumber } from './store.js';
import * as net from './net.js';
import { createTeamReader } from './team.js';
import { createChallenge } from './challenge.js';
import { BETS, spinSlots, spinRoulette, rouletteChoice, newRacers, RACE_BETS_MS, RACE_RUN_MS, RACE_PAYS, dealHand, playHand, handView, DUEL_MS, FIGHT_BETS_MS, FIGHT_PAYS, fightResult, POKE_PRICE, POKE_SPIN_MS, POKE_LAST, DOOM_MIN, DOOM_MAX } from './casino.js';
import { findSlot, checkTrade, swapMons, checkGift, giftMon, checkMoney, addMoney, MONEY_AMOUNTS, giveMon, giveResult, sacrificable, removeMon } from './trade.js';

const PREFIX = 'quetzal-link-2-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_SEATS = 4;
const MAX_VIEWERS = 4;       // espectadores: miran sin juego ni partida
const VIEW_EVERY = 2;        // fotogramas entre imágenes para ellos (modo A)
const MAX_SAVE = 200000;
const MAX_ROM = 32 * 1024 * 1024;
const ROM_CHUNK = 16 * 1024;  // pequeño: en redes lentas se nota que sigue llegando
const ROM_SILENCE_MS = 30000;
const FRAME_MS = 1000 / FPS;
const HASH_EVERY = 180;
const SAVE_EVERY_MS = 1500;
const SESSION_EVERY_MS = 10000; // foto de la partida por si el anfitrión recarga
const HISTORY = 18000;       // fotogramas que se pueden reenviar (5 minutos)
const PER_PACKET = 100;
const LOAD_TIMEOUT_MS = 60000;
const SILENCE_MS = 8000;     // sin noticias: el invitado reconecta (en B, además se libera su plaza)
const RETRIES = 200;         // unos 15 minutos: da tiempo a que el anfitrión reabra
const THUMB_EVERY = 8;
// Velocidad x2 y x4 (x1 no pasa por nada de esto).
const LOAD = 0.85;           // parte del tiempo que un equipo puede dedicar a emular
const PACE_EVERY_MS = 500;   // cada cuánto un invitado informa y el anfitrión ajusta
const PACE_STALE_MS = 2000;  // informe más viejo que esto: no cuenta
const BEHIND_LIMIT = 40;     // fotogramas pendientes: ese equipo no está llegando
const FAST_CUSHION = 8;      // fotogramas de reserva del invitado contra la red

const randomCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % ALPHABET.length]).join('');

const toBytes = (data) => (data ? new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data) : null);

const gzip = async (bytes, Stream = CompressionStream) =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new Stream('gzip'))).arrayBuffer());
const gunzip = (data) => gzip(toBytes(data), DecompressionStream);

const oldPage = (mine, host) => `Tenéis versiones distintas de la página (tú ${mine ?? '?'}, anfitrión ${host ?? '?'}). `
  + 'En ≡, tocad «Actualizar página».';

const cleanName = (name) => String(name || '').trim().slice(0, 16) || 'Jugador';

function openPeer(id) {
  return new Promise((resolve, reject) => {
    if (!window.Peer) {
      reject(new Error('No se pudo cargar la librería de conexión. Revisa tu internet.'));
      return;
    }
    const peer = id ? new window.Peer(id) : new window.Peer();
    const timer = setTimeout(() => reject(new Error('El servidor de salas no responde')), 12000);
    peer.on('open', () => { clearTimeout(timer); resolve(peer); });
    peer.on('error', (err) => {
      clearTimeout(timer);
      if (!peer.open) peer.destroy();
      reject(err);
    });
  });
}

const send = (conn, message) => {
  if (conn?.open) conn.send(message);
};

// Base común: estado visible de la sala y guardado de la partida propia.
class Room {
  // ui: { lobby, start, frame, image, audio, cable, chat, ask, status, stats, save, friendSave, teams, rom, sending, pings, session, askJoin, trade, traded, paid, challenge, casino }
  constructor({ ui, name, save }) {
    this.ui = ui;
    this.name = cleanName(name);
    this.mySave = save;
    this.lastSave = save;
    this.mode = 'inputs';
    this.seat = 0;
    this.names = [this.name];
    this.groups = [0];
    this.started = false;
    this.engine = null;
    this.stopTicker = null;
    this.frames = 0;
    this.statsAt = 0;
    this.statsFrames = 0;
    this.savedAt = 0;
    this.closed = false;
  }

  countFrame(now, extra) {
    if (now - this.statsAt < 1000) return;
    const fps = Math.round(((this.frames - this.statsFrames) * 1000) / (now - this.statsAt));
    this.statsAt = now;
    this.statsFrames = this.frames;
    this.ui.stats({ fps, ...extra });
  }

  // Solo se guarda si el juego escribió algo distinto de lo que se cargó, y
  // cuando dos lecturas seguidas coinciden: así no se copia a medio escribir.
  keepSave(bytes, now = false) {
    if (!bytes || isBlank(bytes) || sameBytes(bytes, this.lastSave)) return false;
    if (!now && !sameBytes(bytes, this.pendingSave)) {
      this.pendingSave = bytes;
      return false;
    }
    this.lastSave = bytes;
    this.mySave = bytes;
    this.ui.save(bytes);
    return true;
  }

  // La consola arranca con la partida que tiene la sala, que puede no ser la
  // guardada en este equipo. Solo se copia aquí si es más nueva; si no, la de
  // este equipo se conserva hasta que se guarde dentro del juego.
  adoptSave(consoleSave) {
    const mine = this.mySave;
    this.lastSave = consoleSave;
    this.pendingSave = null;
    if (!consoleSave || isBlank(consoleSave) || sameBytes(consoleSave, mine)) return;
    if (saveNumber(consoleSave) > saveNumber(mine)) {
      this.mySave = consoleSave;
      this.ui.save(consoleSave);
    } else {
      this.ui.chat({ from: 'Sala', text: 'La partida de esta sala no es la más nueva de tu equipo: la tuya se conserva hasta que guardes dentro del juego.' });
    }
  }

  // Un fotograma idéntico en todos los equipos que emulan.
  step({ keys, speed, cable, resync, trade, money }) {
    if (resync && this.frames + 1 !== this.skipResync) {
      const parts = this.engine.snapshot();
      this.snapshotTaken = { parts, groups: this.engine.groups.slice(), held: this.engine.held };
      this.engine.restore(parts);
    }
    if (cable) this.engine.setCable(cable);
    if (trade) (trade.gift ? giftMon : swapMons)(this.engine, trade.a, trade.b);
    if (money) {
      if (money.kill !== undefined) removeMon(this.engine, money.seat, money.kill);
      addMoney(this.engine, money.seat, money.mon ? -POKE_PRICE : money.delta);
      if (money.mon) giveMon(this.engine, money.seat, money.mon);
    }
    const before = performance.now();
    this.engine.runFrame(keys);
    const took = performance.now() - before;
    this.cost = this.cost ? this.cost * 0.97 + took * 0.03 : took;
    // Al acelerar, el reloj del cartucho sigue avanzando a tiempo real.
    if (speed > 1) this.engine.holdClock(Math.round(FRAME_MS * (1 - 1 / speed)));
    this.frames++;
  }

  // Velocidad máxima que este equipo puede emular sin ahogarse.
  capacity() {
    return this.cost ? (LOAD * FRAME_MS) / this.cost : 1;
  }

  // El sonido se reproduce tan rápido como va el juego.
  playRate(seat, tempo) {
    return Math.round(this.engine.audioRate(seat) * tempo);
  }

  // Copia inmediata, para antes de salir.
  flush() {}

  close() {
    this.closed = true;
    this.stopTicker?.();
    this.stopTicker = null;
    this.peer?.destroy();
  }
}

export class HostRoom extends Room {
  constructor(options) {
    super(options);
    this.mode = options.mode;
    this.rom = options.rom;
    this.romHash = options.romHash;
    this.romName = options.romName;
    this.shareRom = Boolean(options.shareRom);
    this.sending = new Map();   // token -> { conn, seenAt } de quien aún recibe el juego
    this.reopen = options.reopen || null; // código de una sala anterior
    this.guests = [];
    this.keys = [0, 0, 0, 0];
    this.queues = [[], [], [], []];
    this.cableChange = null;
    this.speedIndex = 0;
    this.tempo = 1;             // velocidad real, la que aguantan todos
    this.pacedAt = 0;
    this.limitedBy = '';
    this.accumulator = 0;
    this.last = 0;
    this.history = new Array(HISTORY);
    this.encoders = [];
    this.sequence = 0;
    this.thumbFrame = 0;
    this.pendingAsk = null;
    this.rejoining = [];        // vuelven tras recargar y esperan la partida
    this.session = options.session || null; // foto de una partida para continuarla
    this.sessionAt = 0;
    this.floor = 0;             // antes de este fotograma no se puede reanudar con historial
    this.waiting = null;        // quien pide entrar con la partida empezada
    this.building = false;
    this.viewers = [];
    this.viewFrame = 0;
  }

  async open() {
    this.code = this.reopen || randomCode();
    // Las consolas se preparan antes de abrir la puerta.
    if (this.session) await this.loadSession(this.session);
    // Tras un cierre brusco, el servidor tarda un poco en liberar el código.
    for (let attempt = 0; ; attempt++) {
      try {
        this.peer = await openPeer(PREFIX + this.code);
        break;
      } catch (err) {
        if (!this.reopen || err.type !== 'unavailable-id' || attempt >= 30) throw err;
        this.ui.status('Esperando a que se libere el código…');
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
    this.ui.status('');
    this.peer.on('connection', (conn) => {
      let link = null;
      conn.on('open', () => {
        link = net.openLink(conn, (bytes) => this.onPacket(conn, bytes));
        const guest = this.find(conn) || this.viewers.find((v) => v.conn === conn);
        if (guest) guest.link = link;
      });
      conn.on('data', (message) => this.onMessage(conn, message, link));
      conn.on('close', () => this.onLeave(conn));
      conn.on('error', () => this.onLeave(conn));
    });
    this.peer.on('disconnected', () => { if (!this.closed) this.peer.reconnect(); });
    if (this.session) {
      this.ui.start({ seat: 0, names: this.names, mode: this.mode, groups: this.groups, host: true });
      this.runWhenReady();
      this.say('Sala', 'Partida recuperada. Los demás entran con el mismo código y nombre.');
    } else {
      this.publishLobby();
    }
    this.pingBoard = setInterval(() => this.publishPings(), 2000);
  }

  // Cada invitado mide su ping contra el anfitrión y aquí se reparte la tabla,
  // por asiento (el anfitrión no tiene; -1 es sin conexión).
  publishPings() {
    const pings = [null, ...this.guests.map((g) => (g.gone ? -1 : g.ping ?? null))];
    this.broadcast({ t: 'pings', pings });
    this.ui.pings(pings);
  }

  // Deja la sala como estaba al hacer la foto; los invitados vuelven por su nombre.
  async loadSession(session) {
    this.ui.status('Recuperando la partida…');
    this.mode = session.mode;
    this.names = session.names;
    this.name = session.names[0];
    this.rtc = session.rtc;
    this.groups = session.groups;
    this.engine = new Engine(await loadEngine());
    this.engine.boot(this.rom, session);
    this.readTeam = createTeamReader(this.rom);
    this.teamsSent = '';
    this.saves = session.parts.map((p) => p.save);
    this.adoptSave(this.engine.exportSave(0));
    this.encoders = this.names.map(() => new FrameEncoder());
    this.frames = this.statsFrames = this.floor = session.frame;
    this.guests = this.names.slice(1).map((name, i) => this.newGuest({ name, save: this.saves[i + 1], seat: i + 1, gone: true }));
    this.started = true;
    this.ui.status('');
  }

  newGuest(fields) {
    return { conn: null, link: null, token: null, view: fields.seat, ready: false, gone: false, ack: 0, keyId: 0, seenAt: 0, ...fields };
  }

  // Foto completa de la partida, para continuarla si esta página se recarga.
  persist() {
    if (!this.running || this.closed) return;
    this.sessionAt = performance.now();
    let parts;
    try {
      parts = this.engine.snapshot();
    } catch (_) {
      return; // se intentará en la siguiente
    }
    this.ui.session({
      code: this.code, mode: this.mode, names: this.names, romHash: this.romHash, rtc: this.rtc,
      groups: this.engine.groups.slice(), held: this.engine.held, frame: this.frames, parts, at: Date.now(),
    });
  }

  find(conn) {
    return this.guests.find((g) => g.conn === conn);
  }

  broadcast(message) {
    for (const g of this.guests) if (!g.gone) send(g.conn, message);
    for (const v of this.viewers) send(v.conn, message);
  }

  publishLobby() {
    this.names = [this.name, ...this.guests.map((g) => g.name)];
    const message = { t: 'lobby', v: PROTOCOL, mode: this.mode, names: this.names };
    this.broadcast(message);
    this.ui.lobby({ ...message, code: this.code, host: true });
  }

  reject(conn, reason) {
    send(conn, { t: 'error', message: reason });
    setTimeout(() => conn.close(), 500);
  }

  onPacket(conn, bytes) {
    const guest = this.find(conn);
    if (!guest || guest.gone || bytes[0] !== net.KEYS) return;
    const data = net.unpackKeys(bytes);
    if (!data) return;
    guest.seenAt = performance.now();
    guest.ack = Math.max(guest.ack, data.ack);
    const fresh = Math.min(data.newestId - guest.keyId, data.changes.length);
    if (fresh <= 0) return;
    guest.keyId = data.newestId;
    const queue = this.queues[guest.seat];
    queue.push(...data.changes.slice(-fresh));
    if (queue.length > 4) queue.splice(0, queue.length - 4);
  }

  onMessage(conn, message, link) {
    if (!message || typeof message !== 'object') return;
    if (message.t === 'join') {
      if (message.spectator) this.onSpectate(conn, message, link);
      else this.onJoin(conn, message, link);
      return;
    }
    if (message.t === 'bin') {
      this.onPacket(conn, toBytes(message.d));
      return;
    }
    for (const e of this.sending.values()) {
      if (e.conn !== conn) continue;
      e.seenAt = performance.now();
      if (message.t === 'ping') send(conn, { t: 'pong', at: message.at });
    }
    if (this.waiting?.conn === conn && message.t === 'ping') send(conn, { t: 'pong', at: message.at });
    // Un espectador solo puede mirar y escribir en el chat.
    const viewer = this.viewers.find((v) => v.conn === conn);
    if (viewer) {
      if (message.t === 'ping') send(conn, { t: 'pong', at: message.at });
      else if (message.t === 'view') viewer.view = Math.max(0, Math.min(this.names.length - 1, message.seat | 0));
      else if (message.t === 'chat') this.say(viewer.name, message.text);
      return;
    }
    const guest = this.find(conn);
    if (!guest) return;
    guest.seenAt = performance.now();
    switch (message.t) {
      case 'ready':
        guest.ready = true;
        // Tardó tanto que se le dio por perdido: sigue desde donde arrancó.
        if (guest.gone) {
          guest.gone = false;
          this.say('Sala', `${guest.name} volvió`);
        }
        this.runWhenReady();
        break;
      case 'failed':
        this.say('Sala', `${guest.name} no pudo cargar el juego`);
        this.onLeave(conn);
        break;
      case 'view':
        guest.view = message.seat | 0;
        break;
      case 'pace':
        guest.capacity = Number(message.capacity) || 1;
        guest.behind = message.behind | 0;
        guest.pacedAt = performance.now();
        break;
      case 'ping':
        if (Number.isFinite(message.rtt)) guest.ping = message.rtt;
        send(conn, { t: 'pong', at: message.at });
        break;
      case 'chat':
        this.say(guest.name, message.text);
        break;
      case 'link':
        this.onLinkRequest(guest.seat, message);
        break;
      case 'trade':
        this.onTrade(guest.seat, message);
        break;
      case 'challenge':
        this.challenge(message.action);
        break;
      case 'bet':
        this.onBet(guest.seat, message.request);
        break;
      default:
        break;
    }
  }

  // Mirar sin jugar: recibe imagen y sonido, como en el modo vídeo.
  onSpectate(conn, message, link) {
    if (message.v !== PROTOCOL) {
      this.reject(conn, oldPage(message.v, PROTOCOL));
      return;
    }
    const again = this.viewers.find((v) => v.token === message.token);
    this.viewers = this.viewers.filter((v) => v !== again);
    if (again && again.conn !== conn) again.conn.close();
    if (this.viewers.length >= MAX_VIEWERS) {
      this.reject(conn, 'Ya hay demasiada gente mirando');
      return;
    }
    const viewer = { conn, link, token: message.token, name: cleanName(message.name), view: 0, chunks: [] };
    this.viewers.push(viewer);
    if (!this.started) {
      this.publishLobby();
      return;
    }
    send(conn, this.viewerStart());
    this.teamsSent = '';
    if (!again) this.say('Sala', `${viewer.name} está mirando la partida`);
  }

  viewerStart() {
    return { t: 'start', v: PROTOCOL, mode: 'video', seat: -1, names: this.names, groups: this.groups };
  }

  // Solo antes de empezar y si el anfitrión lo permitió: va directo, sin servidores.
  // Si el invitado se reconecta, sigue desde el byte `from`.
  async sendRom(conn, token, from) {
    const old = this.sending.get(token);
    if (old?.conn === conn) return;
    old?.conn.close();
    const entry = { conn, seenAt: performance.now() };
    this.sending.set(token, entry);
    this.ui.sending(this.sending.size);
    // Quien deja de dar señales no puede dejar bloqueado el botón de empezar.
    this.sweeper ||= setInterval(() => {
      for (const e of this.sending.values()) {
        if (performance.now() - e.seenAt <= ROM_SILENCE_MS) continue;
        this.sent(e.conn);
        e.conn.close();
      }
    }, 5000);
    const total = this.rom.length;
    send(conn, { t: 'rom', name: this.romName, hash: this.romHash, size: total, from });
    const channel = conn.dataChannel;
    channel.bufferedAmountLowThreshold = 64 * 1024;
    for (let at = from; at < total && this.sending.get(token) === entry && conn.open && !this.closed; at += ROM_CHUNK) {
      // Sin llenar la cola de envío. Manda el aviso del canal; el temporizador
      // es solo un respaldo, porque el navegador los frena en segundo plano.
      while (channel.bufferedAmount > 256 * 1024 && channel.readyState === 'open') {
        await new Promise((resolve) => {
          channel.addEventListener('bufferedamountlow', resolve, { once: true });
          setTimeout(resolve, 2000);
        });
      }
      send(conn, { t: 'rom-part', at, data: this.rom.slice(at, at + ROM_CHUNK).buffer });
    }
  }

  sent(conn) {
    for (const [token, e] of this.sending) {
      if (e.conn !== conn) continue;
      this.sending.delete(token);
      this.ui.sending(this.sending.size);
    }
  }

  onJoin(conn, message, link) {
    if (message.v !== PROTOCOL) {
      this.reject(conn, oldPage(message.v, PROTOCOL));
      return;
    }
    const name = cleanName(message.name);
    const save = toBytes(message.save);
    if (save && save.length > MAX_SAVE) {
      this.reject(conn, 'La partida enviada es demasiado grande');
      return;
    }
    if (this.mode === 'inputs' && message.romHash !== this.romHash) {
      if (this.shareRom && this.guests.length < MAX_SEATS - 1) {
        const got = message.romGot?.hash === this.romHash ? message.romGot.got : 0;
        const from = Number.isInteger(got) && got > 0 && got < this.rom.length ? got : 0;
        this.sendRom(conn, String(message.token || conn.peer), from);
        return;
      }
      this.reject(conn, 'Necesitas la misma ROM que el anfitrión, o que él active «Enviar mi juego»');
      return;
    }
    this.sent(conn);
    if (this.building) return; // volverá a pedirlo en unos segundos
    if (this.started && this.mode === 'inputs') {
      this.onResume(conn, message, link);
      return;
    }
    if (this.started) {
      // En el modo vídeo se puede volver a entrar: la consola sigue encendida.
      const old = this.guests.find((g) => g.gone && g.name === name);
      if (!old) {
        if (this.guests.some((g) => g.name === name)) {
          send(conn, { t: 'error', message: 'Ese nombre sigue conectado', retry: true });
          setTimeout(() => conn.close(), 500);
        } else {
          this.onLateJoin(conn, message, link);
        }
        return;
      }
      Object.assign(old, { conn, link, gone: false, saveSent: null, keyId: 0, seenAt: performance.now() });
      send(conn, this.startMessage(old));
      this.teamsSent = '';
      this.say('Sala', `${name} volvió`);
      return;
    }
    if (this.guests.length >= MAX_SEATS - 1) {
      this.reject(conn, 'La sala está llena');
      return;
    }
    if (this.guests.some((g) => g.name === name) || name === this.name) {
      this.reject(conn, 'Ya hay alguien con ese nombre');
      return;
    }
    const seat = this.guests.length + 1;
    this.guests.push({ conn, link, name, save, seat, token: message.token, view: seat, ready: false, gone: false, ack: 0, keyId: 0, seenAt: 0 });
    this.publishLobby();
  }

  // Modo A: el invitado que perdió la conexión conserva sus consolas. Dice por
  // qué fotograma iba y se le reenvía el resto desde el historial.
  onResume(conn, message, link) {
    const guest = this.guests.find((g) => g.token && g.token === message.token);
    const have = message.have;
    if (!guest || !Number.isInteger(have) || have < this.floor || have > this.frames) {
      this.onRejoin(conn, message, link);
      return;
    }
    if (this.frames - have >= HISTORY - PER_PACKET) {
      this.reject(conn, 'Estuviste demasiado tiempo fuera. Guardad y cread una sala nueva.');
      return;
    }
    // Puede volver antes de que aquí se note que la conexión vieja había caído.
    const old = guest.conn;
    Object.assign(guest, { conn, link, gone: false, ready: true, ack: have, keyId: 0, seenAt: performance.now() });
    if (old !== conn) old.close();
    this.queues[guest.seat] = [];
    this.keys[guest.seat] = 0;
    send(conn, { t: 'resume', groups: this.groups });
    this.teamsSent = '';
    this.say('Sala', `${guest.name} volvió`);
    this.runWhenReady();
  }

  // Modo A tras recargar o cerrar la página: recupera su plaza por el nombre y
  // recibe la partida tal como está.
  onRejoin(conn, message, link) {
    const name = cleanName(message.name);
    const guest = this.guests.find((g) => g.name === name);
    const now = performance.now();
    if (!this.running) {
      send(conn, { t: 'error', message: 'La sala aún está cargando. Prueba en unos segundos.', retry: true });
      setTimeout(() => conn.close(), 500);
      return;
    }
    if (!guest) {
      this.onLateJoin(conn, message, link);
      return;
    }
    if (!guest.gone && guest.token !== message.token && now - guest.seenAt < 3000) {
      this.reject(conn, 'Ese nombre sigue conectado. Espera unos segundos y vuelve a entrar.');
      return;
    }
    const old = guest.conn;
    Object.assign(guest, { conn, link, token: message.token, gone: false, ready: false, keyId: 0, seenAt: now });
    if (old !== conn) old?.close();
    this.queues[guest.seat] = [];
    this.keys[guest.seat] = 0;
    send(conn, { t: 'resyncing' });
    this.rejoining.push(guest);
    this.say('Sala', `${guest.name} volvió`);
  }

  // Alguien nuevo con la partida en marcha: decide el anfitrión.
  onLateJoin(conn, message, link) {
    const name = cleanName(message.name);
    if (name === this.name) {
      this.reject(conn, 'Ya hay alguien con ese nombre');
      return;
    }
    if (this.guests.length >= MAX_SEATS - 1) {
      this.reject(conn, 'La sala está llena. Para volver, entra con el mismo nombre que tenías.');
      return;
    }
    if (this.waiting && this.waiting.name !== name && this.waiting.conn.open) {
      send(conn, { t: 'error', message: 'Otra persona está esperando entrar. Prueba en un momento.', retry: true });
      setTimeout(() => conn.close(), 500);
      return;
    }
    const asked = this.waiting?.name === name;
    this.waiting = { conn, link, name, save: toBytes(message.save), token: message.token };
    send(conn, { t: 'waiting' });
    if (asked) return;
    this.ui.askJoin(name, () => this.addPlayer(), () => {
      if (this.waiting) this.reject(this.waiting.conn, 'El anfitrión no te dejó entrar ahora');
      this.waiting = null;
    });
  }

  // El motor tiene un número fijo de consolas: se arma otro con una más, se
  // cargan las que ya jugaban y todos arrancan desde esa misma foto.
  async addPlayer() {
    const join = this.waiting;
    this.waiting = null;
    if (!join?.conn.open || !this.running || this.building || this.guests.length >= MAX_SEATS - 1) return;
    this.building = true;
    this.running = false;
    this.stopTicker?.();
    this.stopTicker = null;
    this.ui.status(`Entrando ${join.name}…`);
    const seat = this.guests.length + 1;
    const names = [...this.names, join.name];
    const empty = new Uint8Array(0);
    let photo;
    let plugged;
    try {
      const parts = this.engine.snapshot();
      // Se enchufa solo si estaban todos juntos y nadie tiene el enlace abierto
      // (bit 7 de IE, byte 0x600 del estado). Si no, no se toca el cable en uso.
      plugged = this.engine.groups.every((g) => g === 0) && !parts.some((p) => p.state[0x600] & 0x80);
      photo = {
        parts: [...parts, { save: join.save || empty, state: empty, link: empty }],
        groups: [...this.engine.groups, plugged ? 0 : -1],
        held: this.engine.held,
        rtc: this.rtc,
      };
      const engine = new Engine(await loadEngine());
      engine.boot(this.rom, photo);
      this.engine = engine;
    } catch (_) {
      this.reject(join.conn, 'No se pudo añadir otra consola');
      this.building = false;
      this.started = true;
      this.runWhenReady();
      return;
    }
    this.names = names;
    this.groups = photo.groups;
    this.saves = photo.parts.map((p) => p.save);
    this.encoders.push(new FrameEncoder());
    this.guests.push(this.newGuest({ conn: join.conn, link: join.link, token: join.token, name: join.name, save: join.save, seat }));
    this.floor = this.frames;
    this.speedIndex = 0;
    this.cableChange = null;
    this.pendingAsk = null;
    this.rejoining = [];
    this.teamsSent = '';
    this.queues = [[], [], [], []];
    this.keys = [0, 0, 0, 0];
    if (join.save && !isBlank(join.save)) this.ui.friendSave(join.name, join.save);
    const present = this.guests.filter((g) => !g.gone);
    present.forEach((g) => Object.assign(g, { ready: this.mode === 'video', ack: this.frames, keyId: 0, saveSent: null, seenAt: performance.now() }));
    if (this.mode === 'video') present.forEach((g) => send(g.conn, this.startMessage(g)));
    else await this.sendState(present, photo, this.frames);
    for (const v of this.viewers) send(v.conn, this.viewerStart());
    this.ui.start({ seat: 0, names: this.names, mode: this.mode, groups: this.groups, host: true });
    this.building = false;
    this.say('Sala', plugged
      ? `${join.name} se unió y ya está en el cable.`
      : `${join.name} se unió SIN CABLE porque estaba en uso. Al terminar, pulsen «Conectar a todos».`);
    this.ui.status('Esperando a que carguen los demás…');
    this.loadTimer = setTimeout(() => {
      for (const g of this.guests) if (!g.ready) this.onLeave(g.conn);
    }, LOAD_TIMEOUT_MS);
    this.runWhenReady();
  }

  async sendState(guests, { parts, groups, held }, frame) {
    const packed = await Promise.all(parts.map(async (p) => ({
      save: (await gzip(p.save)).buffer,
      state: (await gzip(p.state)).buffer,
      link: (await gzip(p.link)).buffer,
    })));
    this.teamsSent = '';
    for (const g of guests) {
      g.ack = frame;
      send(g.conn, { ...this.startMessage(g), saves: null, resume: { frame, held, groups, parts: packed } });
    }
  }

  onLeave(conn) {
    this.viewers = this.viewers.filter((v) => v.conn !== conn);
    this.sent(conn);
    if (this.waiting?.conn === conn) this.waiting = null;
    const guest = this.find(conn);
    if (!guest || guest.gone) return;
    if (!this.started) {
      this.guests = this.guests.filter((g) => g !== guest);
      this.guests.forEach((g, i) => { g.seat = i + 1; g.view = i + 1; });
      this.publishLobby();
      return;
    }
    guest.gone = true;
    this.queues[guest.seat] = [];
    this.keys[guest.seat] = 0;
    this.say('Sala', `${guest.name} se desconectó`);
    this.runWhenReady();
  }

  startMessage(guest) {
    return {
      t: 'start',
      v: PROTOCOL,
      mode: this.mode,
      seat: guest.seat,
      names: this.names,
      groups: this.groups,
      rtc: this.rtc,
      saves: this.mode === 'inputs' ? this.saves : null,
    };
  }

  async start() {
    if (this.started) return;
    const M = await loadEngine();
    this.engine = new Engine(M);
    const count = 1 + this.guests.length;
    this.saves = [this.mySave, ...this.guests.map((g) => g.save)];
    const now = Date.now();
    this.rtc = now - new Date(now).getTimezoneOffset() * 60000;
    this.engine.start(count, this.rom, this.saves, this.rtc);
    this.readTeam = createTeamReader(this.rom);
    this.teamsSent = '';
    this.groups = new Array(count).fill(0);
    this.encoders = Array.from({ length: count }, () => new FrameEncoder());
    this.guests.forEach((g) => { g.ready = this.mode === 'video'; g.seenAt = performance.now(); });
    for (const g of this.guests) if (g.save && !isBlank(g.save)) this.ui.friendSave(g.name, g.save);
    this.started = true;
    for (const g of this.guests) send(g.conn, this.startMessage(g));
    for (const v of this.viewers) send(v.conn, this.viewerStart());
    this.ui.start({ seat: 0, names: this.names, mode: this.mode, groups: this.groups, host: true });
    this.ui.status('Esperando a que carguen los demás…');
    this.loadTimer = setTimeout(() => {
      for (const g of this.guests) if (!g.ready) this.onLeave(g.conn);
    }, LOAD_TIMEOUT_MS);
    this.runWhenReady();
  }

  runWhenReady() {
    if (this.running || this.building || !this.started || !this.guests.every((g) => g.ready || g.gone)) return;
    this.running = true;
    clearTimeout(this.loadTimer);
    this.last = this.statsAt = performance.now();
    this.guests.forEach((g) => { g.seenAt = this.last; });
    this.ui.status('');
    this.stopTicker = startTicker(() => this.tick());
  }

  // La velocidad pedida, recortada a lo que puede el equipo más lento. Baja
  // deprisa y sube despacio para que no vaya a saltos.
  adjustTempo(now) {
    const asked = net.SPEEDS[this.speedIndex];
    if (asked === 1) {
      this.tempo = 1;
      this.limitedBy = '';
      return;
    }
    if (now - this.pacedAt < PACE_EVERY_MS) return;
    this.pacedAt = now;
    let limit = this.capacity();
    let who = this.name;
    for (const g of this.guests) {
      if (g.gone || !g.ready || !(now - g.pacedAt < PACE_STALE_MS)) continue;
      // En modo B el invitado no emula: no limita.
      if (this.mode !== 'inputs') continue;
      const can = g.behind > BEHIND_LIMIT ? Math.min(g.capacity, this.tempo * 0.8) : g.capacity;
      if (can < limit) {
        limit = can;
        who = g.name;
      }
    }
    const target = Math.max(1, Math.min(asked, limit));
    this.tempo += (target - this.tempo) * (target < this.tempo ? 0.6 : 0.3);
    this.limitedBy = limit < asked * 0.92 ? who : '';
  }

  tick() {
    const now = performance.now();
    this.adjustTempo(now);
    const stepMs = FRAME_MS / this.tempo;
    this.accumulator = Math.min(this.accumulator + now - this.last, stepMs * 6);
    this.last = now;
    let ran = 0;
    while (this.accumulator >= stepMs && ran < 6) {
      this.accumulator -= stepMs;
      this.frame();
      ran++;
    }
    if (ran) {
      this.ui.frame(this.engine);
      if (this.mode === 'inputs') this.sendFrames();
      if (this.mode === 'video' || (this.viewers.length && this.frames - this.viewFrame >= VIEW_EVERY)) this.sendVideo();
    }
    if (now - this.savedAt > SAVE_EVERY_MS) {
      this.savedAt = now;
      // Con partida guardada nueva, la foto se renueva ya: nunca queda más vieja.
      if (this.collectSaves() || now - this.sessionAt > SESSION_EVERY_MS) this.persist();
      this.publishTeams();
      this.tickChallenge();
      if (this.mode === 'video') {
        for (const g of this.guests) if (!g.gone && now - g.seenAt > SILENCE_MS) {
          this.onLeave(g.conn);
          g.conn.close();
        }
      }
    }
    const slowed = this.limitedBy ? { speed: this.tempo, by: this.limitedBy } : null;
    this.countFrame(now, { ping: null, slowed });
  }

  // El anfitrión lee los equipos y los reparte: sirve igual en los dos modos.
  publishTeams() {
    if (!this.readTeam) return;
    const teams = Array.from({ length: this.engine.count }, (_, seat) =>
      this.readTeam(this.engine.wram(seat), this.engine.iwram(seat)));
    const text = JSON.stringify(teams);
    if (text === this.teamsSent) return;
    this.teamsSent = text;
    this.trackFights(teams); // antes que los equipos: el aviso de combate ya sabe si se puede apostar
    this.broadcast({ t: 'teams', teams });
    this.ui.teams(teams);
  }

  frame() {
    // Se consume un cambio por fotograma para no perder pulsaciones cortas.
    this.keys[0] = readKeys();
    for (let i = 1; i < this.engine.count; i++) if (this.queues[i].length) this.keys[i] = this.queues[i].shift();
    const joining = this.rejoining.splice(0);
    const trade = this.takeTrade();
    const money = this.takeMoney();
    const record = net.makeRecord(this.keys, this.speedIndex, this.cableChange, joining.length > 0, trade, money);
    this.cableChange = null;
    this.step(net.readRecord(record, this.engine.count));
    if (trade || money) this.publishTeams();
    this.history[this.frames % HISTORY] = record;
    if (joining.length) {
      this.sendState(joining, this.snapshotTaken, this.frames - 1)
        .catch(() => joining.forEach((g) => this.reject(g.conn, 'No se pudo enviar la partida')));
    }
    this.ui.audio(this.engine.audio(0), this.playRate(0, this.tempo), 2);
    if (this.mode === 'video' || this.viewers.length) this.sendAudio();
    if (this.mode === 'inputs' && this.frames % HASH_EVERY === 0) this.broadcast({ t: 'hash', n: this.frames, h: this.engine.hash() });
  }

  // Cada paquete repite lo que el invitado aún no ha confirmado.
  sendFrames() {
    for (const g of this.guests) {
      if (g.gone || !g.ready) continue;
      const first = g.ack + 1;
      if (this.frames - g.ack >= HISTORY) {
        send(g.conn, { t: 'error', message: 'Te quedaste demasiado atrás. Guardad y cread una sala nueva.' });
        g.gone = true;
        continue;
      }
      const records = [];
      for (let n = first; n <= this.frames && records.length < PER_PACKET; n++) records.push(this.history[n % HISTORY]);
      if (records.length) net.sendPacket(g.link, net.packFrames(first, records));
    }
  }

  // Quién recibe imagen y sonido: en modo B los invitados; siempre, quien mira.
  watchers() {
    const guests = this.mode === 'video' ? this.guests.filter((g) => !g.gone) : [];
    return [...guests, ...this.viewers];
  }

  sendAudio() {
    for (const g of this.watchers()) {
      const seat = g.seat ?? g.view;
      const chunks = (g.chunks ||= []);
      chunks.push(this.engine.audio(seat));
      if (chunks.length < 2) continue;
      const pcm = new Int16Array(chunks.reduce((total, c) => total + c.length, 0));
      chunks.reduce((offset, c) => { pcm.set(c, offset); return offset + c.length; }, 0);
      chunks.length = 0;
      net.sendPacket(g.link, net.packAudio(++this.sequence, this.playRate(seat, this.tempo), pcm));
    }
  }

  // La pantalla que cada invitado mira va tan rápido como dé la codificación
  // (hasta 60 fps); las miniaturas, a unos 7.
  sendVideo() {
    this.viewFrame = this.frames;
    const watchers = this.watchers();
    const thumbs = this.frames - this.thumbFrame >= THUMB_EVERY * (this.mode === 'video' ? 1 : 2);
    if (thumbs) this.thumbFrame = this.frames;
    for (let seat = 0; seat < this.engine.count; seat++) {
      const targets = watchers.filter((g) => thumbs || g.view === seat);
      if (!targets.length) continue;
      const seq = ++this.sequence;
      this.encoders[seat].encode(this.engine.video(seat), (image) => {
        const bytes = net.packVideo(seat, seq, image);
        for (const g of targets) net.sendPacket(g.link, bytes);
      });
    }
  }

  flush() {
    if (!this.engine) return;
    this.collectSaves(true);
    this.persist();
  }

  // El anfitrión emula todas las consolas en los dos modos: de paso guarda una
  // copia de la partida de cada invitado.
  copyFriendSaves(now) {
    for (const g of this.guests) {
      const save = this.engine.exportSave(g.seat);
      if (!save || isBlank(save) || sameBytes(save, g.copied || g.save)) continue;
      if (!now && !sameBytes(save, g.pendingCopy)) {
        g.pendingCopy = save;
        continue;
      }
      g.copied = save;
      this.ui.friendSave(g.name, save);
      this.changed = true;
    }
  }

  // Devuelve si alguna partida cambió.
  collectSaves(now = false) {
    this.changed = false;
    if (this.keepSave(this.engine.exportSave(0), now)) this.changed = true;
    this.copyFriendSaves(now);
    if (this.mode === 'video') this.sendFriendSaves(now);
    return this.changed;
  }

  sendFriendSaves(now) {
    for (const g of this.guests) {
      if (g.gone) continue;
      const save = this.engine.exportSave(g.seat);
      if (!save || isBlank(save) || sameBytes(save, g.saveSent || g.save)) continue;
      if (!now && !sameBytes(save, g.pendingSave)) {
        g.pendingSave = save;
        continue;
      }
      g.saveSent = save;
      send(g.conn, { t: 'save', data: save.slice().buffer });
    }
  }

  watch() {}

  setSpeed(speed) {
    this.speedIndex = Math.max(0, net.SPEEDS.indexOf(speed));
  }

  say(from, text) {
    const message = { t: 'chat', from, text: String(text || '').slice(0, 200) };
    this.broadcast(message);
    this.ui.chat(message);
  }

  chat(text) {
    this.say(this.name, text);
  }

  // Cable: "solo con X" necesita que X acepte; "todos" se aplica al momento.
  link(request) {
    this.onLinkRequest(0, request);
  }

  onLinkRequest(from, request) {
    if (!this.started) return;
    const count = this.engine.count;
    const to = request.with | 0;
    if (request.req === 'all') {
      this.applyCable(new Array(count).fill(0), `${this.names[from]} conectó a todos`);
      return;
    }
    if (to === from || to < 0 || to >= count) return;
    const answersAsk = this.pendingAsk?.from === to && this.pendingAsk?.to === from;
    if (request.req === 'pair') {
      this.pendingAsk = { from, to };
      if (to === 0) this.ui.ask(from);
      else send(this.guests[to - 1]?.conn, { t: 'ask', from });
    } else if (request.req === 'decline' && answersAsk) {
      this.pendingAsk = null;
      this.say('Sala', `${this.names[from]} no puede conectar el cable con ${this.names[to]} ahora`);
    } else if (request.req === 'accept' && answersAsk) {
      this.pendingAsk = null;
      const groups = Array.from({ length: count }, (_, i) => (i === from || i === to ? 0 : 1));
      this.applyCable(groups, `Cable solo entre ${this.names[to]} y ${this.names[from]}`);
    }
  }

  // Reto del grupo: cualquiera lo empieza o lo termina; el anfitrión lleva la cuenta.
  challenge(action) {
    if (!this.started || !this.teamsSent) return;
    if (action === 'start' && !this.contest) {
      this.contest = createChallenge(this.names, JSON.parse(this.teamsSent));
      this.say('Sala', 'Empieza el reto: 30 minutos. Atrapar vale 3 puntos y cada nivel, 1.');
      this.tickChallenge();
    } else if (action === 'stop' && this.contest) {
      this.tickChallenge(true);
    }
  }

  tickChallenge(stop = false) {
    if (!this.contest) return;
    this.contest.update(JSON.parse(this.teamsSent));
    const state = stop ? this.contest.state(Date.now(), true) : this.contest.state();
    if (state.done) this.contest = null;
    this.broadcast({ t: 'challenge', state });
    this.ui.challenge(state);
  }

  // Dar dinero: solo el anfitrión (los invitados no tienen cómo pedirlo).
  // to es un asiento o 'all'.
  money(to, index) {
    const amount = MONEY_AMOUNTS[index];
    const seats = to === 'all' ? this.names.map((_, seat) => seat) : [to];
    if (!this.started || !amount || !seats.every((seat) => this.names[seat])) return;
    if ((this.moneyQueue?.length || 0) > 12) return;
    for (const seat of seats) {
      if (checkMoney(this.engine, seat, '')) this.say('Sala', `A ${this.names[seat]} le llegará cuando vuelva al mapa.`);
      this.pay(seat, amount, to === 'all' ? 'all' : 'one');
    }
  }

  // Los cambios de dinero hacen cola: uno por fotograma, y cada uno espera a que
  // su dueño esté caminando (así ningún premio se pierde).
  pay(seat, delta, gift = '') {
    (this.moneyQueue ||= []).push({ seat, delta, gift });
  }

  takeMoney() {
    const at = this.moneyQueue?.findIndex((m) => !(m.after > Date.now()) && !checkMoney(this.engine, m.seat, ''));
    if (at === undefined || at < 0) return null;
    const [change] = this.moneyQueue.splice(at, 1);
    if (change.mon) setTimeout(() => this.afterGive(change), 500);
    if (change.victim) {
      // Puede haberse movido en el equipo mientras giraba.
      const slot = findSlot(this.engine, change.seat, change.victim.id);
      if (!sacrificable(this.engine, change.seat).includes(slot)) {
        this.say('Casino', `El sacrificio de ${this.names[change.seat]} se canceló: su equipo cambió.`);
        return null;
      }
      change.kill = slot;
      setTimeout(() => this.afterSacrifice(change), 300);
    }
    if (change.gift) {
      const target = change.seat === 0 ? 'se dio' : `le dio a ${this.names[change.seat]}`;
      this.say('Sala', `:crown: ${this.names[0]} ${target} ₽ ${change.delta.toLocaleString('es')}`);
      const paid = { t: 'paid', seat: change.seat, amount: change.delta, all: change.gift === 'all' };
      this.broadcast(paid);
      this.ui.paid(paid);
    }
    return change;
  }

  // ---- Casino: el anfitrión comprueba el saldo, sortea y paga ----

  funds(seat) {
    const now = this.readTeam?.(this.engine.wram(seat), this.engine.iwram(seat))?.trainer?.money;
    const pending = (this.moneyQueue || []).filter((m) => m.seat === seat && m.delta < 0).reduce((t, m) => t + m.delta, 0);
    return now === undefined ? undefined : now + pending;
  }

  tellCasino(seat, news) {
    if (seat === 0) this.ui.casino(news);
    else send(this.guests[seat - 1]?.conn, { t: 'casino', news });
  }

  casino(request) {
    this.onBet(0, request);
  }

  onBet(seat, request = {}) {
    const { game, bet, choice, lane } = request || {};
    if (!this.started) return;
    const fail = (error) => this.tellCasino(seat, { error });
    if (game === 'poke') { this.onPokeSpin(seat); return; }
    if (game === 'doom') { this.onSacrifice(seat); return; }
    if (game === 'cards') { this.onCards(seat, request); return; }
    if (game === 'duel') { this.onDuel(seat, request); return; }
    if (game === 'fight') { this.onFightBet(seat, request); return; }
    // Abrir una carrera no cuesta nada.
    if (game === 'race' && lane === undefined) {
      if (!this.race) this.openRace();
      return;
    }
    if (!BETS.includes(bet)) return;
    const busy = (this.busyUntil ||= [])[seat] > Date.now();
    if (busy) return;
    const reason = checkMoney(this.engine, seat, this.names[seat]);
    if (reason) { fail(reason); return; }
    const funds = this.funds(seat);
    if (funds === undefined || funds < bet) { fail('No te alcanza el dinero'); return; }
    if (game === 'race') {
      const race = this.race;
      if (!race || race.phase !== 'bets' || !race.racers[lane] || race.bets.some((b) => b.seat === seat)) return;
      race.bets.push({ seat, lane, bet });
      this.pay(seat, -bet);
      this.publishRace();
      return;
    }
    let result;
    if (game === 'slots') result = spinSlots();
    else if (game === 'roulette' && rouletteChoice(choice)) result = spinRoulette(choice);
    else return;
    this.busyUntil[seat] = Date.now() + 2500;
    const net = Math.round(bet * result.pays) - bet;
    if (net) this.pay(seat, net);
    this.tellCasino(seat, { game, bet, ...result });
    if (result.pays >= 12) setTimeout(() => this.say('Casino', `:casino: ¡${this.names[seat]} ganó ₽ ${net.toLocaleString('es')}!`), 2800);
  }

  // Por qué ese jugador no puede apostar esa cantidad ahora ('' si puede).
  cannotBet(seat, bet) {
    const reason = checkMoney(this.engine, seat, this.names[seat]);
    if (reason) return reason;
    const funds = this.funds(seat);
    return funds === undefined || funds < bet ? `A ${this.names[seat]} no le alcanza el dinero` : '';
  }

  tellAll(news) {
    this.broadcast({ t: 'casino', news });
    this.ui.casino(news);
  }

  // Ruleta Pokémon: se sortea ya y se entrega cuando termina de girar.
  onPokeSpin(seat) {
    const species = this.readTeam?.species;
    if (!species || (this.busyUntil ||= [])[seat] > Date.now()) return;
    const reason = this.cannotBet(seat, POKE_PRICE);
    if (reason) { this.tellCasino(seat, { error: reason }); return; }
    const team = this.readTeam(this.engine.wram(seat), this.engine.iwram(seat))?.team;
    if (!team) return;
    let id, name;
    do {
      id = 1 + Math.floor(Math.random() * POKE_LAST);
      name = species(id);
    } while (!name || name.startsWith('?'));
    const level = Math.max(5, Math.round(team.reduce((t, m) => t + m.level, 0) / team.length));
    this.busyUntil[seat] = Date.now() + POKE_SPIN_MS + 1000;
    (this.moneyQueue ||= []).push({ seat, delta: -POKE_PRICE, gift: '', mon: { species: id, level, name }, after: Date.now() + POKE_SPIN_MS });
    this.tellCasino(seat, { game: 'poke', species: id, name, level });
  }

  // El juego dice dónde dejó el Pokémon; si no había sitio, se devuelve el dinero.
  afterGive({ seat, mon }) {
    if (this.closed) return;
    const where = giveResult(this.engine, seat);
    if (where === 0 || where === 1) {
      this.say('Casino', `:casino: ${this.names[seat]} sacó un ${mon.name} (nivel ${mon.level}) en la ruleta${where ? ': está en la caja del PC' : ''}`);
    } else {
      this.pay(seat, POKE_PRICE);
      this.say('Casino', `No había sitio para el ${mon.name} de ${this.names[seat]}: se devuelve el dinero.`);
    }
  }

  // Sacrificio: se elige uno al azar y, cuando termina de girar, desaparece.
  onSacrifice(seat) {
    if ((this.busyUntil ||= [])[seat] > Date.now() || this.moneyQueue?.some((m) => m.seat === seat && m.victim)) return;
    const fail = (error) => this.tellCasino(seat, { error });
    const reason = checkMoney(this.engine, seat, this.names[seat]);
    if (reason) { fail(reason); return; }
    const team = this.readTeam?.(this.engine.wram(seat), this.engine.iwram(seat))?.team;
    const options = team ? sacrificable(this.engine, seat).filter((slot) => team[slot]) : [];
    if (!options.length) { fail('Necesitas al menos otro Pokémon en pie'); return; }
    const mon = team[options[Math.floor(Math.random() * options.length)]];
    const amount = Math.round((DOOM_MIN + Math.random() * (DOOM_MAX - DOOM_MIN)) / 1000) * 1000;
    this.busyUntil[seat] = Date.now() + POKE_SPIN_MS + 1000;
    (this.moneyQueue ||= []).push({ seat, delta: amount, gift: '', victim: mon, after: Date.now() + POKE_SPIN_MS });
    this.tellCasino(seat, { game: 'doom', mon, amount });
  }

  // Ya murió: se entera toda la sala.
  afterSacrifice({ seat, victim, delta }) {
    if (this.closed) return;
    this.say('Casino', `:casino: ${this.names[seat]} sacrificó a ${victim.name} (nivel ${victim.level}) por ₽ ${delta.toLocaleString('es')}`);
    this.tellAll({ game: 'sacrificed', seat, mon: victim, amount: delta });
  }

  // Blackjack: la apuesta se cobra al repartir y el premio, al terminar.
  onCards(seat, { action, bet }) {
    const hands = (this.hands ||= []);
    let hand = hands[seat];
    const open = hand && !hand.done;
    if (action === 'deal') {
      if (!open) {
        if (!BETS.includes(bet)) return;
        const reason = this.cannotBet(seat, bet);
        if (reason) { this.tellCasino(seat, { error: reason }); return; }
        this.pay(seat, -bet);
        hand = hands[seat] = dealHand(bet);
        if (hand.done && hand.pays) this.pay(seat, Math.round(hand.bet * hand.pays));
      }
    } else {
      if (!open || !['hit', 'stand', 'double'].includes(action)) return;
      if (action === 'double') {
        if (hand.player.length !== 2) return;
        const funds = this.funds(seat);
        if (funds === undefined || funds < hand.bet) { this.tellCasino(seat, { error: 'No te alcanza para doblar' }); return; }
        this.pay(seat, -hand.bet);
      }
      playHand(hand, action);
      if (hand.done && hand.pays) this.pay(seat, Math.round(hand.bet * hand.pays));
    }
    this.tellCasino(seat, { game: 'cards', hand: handView(hand) });
  }

  // Duelo de moneda: uno reta, el otro acepta y la moneda decide.
  onDuel(seat, { action, to, bet, id }) {
    this.duels ||= [];
    const fail = (error) => this.tellCasino(seat, { error });
    if (action === 'challenge') {
      const rival = to === 0 ? this : this.guests[to - 1];
      if (!BETS.includes(bet) || to === seat || !this.names[to] || !rival || rival.gone || this.duels.some((d) => d.from === seat)) return;
      const reason = this.cannotBet(seat, bet);
      if (reason) { fail(reason); return; }
      const duel = { id: (this.duelCount = (this.duelCount || 0) + 1), from: seat, to, bet, until: Date.now() + DUEL_MS };
      this.duels.push(duel);
      this.say('Casino', `:casino: ${this.names[seat]} reta a ${this.names[to]} a cara o cruz por ₽ ${bet.toLocaleString('es')}`);
      this.publishDuels();
      setTimeout(() => this.dropDuel(duel), DUEL_MS);
      return;
    }
    const duel = this.duels.find((d) => d.id === id);
    if (!duel || (seat !== duel.from && seat !== duel.to)) return;
    if (action === 'drop') this.dropDuel(duel);
    else if (action === 'accept' && seat === duel.to) {
      const reason = this.cannotBet(duel.to, duel.bet) || this.cannotBet(duel.from, duel.bet);
      if (reason) { fail(reason); return; }
      const winner = Math.random() < 0.5 ? duel.from : duel.to;
      const loser = winner === duel.from ? duel.to : duel.from;
      this.pay(winner, duel.bet);
      this.pay(loser, -duel.bet);
      this.dropDuel(duel);
      this.tellAll({ game: 'flip', from: duel.from, to: duel.to, bet: duel.bet, winner });
      setTimeout(() => this.say('Casino', `:casino: ${this.names[winner]} le ganó ₽ ${duel.bet.toLocaleString('es')} a ${this.names[loser]}`), 2200);
    }
  }

  dropDuel(duel) {
    if (this.closed || !this.duels.includes(duel)) return;
    this.duels = this.duels.filter((d) => d !== duel);
    this.publishDuels();
  }

  publishDuels() {
    this.tellAll({ game: 'duels', duels: this.duels.map(({ id, from, to, bet, until }) => ({ id, from, to, bet, left: Math.max(0, until - Date.now()) })) });
  }

  // Combates: al empezar uno se abren las apuestas; al terminar, se paga.
  trackFights(teams) {
    this.fights ||= new Map();
    this.fighting ||= [];
    teams.forEach((team, seat) => {
      if (!team) return;
      const fight = this.fights.get(seat);
      if (team.battle && this.fighting[seat] === false && this.engine.count > 1) {
        this.fights.set(seat, { seat, bets: [], until: Date.now() + FIGHT_BETS_MS });
        this.publishFights();
      } else if (!team.battle && fight) {
        this.fights.delete(seat);
        const result = fightResult(team.outcome);
        for (const b of fight.bets) {
          if (!result) this.pay(b.seat, b.bet);
          else if (b.pick === result) this.pay(b.seat, Math.round(b.bet * FIGHT_PAYS[result]));
        }
        const winners = fight.bets.filter((b) => b.pick === result).map((b) => this.names[b.seat]);
        if (fight.bets.length && result) {
          this.say('Casino', `:flag: ${this.names[seat]} ${result === 'win' ? 'ganó' : 'perdió'} el combate. ${winners.length ? `Aciertan: ${winners.join(', ')}` : 'Nadie acertó'}`);
        }
        this.publishFights({ seat, result, bets: fight.bets });
      }
      this.fighting[seat] = team.battle;
    });
  }

  onFightBet(seat, { on, pick, bet }) {
    const fight = this.fights?.get(on);
    if (!fight || on === seat || !BETS.includes(bet) || !Object.hasOwn(FIGHT_PAYS, pick)) return;
    if (Date.now() > fight.until || fight.bets.some((b) => b.seat === seat)) return;
    const reason = this.cannotBet(seat, bet);
    if (reason) { this.tellCasino(seat, { error: reason }); return; }
    this.pay(seat, -bet);
    fight.bets.push({ seat, pick, bet });
    this.publishFights();
  }

  publishFights(ended) {
    const fights = [...this.fights.values()].map(({ seat, bets, until }) => ({ seat, bets, left: Math.max(0, until - Date.now()) }));
    this.tellAll({ game: 'fights', fights, ended });
  }

  publishRace() {
    const race = this.race;
    const news = { game: 'race', race: { phase: race.phase, racers: race.racers, bets: race.bets, winner: race.winner, left: Math.max(0, race.until - Date.now()) } };
    this.broadcast({ t: 'casino', news });
    this.ui.casino(news);
  }

  openRace() {
    this.race = { phase: 'bets', racers: newRacers(), bets: [], until: Date.now() + RACE_BETS_MS };
    this.say('Casino', ':flag: Se abrió una carrera: tienen 15 segundos para apostar en Casino → Carrera.');
    this.publishRace();
    setTimeout(() => this.runRace(), RACE_BETS_MS);
  }

  runRace() {
    const race = this.race;
    if (this.closed || !race) return;
    if (!race.bets.length) {
      race.phase = 'done';
      race.winner = -1;
      this.publishRace();
      this.race = null;
      return;
    }
    race.phase = 'run';
    race.winner = Math.floor(Math.random() * race.racers.length);
    this.publishRace();
    setTimeout(() => {
      race.phase = 'done';
      for (const b of race.bets) if (b.lane === race.winner) this.pay(b.seat, b.bet * RACE_PAYS);
      const winners = race.bets.filter((b) => b.lane === race.winner).map((b) => this.names[b.seat]);
      this.say('Casino', winners.length ? `:flag: Ganan la carrera: ${winners.join(', ')}` : ':flag: Nadie acertó la carrera');
      this.publishRace();
      this.race = null;
    }, RACE_RUN_MS);
  }

  // Intercambio desde la web. A ofrece un Pokémon (offer), B elige el suyo
  // (answer) y A lo confirma (confirm). El anfitrión comprueba cada paso.
  // En una donación (gift) basta con que B acepte la oferta (answer).
  trade(request) {
    this.onTrade(0, request);
  }

  onTrade(from, request) {
    if (!this.started) return;
    const to = request.with | 0;
    if (to === from || to < 0 || to >= this.engine.count) return;
    const offer = this.tradeOffer;
    const answers = offer && offer.from === to && offer.to === from && offer.id === request.id;
    if (request.step === 'offer') {
      this.tradeOffer = { from, to, id: request.id >>> 0, gift: Boolean(request.gift) };
      this.tellTrade(to, { step: 'offer', from, id: this.tradeOffer.id, gift: this.tradeOffer.gift });
    } else if (request.step === 'answer' && answers && offer.gift) {
      this.tradeOffer = null;
      this.tradeReady = offer;
    } else if (request.step === 'answer' && answers) {
      offer.give = request.give >>> 0;
      this.tellTrade(to, { step: 'answer', from, id: offer.id, give: offer.give });
    } else if (request.step === 'confirm' && offer?.from === from && offer.to === to && offer.give !== undefined) {
      this.tradeOffer = null;
      this.tradeReady = offer;
    } else {
      // «no», o una respuesta a una oferta que ya no vale.
      if (offer && [offer.from, offer.to].includes(from)) this.tradeOffer = null;
      this.tellTrade(to, { step: 'no', from });
    }
  }

  tellTrade(seat, message) {
    if (seat === 0) this.ui.trade(message);
    else send(this.guests[seat - 1]?.conn, { t: 'trade', ...message });
  }

  // Se comprueba justo antes del fotograma que lo aplica: la memoria que se mira
  // es la misma sobre la que todos van a hacer el cambio.
  takeTrade() {
    const offer = this.tradeReady;
    if (!offer) return null;
    this.tradeReady = null;
    const side = (seat, id) => ({ seat, slot: findSlot(this.engine, seat, id), name: this.names[seat] });
    const a = side(offer.from, offer.id);
    const b = offer.gift ? { seat: offer.to, name: this.names[offer.to] } : side(offer.to, offer.give);
    const reason = (offer.gift ? checkGift : checkTrade)(this.engine, a, b);
    if (reason) {
      this.say('Sala', `${offer.gift ? 'Donación cancelada' : 'Intercambio cancelado'}: ${reason}.`);
      return null;
    }
    const entry = ({ seat, slot }) => this.readTeam?.(this.engine.wram(seat), this.engine.iwram(seat))?.team[slot];
    const mon = (side) => entry(side)?.name || 'un Pokémon';
    // Para la animación: qué sale de cada lado, leído antes de hacer el cambio.
    const shown = (side) => ({ who: side.name, mon: { dex: entry(side)?.dex || 0, name: mon(side) } });
    const news = { t: 'traded', gift: Boolean(offer.gift), a: shown(a), b: offer.gift ? { who: b.name } : shown(b) };
    this.broadcast(news);
    this.ui.traded(news);
    this.say('Sala', offer.gift
      ? `${a.name} donó ${mon(a)} a ${b.name}. Guarden los dos dentro del juego.`
      : `${a.name} dio ${mon(a)} y ${b.name} dio ${mon(b)}. Guarden los dos dentro del juego.`);
    return { a, b, gift: offer.gift };
  }

  // El cambio viaja dentro del siguiente fotograma: todos lo aplican a la vez.
  applyCable(groups, notice) {
    this.groups = groups;
    this.cableChange = groups;
    this.broadcast({ t: 'cable', groups });
    this.ui.cable(groups);
    this.say('Sala', notice);
  }

  close() {
    clearTimeout(this.loadTimer);
    clearInterval(this.sweeper);
    clearInterval(this.pingBoard);
    super.close();
  }
}

export class GuestRoom extends Room {
  constructor(options) {
    super(options);
    this.code = String(options.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    this.rom = options.rom;
    this.romHash = options.romHash;
    this.ping = null;
    // Identifica a esta página al volver a la sala.
    this.token = randomCode() + randomCode();
    this.spectator = Boolean(options.spectator);
    this.heardAt = 0;
    this.resetStream();
  }

  resetStream() {
    this.queue = [];           // fotogramas recibidos sin ejecutar
    this.received = 0;
    this.keyId = 0;
    this.changes = [];
    this.lastKeys = 0;
    this.keysSentAt = 0;
    this.accumulator = 0;
    this.last = 0;
    this.speed = 1;
    this.tempo = 1;            // ritmo al que de verdad se reproduce
    this.arrivals = [];        // para medir a qué ritmo llegan los fotogramas
    this.reportedAt = 0;
    this.slowSince = 0;
    this.myHashes = new Map();
    this.hostHashes = new Map();
    this.broken = false;
    this.skipResync = 0;
    this.latest = [];
    this.decoding = [];
    this.videoSeq = [];
    this.audioSeq = 0;
  }

  async open() {
    this.peer = await openPeer();
    await this.connect();
    this.heardAt = performance.now();
    this.pinger = setInterval(() => {
      send(this.conn, { t: 'ping', at: performance.now(), rtt: this.ping });
      // Una conexión puede morir sin avisar (cambio de wifi a datos).
      if (performance.now() - this.heardAt > (this.incoming ? ROM_SILENCE_MS : SILENCE_MS) && !this.reconnecting && !this.closed && this.canResume()) {
        this.reconnect();
      }
    }, 2000);
  }

  // El anfitrión reabrió la sala: se espera otra vez en la antesala.
  backToLobby() {
    this.stopTicker?.();
    this.stopTicker = null;
    this.engine = null;
    this.started = false;
    this.frames = this.statsFrames = 0;
    this.resetStream();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const fail = (err) => {
        clearTimeout(timer);
        this.peer.off('error', fail);
        reject(err?.type === 'peer-unavailable' ? new Error('No existe ninguna sala con ese código') : err);
      };
      const timer = setTimeout(() => fail(new Error('No se encontró la sala')), 15000);
      this.peer.on('error', fail);
      const conn = this.peer.connect(PREFIX + this.code, { reliable: true });
      this.conn = conn;
      conn.on('open', () => {
        clearTimeout(timer);
        this.peer.off('error', fail);
        this.channel = net.openLink(conn, (bytes) => this.onPacket(bytes));
        resolve();
      });
      conn.on('data', (message) => { if (conn === this.conn) this.onMessage(message); });
      conn.on('close', () => { if (conn === this.conn) this.onClose(); });
    });
    this.sendJoin();
  }

  sendJoin() {
    send(this.conn, {
      t: 'join',
      v: PROTOCOL,
      name: this.name,
      romHash: this.romHash,
      save: this.mySave && !this.spectator ? this.mySave.slice().buffer : null,
      spectator: this.spectator,
      token: this.token,
      have: this.engine?.count && !this.broken ? this.received : null,
      romGot: this.incoming ? { hash: this.incoming.hash, got: this.incoming.got } : null,
    });
  }

  onClose() {
    if (this.closed) return;
    if (this.canResume()) this.reconnect();
    else this.ui.status('Se perdió la conexión con el anfitrión');
  }

  canResume() {
    return !this.started || this.mode === 'video' || Boolean(this.engine?.count);
  }

  async reconnect() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.resumed = false;
    this.flush(); // si la sala se reabre, se entra con la partida al día
    for (let attempt = 0; attempt < RETRIES && !this.closed && !this.resumed; attempt++) {
      this.ui.status('Reconectando… Si el anfitrión cerró, espera a que reabra la sala.');
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (this.resumed) break;
      try {
        if (this.peer.disconnected) this.peer.reconnect();
        const old = this.conn;
        this.conn = null;
        old?.close();
        await this.connect();
        await new Promise((resolve) => setTimeout(resolve, 6000));
      } catch (_) { /* se reintenta */ }
    }
    this.reconnecting = false;
    this.heardAt = performance.now();
    if (!this.resumed && !this.closed) this.ui.status('No se pudo volver a la sala');
  }

  // El anfitrión ofrece su juego porque aquí falta o es otro.
  onRom({ name, hash, size, from }) {
    if (this.started || !Number.isInteger(size) || size <= 0 || size > MAX_ROM) return;
    if (this.romHash && !this.incoming
      && !window.confirm('El anfitrión usa otro juego. ¿Descargar el suyo y reemplazar el que tienes cargado?')) {
      this.closed = true;
      this.conn.close();
      this.ui.status('No se descargó el juego: no puedes entrar a esta sala.');
      return;
    }
    this.resumed = true; // la sala responde: no hay que seguir reconectando
    const kept = this.incoming;
    if (kept && kept.hash === hash && kept.bytes.length === size && kept.got === from) return;
    this.incoming = { name: String(name || 'juego.gba').slice(0, 100), hash, bytes: new Uint8Array(size), got: 0 };
    this.ui.status('Descargando el juego del anfitrión… 0 %');
  }

  onRomPart({ at, data }) {
    const file = this.incoming;
    const part = toBytes(data);
    if (!file || !part || at !== file.got || at + part.length > file.bytes.length) return;
    this.resumed = true;
    file.bytes.set(part, at);
    file.got += part.length;
    this.ui.status(`Descargando el juego del anfitrión… ${Math.floor((file.got * 100) / file.bytes.length)} %`);
    if (file.got < file.bytes.length) return;
    this.incoming = null;
    if (fingerprint(file.bytes) !== file.hash) {
      this.closed = true;
      this.ui.status('El juego llegó dañado. Vuelve a entrar.');
      return;
    }
    this.rom = file.bytes;
    this.romHash = file.hash;
    this.ui.rom({ bytes: file.bytes, name: file.name, hash: file.hash });
    this.ui.status('');
    this.sendJoin();
  }

  onMessage(message) {
    if (!message || typeof message !== 'object') return;
    this.heardAt = performance.now();
    if ((message.t === 'lobby' || message.t === 'start') && message.v !== PROTOCOL) {
      this.closed = true;
      this.ui.status(oldPage(PROTOCOL, message.v));
      return;
    }
    switch (message.t) {
      case 'waiting':
        this.resumed = true;
        this.ui.status('La partida ya empezó. Esperando a que el anfitrión te deje entrar…');
        break;
      case 'resyncing':
        this.resumed = true;
        this.ui.status('Recuperando la partida…');
        break;
      case 'rom':
        this.onRom(message);
        break;
      case 'rom-part':
        this.onRomPart(message);
        break;
      case 'resume':
        this.resumed = true;
        this.groups = message.groups;
        this.ui.cable(this.groups);
        this.ui.status('');
        break;
      case 'bin':
        this.onPacket(toBytes(message.d));
        break;
      case 'lobby':
        if (this.started) this.backToLobby();
        if (this.reconnecting) this.ui.status('');
        this.resumed = true;
        this.mode = message.mode;
        this.names = message.names;
        this.ui.lobby({ ...message, code: this.code, host: false });
        break;
      case 'start':
        this.resumed = true;
        this.onStart(message).catch((err) => {
          send(this.conn, { t: 'failed' });
          this.ui.status(`No se pudo cargar: ${err.message}`);
        });
        break;
      case 'hash':
        this.hostHashes.set(message.n, message.h);
        this.checkHash(message.n);
        break;
      case 'save':
        // El anfitrión ya comprobó que la escritura había terminado.
        this.keepSave(toBytes(message.data), true);
        break;
      case 'teams':
        this.ui.teams(message.teams);
        break;
      case 'cable':
        this.groups = message.groups;
        this.ui.cable(this.groups);
        break;
      case 'chat':
        this.ui.chat(message);
        break;
      case 'traded':
        this.ui.traded(message);
        break;
      case 'paid':
        this.ui.paid(message);
        break;
      case 'casino':
        this.ui.casino(message.news);
        break;
      case 'challenge':
        this.ui.challenge(message.state);
        break;
      case 'ask':
        this.ui.ask(message.from);
        break;
      case 'trade':
        this.ui.trade(message);
        break;
      case 'pong':
        this.ping = Math.round(performance.now() - message.at);
        break;
      case 'pings':
        this.ui.pings(message.pings);
        break;
      case 'error':
        if (message.retry && this.reconnecting) break;
        this.closed = true;
        this.ui.status(message.message);
        break;
      default:
        break;
    }
  }

  onPacket(bytes) {
    this.heardAt = performance.now();
    if (bytes[0] === net.FRAMES) {
      const data = net.unpackFrames(bytes);
      if (!data) return;
      data.records.forEach((record, i) => {
        if (data.first + i !== this.received + 1) return;
        this.received++;
        this.queue.push(record);
      });
    } else if (bytes[0] === net.VIDEO) {
      const data = net.unpackVideo(bytes);
      if (!data || data.seq <= (this.videoSeq[data.seat] || 0)) return;
      this.videoSeq[data.seat] = data.seq;
      this.latest[data.seat] = data.image;
      if (!this.decoding[data.seat]) this.decode(data.seat);
    } else if (bytes[0] === net.AUDIO) {
      const data = net.unpackAudio(bytes);
      if (!data || data.seq <= this.audioSeq) return;
      this.audioSeq = data.seq;
      this.ui.audio(data.pcm, data.rate, 1);
    }
  }

  async onStart(message) {
    // Puede llegar con el juego en marcha (entró alguien o se recuperó la sala).
    this.stopTicker?.();
    this.stopTicker = null;
    this.engine = null;
    const turn = this.turn = (this.turn || 0) + 1;
    this.resetStream();
    this.mode = message.mode;
    this.seat = message.seat;
    this.names = message.names;
    this.groups = message.groups;
    this.started = true;
    this.ui.start({ seat: this.seat, names: this.names, mode: this.mode, groups: this.groups, host: false });
    this.ui.status('');
    if (this.mode === 'inputs') {
      this.ui.status('Cargando…');
      const engine = new Engine(await loadEngine());
      const { resume } = message;
      const parts = resume && await Promise.all(resume.parts.map(async (p) => ({
        save: await gunzip(p.save), state: await gunzip(p.state), link: await gunzip(p.link),
      })));
      if (turn !== this.turn) return; // llegó otro arranque mientras cargaba
      this.frames = this.statsFrames = 0;
      if (resume) {
        engine.boot(this.rom, { parts, groups: resume.groups, held: resume.held, rtc: message.rtc });
        this.frames = this.statsFrames = this.received = resume.frame;
        this.skipResync = resume.frame + 1; // la copia ya es de ese punto
        this.adoptSave(engine.exportSave(this.seat));
      } else {
        engine.start(this.names.length, this.rom, message.saves.map(toBytes), message.rtc);
      }
      this.engine = engine;
      send(this.conn, { t: 'ready' });
      this.ui.status('');
    }
    this.last = this.statsAt = this.heardAt = performance.now();
    if (!this.stopTicker) this.stopTicker = startTicker(() => this.tick());
  }

  tick() {
    const now = performance.now();
    const keys = readKeys();
    const changed = keys !== this.lastKeys;
    if (changed) {
      this.lastKeys = keys;
      this.keyId++;
      this.changes.push(keys);
      if (this.changes.length > 8) this.changes.shift();
    }
    if (!this.spectator && (changed || now - this.keysSentAt >= 16)) {
      this.keysSentAt = now;
      net.sendPacket(this.channel, net.packKeys(this.received, this.keyId, this.changes));
    }
    if (this.mode === 'inputs' && this.engine && !this.broken) {
      this.runQueued(now);
      if (now - this.reportedAt >= PACE_EVERY_MS) {
        this.reportedAt = now;
        send(this.conn, { t: 'pace', capacity: this.capacity(), behind: this.queue.length });
      }
      if (now - this.savedAt > SAVE_EVERY_MS) {
        this.savedAt = now;
        this.keepSave(this.engine.exportSave(this.seat));
      }
    }
    this.last = now;
    this.countFrame(now, { ping: this.ping, behind: this.queue.length });
  }

  // Ritmo constante con un pequeño colchón contra los saltos de la red; si se
  // acumulan fotogramas, se ejecutan varios seguidos para alcanzar al anfitrión.
  // A x2 y x4 el anfitrión puede ir más despacio de lo pedido (por un equipo
  // lento). Se copia el ritmo al que llegan los fotogramas y se corrige según
  // la reserva, para no vaciarla ni acumular retraso.
  followTempo(now) {
    if (this.speed === 1) {
      this.arrivals.length = 0;
      this.tempo = 1;
      return;
    }
    const seen = this.arrivals;
    if (!seen.length || now - seen[seen.length - 1].at >= 100) {
      seen.push({ at: now, count: this.received });
      if (seen.length > 11) seen.shift();
    }
    const span = now - seen[0].at;
    if (span < 300) return;
    const arriving = ((this.received - seen[0].count) * FRAME_MS) / span;
    const spare = (this.queue.length - FAST_CUSHION) / (FAST_CUSHION * 2);
    const target = Math.max(1, Math.min(this.speed, arriving)) * (1 + Math.max(-0.2, Math.min(0.4, spare)));
    this.tempo += (target - this.tempo) * 0.05;
  }

  runQueued(now) {
    if (this.queue.length) this.speed = net.readRecord(this.queue[0], this.engine.count).speed;
    this.followTempo(now);
    const stepMs = FRAME_MS / this.tempo;
    this.accumulator = Math.min(this.accumulator + now - this.last, stepMs * 3);
    const start = performance.now();
    // Por encima de la reserva se ejecuta de golpe para alcanzar al anfitrión.
    const cushion = this.speed === 1 ? 3 : FAST_CUSHION * 3;
    let ran = 0;
    while (this.queue.length && ran < 12 && performance.now() - start < 30) {
      const paced = this.accumulator >= stepMs;
      if (!paced && this.queue.length <= cushion) break;
      if (paced) this.accumulator -= stepMs;
      this.step(net.readRecord(this.queue.shift(), this.engine.count));
      ran++;
      this.ui.audio(this.engine.audio(this.seat), this.playRate(this.seat, this.tempo), 2);
      if (this.frames % HASH_EVERY === 0) {
        this.myHashes.set(this.frames, this.engine.hash());
        this.checkHash(this.frames);
      }
      if (this.broken) return;
    }
    if (ran) this.ui.frame(this.engine);
    this.watchSlowness(now);
  }

  watchSlowness(now) {
    if (this.queue.length < 90) {
      if (this.slowWarned) this.ui.status('');
      this.slowSince = 0;
      this.slowWarned = false;
    } else if (!this.slowSince) {
      this.slowSince = now;
    } else if (now - this.slowSince > 5000 && !this.slowWarned) {
      this.slowWarned = true;
      this.ui.status('Este dispositivo no llega al ritmo. Conviene crear la sala en modo B.');
    }
  }

  checkHash(n) {
    if (!this.myHashes.has(n) || !this.hostHashes.has(n)) return;
    if (this.myHashes.get(n) !== this.hostHashes.get(n)) {
      this.broken = true;
      this.repairs = (this.repairs || 0) + 1;
      if (this.repairs <= 3) {
        this.ui.status('Tu juego se desincronizó. Recuperando la partida del anfitrión…');
        this.sendJoin(); // sin "have": el anfitrión manda la partida entera
      } else {
        this.ui.status('Tu juego se desincroniza una y otra vez. Guardad dentro del juego y cread una sala nueva.');
      }
    }
    this.myHashes.delete(n);
    this.hostHashes.delete(n);
  }

  async decode(seat) {
    this.decoding[seat] = true;
    while (this.latest[seat]) {
      const data = this.latest[seat];
      this.latest[seat] = null;
      try {
        const bitmap = await createImageBitmap(new Blob([data]));
        this.ui.image(seat, bitmap);
        bitmap.close();
        if (seat === this.watching) this.frames++;
      } catch (_) { /* fotograma dañado: llegará otro enseguida */ }
    }
    this.decoding[seat] = false;
  }

  flush() {
    if (this.mode === 'inputs' && this.engine && !this.broken) {
      this.keepSave(this.engine.exportSave(this.seat), true);
    }
  }

  watch(seat) {
    this.watching = seat;
    send(this.conn, { t: 'view', seat });
  }

  chat(text) {
    send(this.conn, { t: 'chat', text });
  }

  link(request) {
    send(this.conn, { t: 'link', ...request });
  }

  challenge(action) {
    send(this.conn, { t: 'challenge', action });
  }

  casino(request) {
    send(this.conn, { t: 'bet', request });
  }

  trade(request) {
    send(this.conn, { t: 'trade', ...request });
  }

  setSpeed() {}

  close() {
    clearInterval(this.pinger);
    super.close();
  }
}
