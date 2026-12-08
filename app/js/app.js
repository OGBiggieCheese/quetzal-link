// Interfaz: une las pantallas de la página con la sala.
import { WIDTH, HEIGHT } from './engine.js';
import { AudioOut } from './media.js';
import { celebrate } from './sparkle.js';
import { tradeFx } from './swapfx.js';
import { guide } from './arrow.js';
import { openClub, addFame } from './club.js';
import { coinRain, koCard, winnerCard } from './effects.js';
import { clock, winnerText } from './challenge.js';
import { createTeamReader } from './team.js';
import { initInput, PAD_BUTTONS, configurePad, listenPad, savePad } from './input.js';
import { HostRoom, GuestRoom } from './room.js';
import * as store from './store.js';
import { createFaces } from './faces.js';
import { loadEmotes, isEmote, emoteNames, emoteImage, remember, withEmotes } from './emotes.js';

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
let pings = []; // ms de cada asiento contra el anfitrión

function show(id) {
  for (const view of ['home', 'lobby', 'game']) $(view).hidden = view !== id;
}

function status(text, saved = false) {
  $('status').classList.toggle('saved', saved);
  $('status').textContent = text;
  $('status').hidden = !text;
  // Mientras se carga, el primer Pokémon del equipo camina sobre el mensaje.
  const loading = /^(Conectando|Recuperando|Cargando|Descargando|Entrando|Esperando a que (carguen|se libere))/.test(text);
  $('status').classList.toggle('loading', loading);
  if (!loading) return;
  const walker = document.createElement('span');
  walker.className = 'walker';
  const buddy = localStorage.getItem('buddy');
  if (buddy) walker.append(Object.assign(new Image(), { src: buddy, alt: '' }));
  else walker.classList.add('ball');
  $('status').prepend(walker);
}

// ---- Archivos ----

async function refreshFiles() {
  $('rom-info').textContent = rom ? rom.name : 'Elegir .gba';
  $('rom-file').parentElement.classList.toggle('ok', !!rom);
  const save = await store.getFile('save');
  $('save-file').parentElement.classList.toggle('ok', !!save);
  $('save-info').textContent = save
    ? `Guardada ${new Date(save.date).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })}`
    : 'Nueva (o elegir .sav)';
  $('save-export').disabled = !save;
  $('save-remove').hidden = !save;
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
  e.target.value = ''; // así se puede volver a elegir el mismo archivo
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 512 || bytes.length > 200000) {
    status('Ese archivo no parece una partida de GBA');
    return;
  }
  await store.putSave(bytes);
  await dropSession();
  status('');
  refreshFiles();
};

$('save-remove').onclick = async () => {
  if (!confirm('¿Quitar esta partida y empezar de cero? Podrás recuperarla en el menú ≡.')) return;
  await store.removeSave();
  await dropSession();
  refreshFiles();
};

async function showFolder() {
  const dir = await store.getFile('folder').catch(() => null);
  $('folder').textContent = dir ? 'Cambiar carpeta' : 'Elegir carpeta';
  $('folder-info').textContent = dir
    ? `Cada vez que guardes, se copia en «${dir.name}» como Quetzal y la fecha.`
    : 'Cada vez que guardes, tu partida se copia ahí.';
}
if (window.showDirectoryPicker) {
  $('folder-box').hidden = false;
  showFolder();
}
$('folder').onclick = async () => {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'quetzal', mode: 'readwrite' });
  } catch (_) {
    return; // se cerró sin elegir
  }
  await store.putFile('folder', dir);
  const save = await store.getFile('save');
  if (save) await store.copyToFolder(save.bytes);
  showFolder();
};

$('save-export').onclick = async () => {
  const save = await store.getFile('save');
  if (save) download(save.bytes, 'quetzal.sav');
};

function download(bytes, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([bytes]));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$('save-restore').onclick = async () => {
  const entry = (await store.history())[$('save-history').value];
  if (!entry || !confirm('¿Usar esta versión como tu partida actual? La actual quedará en el historial.')) return;
  await store.putSave(entry.bytes);
  await dropSession();
  refreshFiles();
};

$('save-pc').onclick = async () => {
  const name = $('name').value.trim();
  if (!name) { status('Escribe tu nombre: la copia se busca por él'); return; }
  const bytes = await store.fetchFromPc(name);
  if (!bytes) { status('No hay copia en el PC con ese nombre'); return; }
  if (!confirm('¿Sustituir la partida de este dispositivo por la última copia del PC? La actual quedará en el historial.')) return;
  await store.putSave(bytes);
  await dropSession();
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
  if (drawerOpen() && !e.target.closest('#side, #edge, #menu, #battle, #sparkle, #club, #contest, #game header')) openDrawer(false);
});
$('menu').onclick = () => openDrawer(!drawerOpen());

// ---- Equipos y combates ----

// Un color fijo por asiento, igual en pantallas, sala, chat y mensajes.
const COLORS = ['#6fd3b2', '#ffe66d', '#7ee8fa', '#ff9ecb'];
const colorOf = (seat) => COLORS[seat % COLORS.length];
const pingLevel = (ms) => (ms === -1 || ms >= 200 ? 'bad' : ms >= 100 ? 'fair' : 'good');

const pingText = (seat) => {
  const ms = pings[seat];
  if (ms === -1) return 'sin conexión';
  return Number.isFinite(ms) ? `${ms} ms` : '';
};

function drawLobbyPings() {
  [...$('lobby-players').children].forEach((item, seat) => {
    const ping = pingText(seat);
    item.style.color = colorOf(seat);
    if (ping) {
      item.dataset.ping = ping;
      item.dataset.level = pingLevel(pings[seat]);
    } else {
      delete item.dataset.ping;
      delete item.dataset.level;
    }
  });
}

function drawCaptions() {
  screens.forEach((s, seat) => {
    const label = teams[seat]?.battle ? `⚔ ${s.label} · en combate` : s.label;
    const ping = pingText(seat);
    const name = Object.assign(document.createElement('span'), { textContent: label });
    name.style.color = colorOf(seat);
    s.caption.replaceChildren(name);
    if (!ping) return;
    s.caption.append(' · ', Object.assign(document.createElement('span'), { textContent: ping, className: `ping-${pingLevel(pings[seat])}` }));
  });
  if (screens[watching]) $('main-label').replaceChildren(...[...screens[watching].caption.childNodes].map((node) => node.cloneNode(true)));
}

const money = (value) => `₽ ${value.toLocaleString('es')}`;

// Ficha del jugador cuya pantalla se mira.
function drawTrainer() {
  const card = teams[watching]?.trainer;
  $('trainer').hidden = !card;
  if (!card) return;
  const name = Object.assign(document.createElement('b'), { textContent: names[watching] });
  name.style.color = colorOf(watching);
  $('trainer').replaceChildren(name, ` · 🏅 ${card.badges}/8 · ${money(card.money)} · ${card.hours} h ${card.minutes} min`);
}

// ---- Resumen de la sesión ----

// Se guarda en la pestaña: recargar no lo pone a cero.
let tally = null; // { code, since, players: { nombre: {...} } }

function startTally(code) {
  if (tally?.code === code) return;
  try {
    tally = JSON.parse(sessionStorage.getItem(`summary:${code}`));
  } catch (_) {
    tally = null;
  }
  tally ||= { code, since: Date.now(), players: {} };
}

// Compara cada lectura de equipos con lo que se vio antes.
function countSession(next) {
  if (!tally) return;
  next.forEach((entry, seat) => {
    if (!entry || !names[seat]) return;
    const player = tally.players[names[seat]] ||= { battles: 0, faints: 0, mons: {}, battle: false, badges: null, gained: 0 };
    if (entry.battle && !player.battle) player.battles++;
    player.battle = entry.battle;
    for (const mon of entry.team) {
      const seen = player.mons[mon.id] ||= { first: mon.level, top: mon.level, hp: mon.hp };
      seen.top = Math.max(seen.top, mon.level);
      if (seen.hp > 0 && mon.hp === 0) player.faints++;
      seen.hp = mon.hp;
    }
    if (entry.trainer) {
      player.badges ??= entry.trainer.badges;
      player.gained = Math.max(player.gained, entry.trainer.badges - player.badges);
    }
  });
  sessionStorage.setItem(`summary:${tally.code}`, JSON.stringify(tally));
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function summaryLines() {
  return Object.entries(tally?.players || {}).map(([name, p]) => {
    const levels = Object.values(p.mons).reduce((total, m) => total + m.top - m.first, 0);
    const parts = [
      plural(p.battles, 'combate', 'combates'),
      plural(levels, 'nivel subido', 'niveles subidos'),
      plural(p.faints, 'debilitado', 'debilitados'),
    ];
    if (p.gained) parts.push(plural(p.gained, 'medalla nueva', 'medallas nuevas'));
    return { name, text: parts.join(' · '), levels };
  }).sort((a, b) => b.levels - a.levels);
}

// Muestra el resumen y avisa cuando se cierra.
function showSummary(done) {
  const lines = summaryLines();
  if (!lines.length) {
    done();
    return;
  }
  const minutes = Math.max(1, Math.round((Date.now() - tally.since) / 60000));
  const time = minutes < 60 ? plural(minutes, 'minuto', 'minutos') : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  $('summary-time').textContent = `Jugaron ${time}.`;
  $('summary-list').replaceChildren(...lines.map(({ name, text }) => {
    const item = document.createElement('li');
    const who = Object.assign(document.createElement('b'), { textContent: name });
    if (names.includes(name)) who.style.color = colorOf(names.indexOf(name));
    item.append(who, Object.assign(document.createElement('span'), { textContent: text }));
    return item;
  }));
  const plain = [`Quetzal Link: jugamos ${time}`, ...lines.map((l) => `${l.name}: ${l.text}`)].join('\n');
  $('summary-copy').onclick = () => copyText($('summary-copy'), plain, 'Copiado', 'Copia el resumen');
  $('summary-close').onclick = () => $('summary').close();
  $('summary').onclose = () => {
    sessionStorage.removeItem(`summary:${tally.code}`);
    done();
  };
  $('summary').showModal();
}

// La cara sale de la ROM de este dispositivo. Sin ROM, la tarjeta va sin ella.
let faces = null; // { hash, get }
function faceOf(mon, options) {
  if (!rom || !mon.dex) return null;
  if (faces?.hash !== rom.hash) faces = { hash: rom.hash, get: createFaces(rom.bytes) };
  return faces.get(mon.dex, options);
}

function drawTeams() {
  drawCaptions();
  drawTrainer();
  const list = teams[watching]?.team || [];
  $('team').replaceChildren(...list.map((mon) => {
    const item = document.createElement('li');
    item.className = mon.hp ? '' : 'fainted';
    item.title = mon.species;
    const name = Object.assign(document.createElement('b'), { textContent: mon.name });
    const info = Object.assign(document.createElement('span'), { textContent: `Nv ${mon.level} · ${mon.hp}/${mon.max}` });
    const bar = document.createElement('meter');
    Object.assign(bar, { min: 0, max: mon.max, low: mon.max * 0.2, high: mon.max * 0.5, optimum: mon.max, value: mon.hp });
    const text = document.createElement('div');
    text.append(name, info, bar);
    const face = faceOf(mon);
    if (face) item.append(Object.assign(new Image(), { src: face, alt: mon.species, className: 'face' }));
    item.append(text);
    return item;
  }));
}

// Se recuerda el primero del equipo para la pantalla de carga.
let buddyDex = 0;
function keepBuddy(lead) {
  if (!lead || lead.dex === buddyDex) return;
  const face = faceOf(lead, { full: true });
  if (!face) return;
  buddyDex = lead.dex;
  localStorage.setItem('buddy', face);
}

let challenge = null; // último marcador recibido del anfitrión
const clubData = () => ({ names, teams, colorOf, faceOf, money, challenge, act: (action) => room.challenge(action) });

// Marcador pequeño arriba del juego mientras dura el reto.
function showChallenge(state) {
  const started = state && !state.done && (!challenge || challenge.done);
  const ended = state?.done && challenge && !challenge.done;
  challenge = state;
  const pill = $('contest');
  pill.hidden = !state || state.done;
  if (!pill.hidden) {
    const first = state.scores[0];
    pill.textContent = `🏁 ${clock(state.left)} · ${first.points ? `${first.name} ${first.points} pts` : 'sin puntos'}`;
  }
  if (started) audio.jingle('join');
  if (ended) {
    const { title, detail } = winnerText(state);
    winnerCard($('main-screen'), title, detail);
    audio.jingle('badge');
  }
  if ($('club').open && $('club').dataset.shown === 'contest') openClub(clubData(), 'contest');
}
$('contest').onclick = () => openClub(clubData(), 'contest');
$('club-open').onclick = () => openClub(clubData(), 'card', watching);
$('trainer').onclick = () => openClub(clubData(), 'card', watching);

function showTeams(next) {
  keepBuddy(next[mySeat]?.team?.[0]);
  // K.O.: tenía alguno en pie y ahora no le queda ninguno.
  next.forEach((entry, seat) => {
    if (!teams[seat]?.team?.some((m) => m.hp) || !entry?.team?.length || entry.team.some((m) => m.hp)) return;
    koCard($('main-screen'), seat === mySeat ? 'Te quedaste sin Pokémon' : `${names[seat]} se quedó sin Pokémon`, entry.team.map((m) => faceOf(m, { full: true })));
    audio.jingle('ko');
  });
  next.forEach((entry, seat) => {
    const before = teams[seat]?.trainer?.badges;
    if (before === undefined || entry?.trainer?.badges !== before + 1) return;
    audio.jingle('badge');
    notice(`🏅 ¡${names[seat]} ganó una medalla!`);
  });
  next.forEach((entry, seat) => {
    if (seat !== mySeat && entry?.battle && !teams[seat]?.battle) alertBattle(seat);
  });
  alertRare(teams, next);
  teams = next;
  countSession(next);
  drawTeams();
}

// Cada shiny o radiante se avisa una vez. Si desaparece un momento (un combate,
// cambiar de pantalla) y vuelve antes de dos minutos, no se repite.
const RARE_REPEAT_MS = 120000;
const rareSeen = new Map();
const rareKind = (m) => (m.shiny && m.radiant ? 'Shiny radiante' : m.radiant ? 'Radiante' : 'Shiny');
function alertRare(before, next) {
  const now = Date.now();
  const keys = (entry, seat) => (entry?.rare || []).map((m) => ({ ...m, key: `${seat}.${m.key}` }));
  before.forEach((entry, seat) => keys(entry, seat).forEach((m) => rareSeen.set(m.key, now)));
  next.forEach((entry, seat) => {
    const fresh = keys(entry, seat).filter((m) => !(now - rareSeen.get(m.key) < RARE_REPEAT_MS));
    keys(entry, seat).forEach((m) => rareSeen.set(m.key, now));
    if (!fresh.length) return;
    // Al salón de la fama (la clave sin el asiento, que puede cambiar).
    addFame(fresh.map((m) => ({
      key: m.key.slice(m.key.indexOf('.') + 1),
      who: names[seat], name: m.name, shiny: m.shiny, radiant: m.radiant,
      image: faceOf(m, { shiny: m.shiny, full: true }),
    })));
    const who = seat === mySeat ? 'en tu mapa' : `cerca de ${names[seat]}`;
    party(seat, fresh, who);
  });
}

// Tarjeta en la esquina y campanitas; si es en tu mapa, además vibra. Al tocarla
// se mira la pantalla de quien lo tiene.
function party(seat, found, who) {
  const mine = seat === mySeat;
  // Se celebra el más raro; los demás quedan en el cartel.
  const best = [...found].sort((a, b) => (b.shiny + b.radiant * 2) - (a.shiny + a.radiant * 2))[0];
  const more = found.length > 1 ? ` y ${found.length - 1} más` : '';
  celebrate({
    anchor: $('main-screen'),
    title: `¡${rareKind(best).toUpperCase()}!`,
    detail: `${best.name}${more} ${who}`,
    image: faceOf(best, { shiny: best.shiny, full: true }),
    radiant: best.radiant,
    onClick: () => watch(seat),
  });
  audio.chime(best.radiant);
  // Si había un aviso de combate puesto, se quita y vuelve después.
  if (!$('battle').hidden) alertBattle($('battle').seat);
  if (mine) navigator.vibrate?.([90, 60, 90, 60, 250]);
}

// El aviso de shiny o radiante manda: mientras está, el de combate espera.
function alertBattle(seat) {
  const toast = $('battle');
  toast.seat = seat;
  clearTimeout(toast.timer);
  if ($('sparkle')) {
    toast.hidden = true;
    toast.timer = setTimeout(() => { if (teams[seat]?.battle) alertBattle(seat); }, 500);
    return;
  }
  toast.textContent = `⚔ ${names[seat]} en combate · ver`;
  toast.hidden = false;
  toast.onclick = () => { watch(seat); toast.hidden = true; };
  toast.timer = setTimeout(() => { toast.hidden = true; }, 6000);
}

// La flecha sigue a la pantalla que se está mirando. Se lee de la consola propia
// varias veces por segundo; sin ella (modo vídeo), de lo que manda el anfitrión.
let spotter = null; // { hash, read }
setInterval(() => {
  if ($('game').hidden || !room) { guide($('main-canvas'), []); return; }
  if (rom && spotter?.hash !== rom.hash) spotter = { hash: rom.hash, read: createTeamReader(rom.bytes) };
  const engine = room.engine;
  const entry = engine && spotter?.read ? spotter.read(engine.wram(watching), engine.iwram(watching)) : teams[watching];
  guide($('main-canvas'), entry?.rare || []);
}, 150);

// ---- Mensajes sobre la pantalla ----

const LANES = 6;
const laneBusyUntil = new Array(LANES).fill(0);

// Cruza de derecha a izquierda por la fila que lleve más tiempo libre.
function fly(from, text) {
  const layer = $('danmaku');
  if (!layer.clientWidth || layer.childElementCount > 30) return;
  const item = document.createElement('span');
  item.append(...withEmotes(text));
  item.title = from;
  if (isReaction(text)) {
    item.className = 'reaction';
    item.append(Object.assign(document.createElement('small'), { textContent: from }));
  }
  item.style.color = colorOf(Math.max(0, names.indexOf(from)));
  const now = performance.now();
  // Los grandes ocupan dos filas.
  const tall = item.className === 'reaction';
  const lanes = laneBusyUntil.slice(0, tall ? LANES - 1 : LANES);
  const lane = lanes.indexOf(Math.min(...lanes));
  item.style.top = `${(lane * 100) / LANES}%`;
  layer.append(item);
  const distance = layer.clientWidth + item.offsetWidth;
  const duration = 6000;
  laneBusyUntil[lane] = now + (duration * (item.offsetWidth + 24)) / distance;
  if (tall) laneBusyUntil[lane + 1] = laneBusyUntil[lane];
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

// ---- Reacciones rápidas ----

// Viajan como un mensaje de chat de un solo símbolo.
const REACTIONS = ['😂', '🔥', '😱', '👏', '💀', '❤️'];
let reactedAt = 0;

// Un emoji de la barra o un emote solo se ve en grande.
const isReaction = (text) => REACTIONS.includes(text) || isEmote(text);

const emoteGrid = Object.assign(document.createElement('div'), { id: 'emotes', hidden: true });

function closeReactions() {
  $('reactions').classList.remove('open');
  emoteGrid.hidden = true;
}

function react(symbol) {
  closeReactions();
  if (!room || !symbol || performance.now() - reactedAt < 600) return;
  reactedAt = performance.now();
  if (isEmote(symbol)) remember(symbol);
  room.chat(symbol);
}

function reactionButton(content, title, onClick) {
  const button = Object.assign(document.createElement('button'), { type: 'button', title });
  button.append(content);
  button.onclick = () => { button.blur(); onClick(); };
  return button;
}

// Las imágenes se piden al abrir la cuadrícula, no antes.
async function showEmotes() {
  emoteGrid.hidden = false;
  emoteGrid.textContent = 'Cargando emotes…';
  try {
    await loadEmotes();
  } catch (_) {
    emoteGrid.textContent = 'No se pudieron cargar los emotes de 7TV.';
    return;
  }
  emoteGrid.replaceChildren(...emoteNames().map((name) => reactionButton(emoteImage(name, '1x'), name, () => react(name))));
}

const moreEmotes = reactionButton('Emotes', 'Emotes de 7TV', () => {
  if (emoteGrid.hidden) showEmotes();
  else emoteGrid.hidden = true;
});
moreEmotes.id = 'more-emotes';
$('reactions').replaceChildren(
  ...REACTIONS.map((symbol, i) => reactionButton(symbol, `Tecla ${i + 1}`, () => react(symbol))),
  moreEmotes,
  emoteGrid,
);
$('react').onclick = () => {
  if ($('reactions').classList.toggle('open')) showEmotes();
  else closeReactions();
};
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#reactions, #react')) closeReactions();
});
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('game').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (/^(Digit|Numpad)[1-6]$/.test(e.code)) react(REACTIONS[Number(e.code.slice(-1)) - 1]);
});

// ---- Intercambio desde la web ----

const monText = (mon) => (mon ? `${mon.name} (Nv ${mon.level})` : 'un Pokémon');
const monById = (seat, id) => teams[seat]?.team.find((mon) => mon.id === id);

function drawTradeButtons() {
  $('trade-section').hidden = names.length < 2;
  const button = (textContent, onclick) => Object.assign(document.createElement('button'), { type: 'button', textContent, onclick });
  $('trade-buttons').replaceChildren(...names.flatMap((name, seat) => (seat === mySeat ? [] : [
    button(`Cambiar con ${name}`, () => offerTrade(seat)),
    button(`Donar a ${name}`, () => offerGift(seat)),
  ])));
}

// Una sola ventana para los tres pasos. Sin `pick` ni `yes`, solo se puede cancelar.
function tradeWindow({ text, pick, yes, yesText = 'Intercambiar', no }) {
  const box = $('trade');
  $('trade-text').textContent = text;
  $('trade-list').replaceChildren(...(pick ? teams[mySeat].team : []).map((mon) => {
    const button = Object.assign(document.createElement('button'), { type: 'button' });
    const face = faceOf(mon);
    if (face) button.append(Object.assign(new Image(), { src: face, alt: '' }));
    button.append(monText(mon));
    button.onclick = () => { box.close(); pick(mon); };
    return button;
  }));
  $('trade-yes').hidden = !yes;
  $('trade-yes').textContent = yesText;
  $('trade-yes').onclick = () => { box.close(); yes(); };
  $('trade-no').onclick = () => { box.close(); no(); };
  if (!box.open) box.show();
  // Que las teclas del juego no pulsen un botón sin querer.
  document.activeElement?.blur();
}

function notice(text) {
  status(text);
  setTimeout(() => status(''), 4000);
}

function offerTrade(seat) {
  if (!teams[mySeat]?.team) { notice('Todavía no se puede leer tu equipo'); return; }
  $('panel').hidden = true;
  tradeWindow({
    text: `¿Qué Pokémon le das a ${names[seat]}?`,
    pick: (mine) => {
      room.trade({ step: 'offer', with: seat, id: mine.id });
      notice(`Oferta enviada. Esperando a ${names[seat]}…`);
    },
    no: () => {},
  });
}

function offerGift(seat) {
  if (!teams[mySeat]?.team) { notice('Todavía no se puede leer tu equipo'); return; }
  if (teams[mySeat].team.length < 2) { notice('No puedes donar tu único Pokémon'); return; }
  if (teams[seat]?.team?.length >= 6) { notice(`${names[seat]} tiene el equipo lleno: que deje un hueco`); return; }
  $('panel').hidden = true;
  tradeWindow({
    text: `¿Qué Pokémon le donas a ${names[seat]}?`,
    pick: (mine) => tradeWindow({
      text: `¿Donar ${monText(mine)} a ${names[seat]}? No recibes nada a cambio.`,
      yesText: 'Donar',
      yes: () => {
        room.trade({ step: 'offer', with: seat, id: mine.id, gift: true });
        notice(`Esperando a que ${names[seat]} lo acepte…`);
      },
      no: () => {},
    }),
    no: () => {},
  });
}

function onTrade({ step, from, id, give, gift }) {
  const no = () => room.trade({ step: 'no', with: from });
  if (step === 'offer' && gift) {
    tradeWindow({
      text: `${names[from]} te quiere donar ${monText(monById(from, id))}. ¿Lo aceptas?`,
      yesText: 'Aceptar',
      yes: () => room.trade({ step: 'answer', with: from, id }),
      no,
    });
  } else if (step === 'offer') {
    if (!teams[mySeat]?.team) { no(); return; }
    tradeWindow({
      text: `${names[from]} te ofrece ${monText(monById(from, id))}. ¿Qué le das a cambio?`,
      pick: (mine) => {
        room.trade({ step: 'answer', with: from, id, give: mine.id });
        notice(`Esperando a que ${names[from]} confirme…`);
      },
      no,
    });
  } else if (step === 'answer') {
    tradeWindow({
      text: `${names[from]} da ${monText(monById(from, give))} a cambio de tu ${monText(monById(mySeat, id))}. ¿Hacer el intercambio?`,
      yes: () => room.trade({ step: 'confirm', with: from }),
      no,
    });
  } else {
    $('trade').close();
    notice(`El intercambio con ${names[from]} se canceló`);
  }
}

// ---- Dinero ----

for (const button of document.querySelectorAll('[data-money]')) {
  button.onclick = () => {
    room?.money(Number(button.dataset.money));
    button.blur(); // que Enter siga siendo del juego
  };
}

// ---- Cable ----

function drawCable(groups) {
  drawTradeButtons();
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
  // El juego recibido del anfitrión queda guardado como si lo hubieras elegido.
  rom(received) {
    rom = received;
    store.putFile('rom', rom).catch(() => status('No se pudo guardar el juego en este dispositivo'));
    refreshFiles();
  },
  sending(count) {
    $('start').disabled = count > 0;
    status(count ? 'Enviando el juego… espera antes de empezar.' : '');
  },
  lobby({ code, mode, names: list, host }) {
    if (names.length && list.length > names.length) audio.jingle('join');
    names = list;
    show('lobby');
    $('lobby-code').textContent = code;
    $('lobby-mode').textContent = mode === 'video' ? 'Modo B · emula el anfitrión' : 'Modo A · todos emulan';
    $('lobby-players').replaceChildren(...list.map((name) => Object.assign(document.createElement('li'), { textContent: name })));
    drawLobbyPings();
    $('start').hidden = !host;
    if (host) localStorage.setItem('last-room', JSON.stringify({ code, mode, at: Date.now() }));
    else $('lobby-mode').textContent += ' · El anfitrión guarda una copia de tu partida.';
  },
  friendSave(name, bytes) {
    writing = writing.then(() => store.putFriendSave(name, bytes))
      .catch(() => status(`No se pudo guardar la copia de ${name}`));
  },
  start({ seat, names: list, groups, host }) {
    if (names.length && list.length > names.length) audio.jingle('join');
    mySeat = seat;
    names = list;
    show('game');
    loadEmotes().catch(() => {}); // para ver como imagen los que manden los demás
    teams = [];
    showChallenge(null);
    $('trade').close();
    startTally(room.code);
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
  trade: onTrade,
  challenge: showChallenge,
  paid({ seat, amount }) {
    if (seat !== mySeat) return;
    coinRain($('main-screen'), amount);
    audio.jingle('coins');
  },
  traded({ a, b, gift }) {
    const side = ({ who, mon }) => ({ who, name: mon?.name, image: mon ? faceOf(mon, { full: true }) : null });
    tradeFx({ anchor: $('main-screen'), a: side(a), b: side(b), gift });
    audio.jingle(gift ? 'gift' : 'trade');
  },
  pings(next) {
    pings = next;
    drawLobbyPings();
    drawCaptions();
  },
  chat({ from, text }) {
    if (from !== 'Sala') fly(from, text);
    const item = document.createElement('li');
    const author = Object.assign(document.createElement('b'), { textContent: `${from}: ` });
    if (names.includes(from)) author.style.color = colorOf(names.indexOf(from));
    item.append(author, ...withEmotes(text));
    $('chat-log').append(item);
    $('chat-log').scrollTop = $('chat-log').scrollHeight;
    if ($('panel').hidden && !isReaction(text)) $('toggle-panel').textContent = 'Cable y chat •';
  },
  session(photo) {
    writing = writing.then(() => store.putFile('session', photo)).catch(() => {});
  },
  askJoin(name, accept, decline) {
    $('ask-text').textContent = `${name} quiere unirse a la partida. Todos se detienen unos segundos.`;
    $('ask').hidden = false;
    $('ask-yes').onclick = () => { $('ask').hidden = true; accept(); };
    $('ask-no').onclick = () => { $('ask').hidden = true; decline(); };
  },
  ask(from) {
    $('ask-text').textContent = `${names[from]} quiere conectar el cable solo contigo (intercambio o combate).`;
    $('ask').hidden = false;
    $('ask-yes').onclick = () => { room.link({ req: 'accept', with: from }); $('ask').hidden = true; };
    $('ask-no').onclick = () => { room.link({ req: 'decline', with: from }); $('ask').hidden = true; };
  },
  status,
  stats({ fps, ping, behind, slowed }) {
    const parts = [`${fps} fps`];
    if (slowed) parts.push(`a x${slowed.speed.toFixed(1)}: ${slowed.by} no da más`);
    if (behind > 10) parts.push(`atrasado ${behind}`);
    $('stats').textContent = parts.join(' · ');
    if (ping !== null) $('stats').append(' · ', Object.assign(document.createElement('span'), { textContent: `ping ${ping} ms`, className: `ping-${pingLevel(ping)}` }));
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
      const file = await store.copyToFolder(bytes);
      if (file === false) status('Guardada, pero no se pudo copiar a tu carpeta. Revisa el permiso en ≡.');
      else if (file) status(`✓ Partida guardada y copiada como ${file}`, true);
      else status(onPc ? '✓ Partida guardada (dispositivo y PC)' : '✓ Partida guardada en este dispositivo', true);
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => status(''), 3000);
    });
  },
};

// ---- Botones ----

$('share-rom').checked = localStorage.getItem('share-rom') === '1';
$('share-rom').addEventListener('change', (e) => localStorage.setItem('share-rom', e.target.checked ? '1' : '0'));

async function enter(create, previous) {
  audio.unlock();
  store.askFolder().catch(() => {}); // aprovecha este clic para el permiso
  const name = $('name').value.trim();
  const code = $('code').value.trim();
  if (!name) { status('Escribe tu nombre'); return; }
  const mode = previous?.mode || document.querySelector('input[name="mode"]:checked').value;
  if (create && !rom) { status('Elige primero tu ROM'); return; }
  if (!create && code.length !== 6) { status('El código tiene 6 caracteres'); return; }
  localStorage.setItem('name', name);
  $('create').disabled = $('join').disabled = $('reopen').disabled = true;
  status('Conectando…');
  try {
    const save = (await store.getFile('save'))?.bytes || null;
    // Crear otra sala o unirse a una descarta la foto de la partida anterior.
    if (!previous?.session) await dropSession();
    const options = { ui, name, save, mode, session: previous?.session, code, reopen: previous?.code, rom: rom?.bytes, romHash: rom?.hash || null, romName: rom?.name, shareRom: $('share-rom').checked };
    room = create ? new HostRoom(options) : new GuestRoom(options);
    status('');
    await room.open();
    // El código queda en la dirección: al recargar se vuelve a entrar solo.
    if (!create) history.replaceState(null, '', `?sala=${room.code}`);
  } catch (err) {
    room?.close();
    room = null;
    status(err.message || 'No se pudo conectar');
  }
  $('create').disabled = $('join').disabled = $('reopen').disabled = false;
}

// La última sala creada aquí se puede reabrir con el mismo código durante un día.
function lastRoom() {
  try {
    const last = JSON.parse(localStorage.getItem('last-room'));
    return last && Date.now() - last.at < 86400000 && /^[A-Z0-9]{6}$/.test(last.code) ? last : null;
  } catch (_) {
    return null;
  }
}
const dropSession = () => store.putFile('session', null).catch(() => {});

// Si la última sala quedó a medias, se puede continuar donde estaba.
async function offerReopen() {
  const last = lastRoom();
  if (!last) return;
  const photo = await store.getFile('session').catch(() => null);
  const usable = photo?.code === last.code && photo.romHash === rom?.hash && Date.now() - photo.at < 86400000;
  $('reopen').textContent = usable ? `Continuar la partida ${last.code}` : `Reabrir la sala ${last.code}`;
  $('reopen').hidden = false;
  $('reopen').onclick = () => {
    if (usable) $('name').value = photo.names[0];
    enter(true, usable ? { ...last, session: photo } : last);
  };
}

async function shareRoom() {
  const url = new URL(location.href);
  url.search = `?sala=${room.code}`;
  const text = `Entra a mi sala de Quetzal Link: ${room.code}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Quetzal Link', text, url: url.href });
    } catch (_) { /* se cerró sin compartir */ }
    return;
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url.href}`)}`, '_blank', 'noopener');
}
$('share-game').onclick = () => { openDrawer(false); shareRoom(); };

async function refreshFriends() {
  const friends = await store.friendSaves();
  const options = friends.flatMap((friend) => friend.versions.map((version, i) =>
    new Option(`${friend.name} · ${new Date(version.date).toLocaleString('es')}`, `${i}:${friend.name}`)));
  $('friend-save').replaceChildren(...options);
  $('friends-box').hidden = !options.length;
}
$('friend-download').onclick = async () => {
  const [index, ...rest] = $('friend-save').value.split(':');
  const friend = (await store.friendSaves()).find((f) => f.name === rest.join(':'));
  if (friend?.versions[index]) download(friend.versions[index].bytes, `quetzal-${friend.name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.sav`);
};
refreshFriends().catch(() => {});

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
// El botón confirma un momento y vuelve a su texto.
async function copyText(button, text, done, ask) {
  const label = button.dataset.label ||= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = done;
    clearTimeout(button.timer);
    button.timer = setTimeout(() => { button.textContent = label; }, 2000);
  } catch (_) {
    prompt(ask, text); // http sin portapapeles
  }
}
$('copy-code').onclick = () => copyText($('copy-code'), room.code, 'Código copiado', 'Copia este código');
$('copy').onclick = () => {
  const url = new URL(location.href);
  url.search = `?sala=${room.code}`;
  copyText($('copy'), url.href, 'Enlace copiado', 'Copia este enlace');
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
// Los sonidos de los avisos se apagan sin quitar el del juego.
function showAlertSounds() {
  $('alert-sounds').textContent = audio.alerts ? 'Avisos: con sonido' : 'Avisos: sin sonido';
}
audio.alerts = localStorage.getItem('alert-sounds') !== '0';
showAlertSounds();
$('alert-sounds').onclick = () => {
  audio.unlock();
  audio.alerts = !audio.alerts;
  localStorage.setItem('alert-sounds', audio.alerts ? '1' : '0');
  showAlertSounds();
  audio.jingle('join'); // si quedan encendidos, se oye una muestra
};
const storedVolume = Number(localStorage.getItem('volume') ?? 100);
$('volume').value = Number.isFinite(storedVolume) ? storedVolume : 100;
audio.setVolume($('volume').value / 100);
$('volume').oninput = (e) => {
  audio.unlock();
  audio.muted = false;
  $('mute').textContent = 'Sonido: sí';
  audio.setVolume(e.target.value / 100);
  localStorage.setItem('volume', e.target.value);
};
// Que las flechas vuelvan a mover al personaje, no la barra.
$('volume').onchange = (e) => e.target.blur();

// Imagen de la pantalla que se está mirando, ampliada sin suavizar.
$('shot').onclick = () => {
  const big = Object.assign(document.createElement('canvas'), { width: WIDTH * 4, height: HEIGHT * 4 });
  const ctx = big.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage($('main-canvas'), 0, 0, big.width, big.height);
  big.toBlob(async (blob) => {
    if (!blob) return;
    const name = `quetzal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    // En el móvil, compartir permite guardarla en la galería.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => {});
      return;
    }
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }, 'image/png');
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
  history.replaceState(null, '', location.pathname); // que no vuelva a entrar solo
  showSummary(() => location.reload());
};
$('chat-form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (text) room.chat(text);
  $('chat-input').value = '';
  $('chat-input').blur(); // las teclas vuelven al juego
};

// En móvil se escribe en una barra arriba, a salvo del teclado, que se cierra al enviar.
function quickChat(open) {
  $('quick-chat').hidden = !open;
  if (!open) return $('quick-input').blur();
  openDrawer(false);
  $('panel').hidden = $('controls-panel').hidden = true;
  $('reactions').classList.remove('open');
  $('quick-input').focus();
}
$('say').onclick = () => quickChat($('quick-chat').hidden);
$('quick-close').onclick = () => quickChat(false);
$('panel-close').onclick = () => { $('panel').hidden = true; };
$('quick-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') quickChat(false); });
$('quick-chat').onsubmit = (e) => {
  e.preventDefault();
  const text = $('quick-input').value.trim();
  if (text) room.chat(text);
  $('quick-input').value = '';
  quickChat(false);
};
document.addEventListener('pointerdown', () => { if (room) audio.unlock(); });
document.addEventListener('keydown', () => { if (room) audio.unlock(); });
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

// ---- Asignar los botones de un mando ----

const PAD_LABELS = { a: 'A', b: 'B', l: 'L', r: 'R', start: 'Start', select: 'Select', up: 'Arriba', down: 'Abajo', left: 'Izquierda', right: 'Derecha' };
let padSetup = null; // { step, id, map, listen, timer }

function padText() {
  $('pad-text').textContent = padSetup.id
    ? `Pulsa en tu mando: ${PAD_LABELS[PAD_BUTTONS[padSetup.step]]} (${padSetup.step + 1} de ${PAD_BUTTONS.length})`
    : 'Conecta tu mando y pulsa cualquiera de sus botones.';
  $('pad-skip').hidden = $('pad-reset').hidden = !padSetup.id;
}

function closePad(message) {
  if (!padSetup) return;
  clearInterval(padSetup.timer);
  padSetup = null;
  configurePad(false);
  $('pad').close();
  if (message) notice(message);
}

function nextPadStep() {
  padSetup.step++;
  if (padSetup.step < PAD_BUTTONS.length) { padText(); return; }
  savePad(padSetup.id, padSetup.map);
  closePad('✓ Mando configurado');
}

$('pad-setup').onclick = () => {
  closePad();
  configurePad(true);
  padSetup = { step: 0, id: null, map: {} };
  const listen = listenPad();
  padSetup.timer = setInterval(() => {
    const heard = listen();
    if (!heard) return;
    if (!padSetup.id) { padSetup.id = heard.id; padText(); }
    else if (heard.id === padSetup.id) {
      padSetup.map[PAD_BUTTONS[padSetup.step]] = heard.bind;
      nextPadStep();
    }
  }, 50);
  padText();
  $('pad').show();
  document.activeElement?.blur();
};
$('pad-skip').onclick = () => nextPadStep();
$('pad-reset').onclick = () => { savePad(padSetup.id, null); closePad('El mando vuelve a la disposición normal'); };
$('pad-close').onclick = () => closePad();

// ---- Ajuste de los controles táctiles ----

const CONTROL_DEFAULTS = { size: 100, opacity: 100 };

function applyControls({ size, opacity }) {
  const clamp = (value, min, max, fallback) => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
  const values = { size: clamp(size, 80, 130, 100), opacity: clamp(opacity, 20, 100, 100) };
  $('ctrl-size').value = values.size;
  $('ctrl-opacity').value = values.opacity;
  document.documentElement.style.setProperty('--ctrl-scale', values.size / 100);
  document.documentElement.style.setProperty('--ctrl-opacity', values.opacity / 100);
  return values;
}

function savedControls() {
  try {
    return { ...CONTROL_DEFAULTS, ...JSON.parse(localStorage.getItem('controls')) };
  } catch (_) {
    return CONTROL_DEFAULTS;
  }
}

const storeControls = (values) => localStorage.setItem('controls', JSON.stringify(applyControls(values)));
$('ctrl-size').oninput = $('ctrl-opacity').oninput = () =>
  storeControls({ size: Number($('ctrl-size').value), opacity: Number($('ctrl-opacity').value) });
$('ctrl-reset').onclick = () => storeControls(CONTROL_DEFAULTS);
$('ctrl-done').onclick = () => { $('controls-panel').hidden = true; };
$('adjust').onclick = () => {
  openDrawer(false);
  $('panel').hidden = true;
  $('controls-panel').hidden = !$('controls-panel').hidden;
};
applyControls(savedControls());

// ---- Instalar como app ----

const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
let installPrompt = null;

if (!installed && matchMedia('(pointer: coarse)').matches) {
  $('install-box').hidden = false;
  $('install-hint').textContent = apple
    ? 'En Safari: Compartir → Añadir a pantalla de inicio. Ojo: la app instalada guarda sus partidas aparte. Antes descarga tu partida y luego impórtala dentro de la app, junto con la ROM.'
    : 'Si no ves el botón: menú ⋮ del navegador → Instalar app o Añadir a pantalla de inicio.';
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('install-box').hidden = false;
  $('install').hidden = false;
});
$('install').onclick = async () => {
  $('install').hidden = true;
  await installPrompt?.prompt();
  installPrompt = null;
};
window.addEventListener('appinstalled', () => { $('install-box').hidden = true; });

// ---- Arranque ----

initInput($('touch'));
// En un hosting estático no hay copia en el PC.
$('save-pc').hidden = location.hostname.endsWith('.github.io');
$('name').value = localStorage.getItem('name') || '';
$('code').value = new URLSearchParams(location.search).get('sala') || '';
navigator.storage?.persist?.(); // que el navegador no borre las partidas
// Con el enlace de invitación se entra directo; si falta el nombre, basta Enter.
function followLink() {
  const code = $('code').value.toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code) || code === lastRoom()?.code) return;
  if ($('name').value.trim()) {
    enter(false);
    return;
  }
  status('Escribe tu nombre y pulsa Enter para entrar');
  $('name').focus();
}
for (const id of ['name', 'code']) {
  $(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && $('code').value.trim().length === 6) enter(false);
  });
}

store.getFile('rom').then(async (saved) => {
  rom = saved || null;
  await refreshFiles();
  await offerReopen();
  followLink();
})
  .catch(() => status('Este navegador no permite guardar archivos (¿modo privado?)'));

// El menú ≡ de la portada se cierra al pulsar fuera de él o con Escape.
const homeMenu = document.querySelector('#home .more');
document.addEventListener('click', (e) => {
  if (!e.target.closest('.more .sheet, .more summary')) homeMenu.open = false;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') homeMenu.open = false; });
