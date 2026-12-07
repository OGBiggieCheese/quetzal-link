// Interfaz: une las pantallas de la página con la sala.
import { WIDTH, HEIGHT } from './engine.js';
import { AudioOut } from './media.js';
import { initInput } from './input.js';
import { HostRoom, GuestRoom } from './room.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const audio = new AudioOut();

let room = null;
let rom = null; // { bytes, name, hash }
let screens = []; // un canvas por asiento, en miniatura o en grande
let watching = 0;
let mySeat = 0;
let names = [];
let wakeLock = null;
let writing = Promise.resolve(); // las copias se escriben de una en una
let noticeTimer = 0;
let source = null; // motor con fotogramas pendientes de dibujar
let paints = 0;

function show(id) {
  for (const view of ['home', 'lobby', 'game']) $(view).hidden = view !== id;
}

function status(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
}

// ---- Archivos ----

async function refreshFiles() {
  $('rom-info').textContent = rom ? `Cargada: ${rom.name}` : 'Sin ROM. No se sube a ningún sitio.';
  const save = await store.getFile('save');
  $('save-info').textContent = save
    ? `Partida guardada en este dispositivo: ${new Date(save.date).toLocaleString('es')}`
    : 'Sin partida: empezarás una nueva.';
  $('save-export').disabled = !save;
  const old = await store.history();
  $('save-history').replaceChildren(...old.map((entry, i) => new Option(new Date(entry.date).toLocaleString('es'), i)));
  $('save-history').disabled = $('save-restore').disabled = !old.length;
}

$('rom-file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  rom = { bytes, name: file.name, hash: store.fingerprint(bytes) };
  await store.putFile('rom', rom);
  refreshFiles();
};

$('save-file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 512 || bytes.length > 200000) {
    status('Ese archivo no parece una partida de GBA');
    return;
  }
  await store.putSave(bytes);
  status('');
  refreshFiles();
};

$('save-export').onclick = async () => {
  const save = await store.getFile('save');
  if (!save) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([save.bytes]));
  link.download = 'quetzal.sav';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

$('save-restore').onclick = async () => {
  const entry = (await store.history())[$('save-history').value];
  if (!entry || !confirm('¿Usar esta versión como tu partida actual? La actual quedará en el historial.')) return;
  await store.putSave(entry.bytes);
  refreshFiles();
};

$('save-pc').onclick = async () => {
  const name = $('name').value.trim();
  if (!name) { status('Escribe tu nombre: la copia se busca por él'); return; }
  const bytes = await store.fetchFromPc(name);
  if (!bytes) { status('No hay copia en el PC con ese nombre'); return; }
  if (!confirm('¿Sustituir la partida de este dispositivo por la última copia del PC? La actual quedará en el historial.')) return;
  await store.putSave(bytes);
  status('');
  refreshFiles();
};

// ---- Pantallas de juego ----

function buildScreens(count) {
  screens = Array.from({ length: count }, (_, seat) => {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    caption.textContent = seat === mySeat ? `${names[seat]} (tú)` : names[seat];
    figure.append(canvas, caption);
    figure.onclick = () => watch(seat);
    return { canvas, ctx, figure, label: caption.textContent, image: ctx.createImageData(WIDTH, HEIGHT) };
  });
  $('thumbs').replaceChildren(...screens.map((s) => s.figure));
}

// La pantalla grande es una copia de la elegida; las miniaturas siguen en vivo.
function watch(seat) {
  watching = seat;
  screens.forEach((s, i) => { s.figure.hidden = i === seat; });
  $('main-label').textContent = screens[seat].label;
  paintMain();
  room?.watch(seat);
}

const mainContext = $('main-canvas').getContext('2d', { alpha: false });

function paintMain() {
  const screen = screens[watching];
  if (screen) mainContext.drawImage(screen.canvas, 0, 0);
}

$('main-screen').onclick = () => watch(mySeat);

// Se dibuja al ritmo de la pantalla, no del emulador: sin cortes ni trabajo
// de más. Las miniaturas se refrescan uno de cada cuatro fotogramas.
function paint() {
  requestAnimationFrame(paint);
  if (!source) return;
  const engine = source;
  source = null;
  const thumbs = paints++ % 4 === 0;
  screens.forEach((s, seat) => {
    if (seat !== watching && !thumbs) return;
    s.image.data.set(engine.video(seat));
    s.ctx.putImageData(s.image, 0, 0);
  });
  paintMain();
}
requestAnimationFrame(paint);

// ---- Cable ----

function drawCable(groups) {
  if (names.length < 2) {
    $('cable-state').textContent = 'Juegas solo: no hay cable.';
    $('cable-buttons').replaceChildren();
    return;
  }
  const parts = [0, 1].map((g) => names.filter((_, i) => groups[i] === g)).filter((list) => list.length > 1);
  $('cable-state').textContent = `Conectados: ${parts.map((list) => list.join(' + ')).join('  ·  ')}`;
  const button = (text, request) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.onclick = () => {
      room.link(request);
      if (request.req === 'pair') status('Petición enviada. Esperando respuesta…');
      setTimeout(() => status(''), 3000);
    };
    return b;
  };
  const buttons = names
    .map((name, seat) => (seat === mySeat ? null : button(`Solo con ${name}`, { req: 'pair', with: seat })))
    .filter(Boolean);
  if (names.length > 2) buttons.push(button('Conectar a todos', { req: 'all' }));
  $('cable-buttons').replaceChildren(...(names.length > 2 ? buttons : []));
}

// ---- Avisos que llegan de la sala ----

const ui = {
  lobby({ code, mode, names: list, host }) {
    show('lobby');
    $('lobby-code').textContent = code;
    $('lobby-mode').textContent = mode === 'video' ? 'Modo B · emula el anfitrión' : 'Modo A · todos emulan';
    $('lobby-players').replaceChildren(...list.map((name) => Object.assign(document.createElement('li'), { textContent: name })));
    $('start').hidden = !host;
  },
  start({ seat, names: list, groups, host }) {
    mySeat = seat;
    names = list;
    show('game');
    buildScreens(list.length);
    watch(seat);
    drawCable(groups);
    $('speed').hidden = !host;
    $('speed').value = '1';
    navigator.wakeLock?.request('screen').then((lock) => { wakeLock = lock; }).catch(() => {});
  },
  frame(engine) {
    source = engine;
  },
  image(seat, bitmap) {
    screens[seat]?.ctx.drawImage(bitmap, 0, 0);
    if (seat === watching) paintMain();
  },
  audio: (pcm, rate, channels) => audio.play(pcm, rate, channels),
  cable: drawCable,
  chat({ from, text }) {
    const item = document.createElement('li');
    item.append(Object.assign(document.createElement('b'), { textContent: `${from}: ` }), text);
    $('chat-log').append(item);
    $('chat-log').scrollTop = $('chat-log').scrollHeight;
    if ($('panel').hidden) $('toggle-panel').textContent = 'Cable y chat •';
  },
  ask(from) {
    $('ask-text').textContent = `${names[from]} quiere conectar el cable solo contigo (intercambio o combate).`;
    $('ask').hidden = false;
    $('ask-yes').onclick = () => { room.link({ req: 'accept', with: from }); $('ask').hidden = true; };
    $('ask-no').onclick = () => { room.link({ req: 'decline', with: from }); $('ask').hidden = true; };
  },
  status,
  stats({ fps, ping, behind }) {
    const parts = [`${fps} fps`];
    if (ping !== null) parts.push(`ping ${ping} ms`);
    if (behind > 10) parts.push(`atrasado ${behind}`);
    $('stats').textContent = parts.join(' · ');
  },
  save(bytes) {
    const player = room.name;
    writing = writing.then(async () => {
      try {
        await store.putSave(bytes);
      } catch (_) {
        status('No se pudo guardar en este dispositivo. Descarga tu partida.');
        await store.backupToPc(player, bytes);
        return;
      }
      const onPc = await store.backupToPc(player, bytes);
      status(onPc ? 'Partida guardada (dispositivo y PC)' : 'Partida guardada en este dispositivo');
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => status(''), 3000);
    });
  },
};

// ---- Botones ----

async function enter(create) {
  audio.unlock();
  const name = $('name').value.trim();
  const code = $('code').value.trim();
  if (!name) { status('Escribe tu nombre'); return; }
  const mode = document.querySelector('input[name="mode"]:checked').value;
  if (create && !rom) { status('Elige primero tu ROM'); return; }
  if (!create && code.length !== 6) { status('El código tiene 6 caracteres'); return; }
  localStorage.setItem('name', name);
  $('create').disabled = $('join').disabled = true;
  status('Conectando…');
  try {
    const save = (await store.getFile('save'))?.bytes || null;
    const options = { ui, name, save, mode, code, rom: rom?.bytes, romHash: rom?.hash || null };
    room = create ? new HostRoom(options) : new GuestRoom(options);
    status('');
    await room.open();
  } catch (err) {
    room?.close();
    room = null;
    status(err.message || 'No se pudo conectar');
  }
  $('create').disabled = $('join').disabled = false;
}

$('create').onclick = () => enter(true);
$('join').onclick = () => enter(false);
$('start').onclick = async () => {
  audio.unlock();
  $('start').disabled = true;
  try {
    await room.start();
  } catch (err) {
    status(err.message);
  }
  $('start').disabled = false;
};
$('copy').onclick = async () => {
  const url = new URL(location.href);
  url.search = `?sala=${room.code}`;
  try {
    await navigator.clipboard.writeText(url.href);
    $('copy').textContent = 'Enlace copiado';
  } catch (_) {
    prompt('Copia este enlace', url.href); // http sin portapapeles
  }
};
$('toggle-panel').onclick = () => {
  $('panel').hidden = !$('panel').hidden;
  $('toggle-panel').textContent = 'Cable y chat';
};
$('mute').onclick = () => {
  audio.unlock();
  audio.muted = !audio.muted;
  $('mute').textContent = audio.muted ? 'Sonido: no' : 'Sonido: sí';
};
$('fullscreen').onclick = () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
};
$('speed').onchange = (e) => { room.setSpeed(Number(e.target.value)); e.target.blur(); };
$('leave').onclick = async () => {
  if (!confirm('¿Salir? Guarda antes dentro del juego.')) return;
  room?.flush();
  await writing;
  room?.close();
  room = null;
  location.reload();
};
$('chat-form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (text) room.chat(text);
  $('chat-input').value = '';
};
document.addEventListener('pointerdown', () => { if (room) audio.unlock(); });
window.addEventListener('beforeunload', (e) => {
  if (!room?.started) return;
  room.flush();
  e.preventDefault();
});
window.addEventListener('pagehide', () => room?.flush());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) room?.flush(); // el móvil puede cerrar la pestaña sin avisar
  if (!document.hidden && wakeLock?.released) {
    navigator.wakeLock.request('screen').then((lock) => { wakeLock = lock; }).catch(() => {});
  }
});

// ---- Arranque ----

initInput($('touch'));
// En un hosting estático no hay copia en el PC.
$('save-pc').hidden = location.hostname.endsWith('.github.io');
$('name').value = localStorage.getItem('name') || '';
$('code').value = new URLSearchParams(location.search).get('sala') || '';
navigator.storage?.persist?.(); // que el navegador no borre las partidas
store.getFile('rom').then((saved) => { rom = saved || null; return refreshFiles(); })
  .catch(() => status('Este navegador no permite guardar archivos (¿modo privado?)'));
