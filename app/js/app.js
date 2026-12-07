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
let teams = []; // equipo y combate de cada asiento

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
    return { canvas, ctx, figure, caption, label: caption.textContent, image: ctx.createImageData(WIDTH, HEIGHT) };
  });
  $('thumbs').replaceChildren(...screens.map((s) => s.figure));
}

// La pantalla grande es una copia de la elegida; las miniaturas siguen en vivo.
function watch(seat) {
  watching = seat;
  screens.forEach((s, i) => { s.figure.hidden = i === seat; });
  drawTeams();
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

// ---- Cajón de amigos (móvil en horizontal) ----

function openDrawer(open) {
  $('side').classList.toggle('open', open);
  $('edge').setAttribute('aria-expanded', open);
}

const drawerOpen = () => $('side').classList.contains('open');

// Deslizar hacia la izquierda desde el borde abre; hacia la derecha cierra.
// Tocar la pestaña también sirve, por si el sistema se queda con el gesto.
function swipe(element, onTap) {
  let from = null;
  element.addEventListener('pointerdown', (e) => {
    from = { x: e.clientX, y: e.clientY };
  });
  element.addEventListener('pointerup', (e) => {
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    from = null;
    if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy)) openDrawer(dx < 0);
    else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) onTap?.();
  });
  element.addEventListener('pointercancel', () => { from = null; });
}

swipe($('edge'), () => openDrawer(!drawerOpen()));
swipe($('side'));
// El gesto termina fuera de la franja: que el final le llegue igualmente.
$('edge').addEventListener('pointerdown', (e) => e.currentTarget.setPointerCapture(e.pointerId));
$('edge').onclick = (e) => { if (!e.detail) openDrawer(!drawerOpen()); }; // teclado
document.addEventListener('pointerdown', (e) => {
  if (drawerOpen() && !e.target.closest('#side, #edge, #menu, #battle, #game header')) openDrawer(false);
});
$('menu').onclick = () => openDrawer(!drawerOpen());

// ---- Equipos y combates ----

function drawTeams() {
  screens.forEach((s, seat) => {
    s.caption.textContent = teams[seat]?.battle ? `⚔ ${s.label} · en combate` : s.label;
  });
  if (screens[watching]) $('main-label').textContent = screens[watching].caption.textContent;
  const list = teams[watching]?.team || [];
  $('team').replaceChildren(...list.map((mon) => {
    const item = document.createElement('li');
    item.className = mon.hp ? '' : 'fainted';
    item.title = mon.species;
    const name = Object.assign(document.createElement('b'), { textContent: mon.name });
    const info = Object.assign(document.createElement('span'), { textContent: `Nv ${mon.level} · ${mon.hp}/${mon.max}` });
    const bar = document.createElement('meter');
    Object.assign(bar, { min: 0, max: mon.max, low: mon.max * 0.2, high: mon.max * 0.5, optimum: mon.max, value: mon.hp });
    item.append(name, info, bar);
    return item;
  }));
}

function showTeams(next) {
  next.forEach((entry, seat) => {
    if (seat !== mySeat && entry?.battle && !teams[seat]?.battle) alertBattle(seat);
  });
  teams = next;
  drawTeams();
}

function alertBattle(seat) {
  const toast = $('battle');
  toast.textContent = `⚔ ${names[seat]} está en combate · tocar para ver`;
  toast.hidden = false;
  toast.onclick = () => { watch(seat); toast.hidden = true; };
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toast.hidden = true; }, 6000);
}

// ---- Mensajes sobre la pantalla ----

const LANES = 6;
const COLORS = ['#ffffff', '#ffe66d', '#7ee8fa', '#ff9ecb'];
const laneBusyUntil = new Array(LANES).fill(0);

// Cruza de derecha a izquierda por la fila que lleve más tiempo libre.
function fly(from, text) {
  const layer = $('danmaku');
  if (!layer.clientWidth || layer.childElementCount > 30) return;
  const item = document.createElement('span');
  item.textContent = text;
  item.title = from;
  item.style.color = COLORS[Math.max(0, names.indexOf(from)) % COLORS.length];
  const now = performance.now();
  const lane = laneBusyUntil.indexOf(Math.min(...laneBusyUntil));
  item.style.top = `${(lane * 100) / LANES}%`;
  layer.append(item);
  const distance = layer.clientWidth + item.offsetWidth;
  const duration = 6000;
  laneBusyUntil[lane] = now + (duration * (item.offsetWidth + 24)) / distance;
  item.animate(
    [{ transform: `translateX(${layer.clientWidth}px)` }, { transform: `translateX(${-item.offsetWidth}px)` }],
    { duration, easing: 'linear' },
  ).onfinish = () => item.remove();
}

// T abre el chat sin soltar el teclado.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyT' || $('game').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  e.preventDefault();
  $('panel').hidden = false;
  $('toggle-panel').textContent = 'Cable y chat';
  $('chat-input').focus();
});
$('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') e.target.blur(); });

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
    teams = [];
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
  teams: showTeams,
  chat({ from, text }) {
    if (from !== 'Sala') fly(from, text);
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
  openDrawer(false); // en móvil, que el menú no tape el panel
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
  $('chat-input').blur(); // las teclas vuelven al juego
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
