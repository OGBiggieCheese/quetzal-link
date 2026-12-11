// Interfaz: une las pantallas de la página con la sala.
import { icon } from './icons.js';
import { WIDTH, HEIGHT } from './engine.js';
import { AudioOut } from './media.js';
import { celebrate } from './sparkle.js';
import { tradeFx } from './swapfx.js';
import { guide } from './arrow.js';
import { openClub, addFame, addGrave } from './club.js';
import { createClips } from './clips.js';
import { drawCard, drawPhoto } from './summary.js';
import { addTotals } from './stats.js';
import { createCinema } from './cinema.js';
import { coinRain, winnerCard, moneyNotice } from './effects.js';
import { faintCard, wipeCard, typeName } from './faint.js';
import { MONEY_AMOUNTS } from './trade.js';
import { clock, winnerText } from './challenge.js';
import { openCasino, casinoNews, showBalance, resetCasino, initCasino, canBetOn } from './casino.js';
import { createTeamReader } from './team.js';
import { initInput, PAD_BUTTONS, configurePad, listenPad, savePad, readDpad, dpadSends, setDpadEmotes } from './input.js';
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
  // Si su miniatura no se estaba dibujando, tendría una imagen vieja.
  if (room?.engine && screens[seat]) paintScreen(room.engine, seat);
  paintMain();
  room?.watch(seat);
}

const mainContext = $('main-canvas').getContext('2d', { alpha: false });

function paintMain() {
  const screen = screens[watching];
  if (screen) mainContext.drawImage(screen.canvas, 0, 0);
}

$('main-screen').onclick = () => { if (mySeat >= 0) watch(mySeat); };

function paintScreen(engine, seat) {
  const screen = screens[seat];
  screen.image.data.set(engine.video(seat));
  screen.ctx.putImageData(screen.image, 0, 0);
}

// Falso con el cajón cerrado (móvil en horizontal) y en el modo cine.
function thumbsVisible() {
  const box = $('thumbs');
  return box.getClientRects().length > 0 && getComputedStyle(box).visibility !== 'hidden';
}

// Se dibuja al ritmo de la pantalla, no del emulador: sin cortes ni trabajo
// de más. Las miniaturas se refrescan uno de cada cuatro fotogramas, y solo
// si se ven.
function paint() {
  requestAnimationFrame(paint);
  if (!source) return;
  const engine = source;
  source = null;
  const thumbs = paints++ % 4 === 0 && thumbsVisible();
  screens.forEach((s, seat) => {
    if (seat === watching || thumbs) paintScreen(engine, seat);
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
  if (drawerOpen() && !e.target.closest('#side, #edge, #menu, #battle, #sparkle, .win, #contest, #game header')) openDrawer(false);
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
    const doing = teams[seat]?.battle ? 'en combate' : teams[seat]?.place;
    const label = doing ? `${s.label} · ${doing}` : s.label;
    const ping = pingText(seat);
    const name = Object.assign(document.createElement('span'), { textContent: label });
    name.style.color = colorOf(seat);
    s.caption.replaceChildren(...(teams[seat]?.battle ? [icon('sword'), ' '] : []), name);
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
  $('trainer').replaceChildren(name, ' · ', icon('medal'), ` ${card.badges}/8 · ${money(card.money)} · ${card.hours} h ${card.minutes} min`);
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
let countedAt = 0; // para sumar el tiempo jugado entre lecturas

function countSession(next) {
  if (!tally) return;
  const now = Date.now();
  // Solo llegan lecturas cuando algo cambia; el reloj del juego cambia cada minuto.
  const ms = countedAt ? Math.min(now - countedAt, 90000) : 0;
  countedAt = now;
  const added = {};
  next.forEach((entry, seat) => {
    if (!entry || !names[seat]) return;
    const player = tally.players[names[seat]] ||= { battles: 0, faints: 0, mons: {}, battle: false, badges: null, gained: 0 };
    const more = added[names[seat]] = { ms, battles: 0, captures: 0, levels: 0, faints: 0, medals: 0, rares: 0 };
    if (entry.battle && !player.battle) { player.battles++; more.battles++; }
    player.battle = entry.battle;
    // Atrapado: la marca de captura aparece y dura hasta el siguiente combate.
    player.captures ??= 0;
    if (entry.caught && player.caught === false) { player.captures++; more.captures++; }
    player.caught = !!entry.caught;
    player.rares ||= {};
    for (const rare of entry.rare || []) {
      if (!player.rares[rare.key]) more.rares++;
      player.rares[rare.key] = 1;
    }
    player.team = entry.team.map(({ dex, level, hp }) => ({ dex, level, hp }));
    for (const mon of entry.team) {
      const seen = player.mons[mon.id] ||= { first: mon.level, top: mon.level, hp: mon.hp };
      more.levels += Math.max(0, mon.level - seen.top);
      seen.top = Math.max(seen.top, mon.level);
      if (seen.hp > 0 && mon.hp === 0) { player.faints++; more.faints++; }
      seen.hp = mon.hp;
    }
    if (entry.trainer) {
      player.badges ??= entry.trainer.badges;
      const gained = Math.max(player.gained, entry.trainer.badges - player.badges);
      more.medals += gained - player.gained;
      player.gained = gained;
    }
  });
  sessionStorage.setItem(`summary:${tally.code}`, JSON.stringify(tally));
  addTotals(added);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function summaryLines() {
  return Object.entries(tally?.players || {}).map(([name, p]) => {
    const levels = Object.values(p.mons).reduce((total, m) => total + m.top - m.first, 0);
    const parts = [
      plural(p.battles, 'combate', 'combates'),
      plural(levels, 'nivel subido', 'niveles subidos'),
      plural(p.captures || 0, 'atrapado', 'atrapados'),
      plural(p.faints, 'debilitado', 'debilitados'),
    ];
    if (p.gained) parts.push(plural(p.gained, 'medalla nueva', 'medallas nuevas'));
    const rares = Object.keys(p.rares || {}).length;
    if (rares) parts.push(plural(rares, 'shiny visto', 'shinys vistos'));
    return {
      name, text: parts.join(' · '), levels, rares,
      captures: p.captures || 0, battles: p.battles, faints: p.faints, medals: p.gained, team: p.team || [],
    };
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
  showCard(time, lines);
  const plain = [`Quetzal Link: jugamos ${time}`, ...lines.map((l) => `${l.name}: ${l.text}`)].join('\n');
  $('summary-copy').onclick = () => copyText($('summary-copy'), plain, 'Copiado', 'Copia el resumen');
  $('summary-close').onclick = () => $('summary').close();
  $('summary').onclose = () => {
    sessionStorage.removeItem(`summary:${tally.code}`);
    done();
  };
  $('summary').showModal();
}

// La tarjeta en imagen; mientras se dibuja (o si falla) queda el texto de copiar.
async function showCard(time, lines) {
  const share = $('summary-share');
  share.hidden = true;
  $('summary-card').replaceChildren();
  const canvas = await drawCard({
    time,
    date: new Date().toLocaleDateString('es', { day: 'numeric', month: 'long' }),
    players: lines.map((line) => ({
      ...line,
      color: names.includes(line.name) ? colorOf(names.indexOf(line.name)) : '#fff',
      team: line.team.map((mon) => ({ image: faceOf(mon, { full: true }), level: mon.level, fainted: !mon.hp })),
    })),
  });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', lines.map((l) => `${l.name}: ${l.text}`).join('. '));
  $('summary-card').replaceChildren(canvas);
  offerImage(canvas, share, 'sesion');
}

// Deja el botón listo para compartir (en el móvil) o descargar la imagen.
function offerImage(canvas, share, kind) {
  share.hidden = true;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const name = `quetzal-${kind}-${new Date().toISOString().slice(0, 10)}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    const phone = matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] });
    share.textContent = phone ? 'Compartir imagen' : 'Guardar imagen';
    share.hidden = false;
    share.onclick = () => {
      if (phone) {
        navigator.share({ files: [file] }).catch(() => {});
        return;
      }
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    };
  }, 'image/png');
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
    pill.replaceChildren(icon('flag'), ` ${clock(state.left)} · ${first.points ? `${first.name} ${first.points} pts` : 'sin puntos'}`);
  }
  if (started) audio.jingle('join');
  if (ended) {
    const { title, detail } = winnerText(state);
    winnerCard($('main-screen'), title, detail);
    audio.jingle('badge');
  }
  if ($('club').open && $('club').dataset.shown === 'contest') openClub(clubData(), 'contest');
}
$('contest').onclick = () => { closeWindows(); openClub(clubData(), 'contest'); };
$('club-open').onclick = () => toggleWindow('club', () => openClub(clubData(), 'card', watching));
$('trainer').onclick = () => { closeWindows(); openClub(clubData(), 'card', watching); };

// ---- Modo cine ----

const cinema = createCinema({ teams: () => teams, count: () => names.length, watching: () => watching, watch });
$('cinema-open').onclick = $('cinema-tool').onclick = () => { closeWindows(); cinema.start(); };

function showTeams(next) {
  keepBuddy(next[mySeat]?.team?.[0]);
  // Caídas: estaba en pie en la lectura anterior y ahora no. Va al cementerio y
  // se anima con el tipo del rival (el de antes, si el combate ya terminó).
  next.forEach((entry, seat) => {
    for (const mon of entry?.team || []) {
      if (mon.hp || !teams[seat]?.team?.some((m) => m.id === mon.id && m.hp)) continue;
      const image = faceOf(mon, { full: true });
      addGrave({ key: `${names[seat]}:${mon.id}`, who: names[seat], name: mon.name, level: mon.level, place: entry.place, image });
      const foe = entry.foe || teams[seat]?.foe;
      const type = foe ? typeName(foe.type) : '';
      faintCard($('main-screen'), {
        image,
        type: foe?.type,
        title: `${mon.name} cayó`,
        detail: [seat !== mySeat && names[seat], `Nv ${mon.level}`, foe && `ante ${foe.name}${type ? ` (${type})` : ''}`].filter(Boolean).join(' · '),
      }, seat === mySeat || seat === watching);
    }
  });
  // Derrota: tenía alguno en pie y ahora no le queda ninguno.
  next.forEach((entry, seat) => {
    if (!teams[seat]?.team?.some((m) => m.hp) || !entry?.team?.length || entry.team.some((m) => m.hp)) return;
    wipeCard($('main-screen'), seat === mySeat ? 'Te quedaste sin Pokémon' : `${names[seat]} se quedó sin Pokémon`, entry.team.map((m) => faceOf(m, { full: true })));
    audio.jingle('ko');
  });
  next.forEach((entry, seat) => {
    const before = teams[seat]?.trainer?.badges;
    if (before === undefined || entry?.trainer?.badges !== before + 1) return;
    audio.jingle('badge');
    notice(`¡${names[seat]} ganó una medalla!`);
    takePhoto(next, seat);
  });
  next.forEach((entry, seat) => {
    if (seat !== mySeat && entry?.battle && !teams[seat]?.battle) alertBattle(seat);
  });
  alertRare(teams, next);
  teams = next;
  countSession(next);
  drawTeams();
  showBalance();
}

// ---- Foto al ganar una medalla ----

// Se dibuja en el momento, con los equipos tal como están, y se ofrece sin
// interrumpir el juego: el aviso espera un minuto.
async function takePhoto(entries, winner) {
  const players = names
    .map((name, seat) => ({
      name,
      color: colorOf(seat),
      winner: seat === winner,
      badges: entries[seat]?.trainer?.badges,
      team: (entries[seat]?.team || []).map((mon) => ({ image: faceOf(mon, { full: true }), name: mon.name, level: mon.level, fainted: !mon.hp })),
    }))
    .filter((player) => player.team.length)
    .sort((a, b) => b.winner - a.winner);
  const title = `¡${names[winner]} ganó su medalla ${entries[winner].trainer.badges}!`;
  const canvas = await drawPhoto({ title, date: new Date().toLocaleDateString('es', { day: 'numeric', month: 'long' }), players });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', title);
  const toast = $('photo-toast');
  toast.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toast.hidden = true; }, 60000);
  toast.onclick = () => {
    toast.hidden = true;
    $('photo-card').replaceChildren(canvas);
    offerImage(canvas, $('photo-share'), 'medalla');
    $('photo').showModal();
    document.activeElement?.blur(); // que Enter no pulse un botón sin querer
  };
}
$('photo-close').onclick = () => $('photo').close();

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
  const bettable = mySeat >= 0 && canBetOn(seat);
  toast.replaceChildren(icon('sword'), ` ${names[seat]} en combate · ${bettable ? 'ver y apostar' : 'ver'}`);
  toast.hidden = false;
  toast.onclick = () => {
    watch(seat);
    toast.hidden = true;
    if (bettable && canBetOn(seat)) {
      if (!$('casino').open) $('casino-open').click();
      openCasino(casinoData, 'fights');
    }
  };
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
  closeWindows();
  $('panel').hidden = false;
  $('toggle-panel').classList.remove('unread');
  $('chat-input').focus();
});
$('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') e.target.blur(); });

// ---- Reacciones rápidas ----

// Viajan como un mensaje de chat de un solo símbolo.
const EMOJIS = ['😂', '🔥', '😱', '👏', '💀', '❤️', '🤣', '😅', '😎', '🥳', '😍', '🥰', '😘', '😜', '🤔', '🙄',
  '😴', '😭', '😢', '😡', '🤬', '🤯', '🥶', '🤡', '👀', '👍', '👎', '🙏', '💪', '🤝', '👋', '🤙', '💩', '👻',
  '🎉', '✨', '⭐', '💯', '💰', '🍀', '⚔️', '🏆'];
// La barra de cada persona se guarda en su dispositivo.
const FAVORITES_KEY = 'reaction-favorites';
const MAX_FAVORITES = 6;
let favorites = EMOJIS.slice(0, MAX_FAVORITES);
try {
  const saved = JSON.parse(localStorage.getItem(FAVORITES_KEY));
  if (Array.isArray(saved)) favorites = saved.filter((v) => typeof v === 'string').slice(0, MAX_FAVORITES);
} catch (_) { /* lista dañada: quedan los de siempre */ }
let reactedAt = 0;

// Un emoji de la lista o un emote solo se ve en grande.
const isReaction = (text) => EMOJIS.includes(text) || isEmote(text);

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

function reactionButton(content, title, onClick, onHold) {
  const button = Object.assign(document.createElement('button'), { type: 'button', title });
  button.append(content);
  let timer = 0;
  let held = false;
  button.onclick = () => {
    button.blur();
    if (held) held = false;
    else onClick();
  };
  if (!onHold) return button;
  // Mantener pulsado o clic derecho. En Android llegan los dos: cuenta una vez.
  const hold = () => {
    clearTimeout(timer);
    if (held) return;
    held = true;
    onHold();
  };
  const release = () => clearTimeout(timer);
  let right = false;
  button.onpointerdown = (e) => {
    held = false;
    right = e.button === 2;
    if (e.button === 0) timer = setTimeout(hold, 500);
  };
  button.onpointerup = release;
  button.onpointerleave = release;
  button.onpointercancel = release;
  button.oncontextmenu = (e) => {
    e.preventDefault();
    if (right) onHold(); // con ratón no sigue ningún clic
    else hold();
  };
  return button;
}

const symbolContent = (symbol) => {
  if (!isEmote(symbol)) return symbol;
  const image = emoteImage(symbol, '1x');
  image.draggable = false;
  return image;
};

const favoriteBar = Object.assign(document.createElement('span'), { id: 'favorites' });
const hint = Object.assign(document.createElement('p'), { className: 'emote-hint' });
const HINT = 'Mantén pulsado (o clic derecho) para añadir o quitar de tu barra.';

function drawFavorites() {
  favoriteBar.replaceChildren(...favorites.map((symbol, i) => reactionButton(
    symbolContent(symbol), `${symbol} · tecla ${i + 1}`, () => react(symbol), () => toggleFavorite(symbol),
  )));
}

function toggleFavorite(symbol) {
  const had = favorites.includes(symbol);
  if (!had && favorites.length >= MAX_FAVORITES) {
    hint.textContent = 'Tu barra está llena: mantén pulsado uno de arriba para quitarlo.';
  } else {
    favorites = had ? favorites.filter((v) => v !== symbol) : [...favorites, symbol];
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
    } catch (_) { /* sin sitio: dura lo que la página */ }
    drawFavorites();
    hint.textContent = had ? 'Quitado de tu barra.' : 'Añadido a tu barra.';
  }
  navigator.vibrate?.(20);
  if (emoteGrid.hidden) status(hint.textContent);
  if (emoteGrid.hidden) setTimeout(() => status(''), 2000);
}

const gridButton = (symbol) => reactionButton(symbolContent(symbol), symbol, () => react(symbol), () => toggleFavorite(symbol));

// Las imágenes se piden al abrir la cuadrícula, no antes.
async function showEmotes() {
  emoteGrid.hidden = false;
  hint.textContent = HINT;
  const loading = Object.assign(document.createElement('p'), { className: 'emote-hint', textContent: 'Cargando emotes…' });
  emoteGrid.replaceChildren(hint, ...EMOJIS.map(gridButton), loading);
  try {
    await loadEmotes();
  } catch (_) {
    loading.textContent = 'No se pudieron cargar los emotes de 7TV.';
    return;
  }
  drawFavorites();
  emoteGrid.replaceChildren(hint, ...EMOJIS.map(gridButton), ...emoteNames().map(gridButton));
}

function saveClipButton() {
  const button = Object.assign(document.createElement('button'), { type: 'button', id: 'save-clip', title: 'Guardar lo último que pasó' });
  button.append(icon('film'), ' Clip');
  return button;
}

const moreEmotes = reactionButton('Emotes', 'Más emojis y emotes', () => {
  if (emoteGrid.hidden) showEmotes();
  else emoteGrid.hidden = true;
});
moreEmotes.id = 'more-emotes';
$('reactions').replaceChildren(
  favoriteBar,
  moreEmotes,
  saveClipButton(),
  emoteGrid,
);
drawFavorites();
$('react').onclick = () => {
  if ($('reactions').classList.toggle('open')) showEmotes();
  else closeReactions();
};
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#reactions, #react')) closeReactions();
});
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || $('game').hidden || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (/^(Digit|Numpad)[1-6]$/.test(e.code)) react(favorites[Number(e.code.slice(-1)) - 1]);
});

// Cruceta del mando: arriba, derecha, abajo e izquierda son las reacciones 1 a 4.
// El navegador no avisa de las pulsaciones: hay que mirar el mando cada poco.
let dpadHeld = 0;
setInterval(() => {
  const now = readDpad();
  const fresh = now & ~dpadHeld;
  dpadHeld = now;
  if (fresh && !$('game').hidden) react(favorites[Math.log2(fresh & -fresh)]);
}, 50);

function showDpad() {
  $('pad-emotes').textContent = `Cruceta: ${dpadSends() ? 'emotes' : 'moverse'}`;
}
$('pad-emotes').onclick = () => {
  setDpadEmotes(!dpadSends());
  showDpad();
  $('pad-emotes').blur();
  notice(dpadSends()
    ? `Cruceta: ${['↑', '→', '↓', '←'].map((arrow, i) => (favorites[i] ? `${arrow} ${favorites[i]}` : '')).join('  ')}. Muévete con la palanca.`
    : 'La cruceta vuelve a mover al personaje');
};
showDpad();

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
  if (!box.open) closeWindows();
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

// ---- Dinero: solo el anfitrión ----

let admin = false;
let moneyTo = 0;       // asiento, o 'all'
let moneyIndex = 0;

function drawMoney() {
  $('money-section').hidden = !admin;
  if (!admin) return;
  if (moneyTo !== 'all' && !names[moneyTo]) moneyTo = 0;
  const chip = (text, pressed, onclick, color) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
    b.setAttribute('aria-pressed', pressed);
    if (color) b.style.color = color;
    b.onclick = () => { onclick(); drawMoney(); };
    return b;
  };
  const people = names.map((name, seat) => chip(seat === mySeat ? 'Yo' : name, moneyTo === seat, () => { moneyTo = seat; }, colorOf(seat)));
  if (names.length > 1) people.push(chip('Todos', moneyTo === 'all', () => { moneyTo = 'all'; }));
  $('money-to').replaceChildren(...people);
  $('money-amount').replaceChildren(...MONEY_AMOUNTS.map((amount, i) => chip(money(amount), moneyIndex === i, () => { moneyIndex = i; })));
  const who = moneyTo === 'all' ? 'a todos' : moneyTo === mySeat ? 'a mí' : `a ${names[moneyTo]}`;
  $('money-give').textContent = `Dar ${money(MONEY_AMOUNTS[moneyIndex])} ${who}`;
}

$('money-give').onclick = () => {
  room?.money(moneyTo, moneyIndex);
  $('money-give').blur(); // que Enter siga siendo del juego
};

// ---- Casino ----

const casinoData = {
  face: (dex) => faceOf({ dex }, { full: true }),
  balance: () => teams[mySeat]?.trainer?.money,
  send: (request) => room?.casino(request),
  sound: (kind) => audio.jingle(kind),
  names: () => names,
  mySeat: () => mySeat,
  team: () => teams[mySeat]?.team,
};
initCasino(casinoData);
$('casino-open').onclick = () => toggleWindow('casino', () => openCasino(casinoData));

// El sacrificado va al cementerio y se anima como una muerte de fantasma.
function showSacrifice({ seat, mon, amount }) {
  const image = faceOf(mon, { full: true });
  addGrave({ key: `${names[seat]}:${mon.id}`, who: names[seat], name: mon.name, level: mon.level, place: 'Casino', image });
  faintCard($('main-screen'), {
    image,
    type: 7,
    title: `${mon.name} fue sacrificado`,
    detail: [seat !== mySeat && names[seat], `Nv ${mon.level}`, `por ${money(amount)}`].filter(Boolean).join(' · '),
  }, seat === mySeat || seat === watching);
}

// Un reto de moneda se avisa aunque el casino esté cerrado.
function alertDuel(duels) {
  const toast = $('duel-toast');
  const duel = duels.find((d) => d.to === mySeat);
  toast.hidden = !duel;
  clearTimeout(toast.timer);
  if (!duel) return;
  toast.textContent = `${names[duel.from]} te reta a cara o cruz por ${money(duel.bet)} · ver`;
  toast.onclick = () => {
    toast.hidden = true;
    if (!$('casino').open) $('casino-open').click();
    openCasino(casinoData, 'duel');
  };
  toast.timer = setTimeout(() => { toast.hidden = true; }, duel.left);
}

// ---- Cable ----

function drawCable(groups) {
  drawTradeButtons();
  drawMoney();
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
    if (!document.body.classList.contains('spectator')) localStorage.setItem('last-room', JSON.stringify({ code, mode, host: !!host, at: Date.now() }));
    if (!host) $('lobby-mode').textContent += ' · El anfitrión guarda una copia de tu partida.';
  },
  friendSave(name, bytes) {
    writing = writing.then(() => store.putFriendSave(name, bytes))
      .catch(() => status(`No se pudo guardar la copia de ${name}`));
  },
  start({ seat, names: list, groups, host }) {
    if (names.length && list.length > names.length) audio.jingle('join');
    mySeat = seat;
    document.body.classList.toggle('spectator', seat < 0);
    const before = watching;
    admin = host;
    names = list;
    show('game');
    loadEmotes().then(drawFavorites).catch(() => {}); // para ver como imagen los que manden los demás
    teams = [];
    showChallenge(null);
    resetCasino();
    $('duel-toast').hidden = true;
    $('casino').close();
    $('trade').close();
    startTally(room.code);
    buildScreens(list.length);
    watch(seat >= 0 ? seat : Math.min(before, list.length - 1));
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
  casino(news) {
    // Quien no tiene el casino abierto se entera de las carreras por el chat.
    casinoNews(news);
    if (news.game === 'duels') alertDuel(news.duels);
    if (news.game === 'sacrificed') showSacrifice(news);
  },
  // Lo da el anfitrión y se entera toda la sala, cada uno sobre su juego.
  paid({ seat, amount, all }) {
    const giver = names[0];
    if (seat === mySeat) {
      coinRain($('main-screen'), amount, all ? `${giver} dio dinero a todos` : mySeat === 0 ? 'Te diste dinero' : `${giver} te dio dinero`);
      audio.jingle('coins');
    } else if (!all) {
      moneyNotice($('main-screen'), `${giver} ${seat === 0 ? 'se dio' : 'le dio'} ${money(amount)}${seat === 0 ? '' : ` a ${names[seat]}`}`);
      audio.jingle('join');
    }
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
    if ($('panel').hidden && !isReaction(text)) $('toggle-panel').classList.add('unread');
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

async function enter(create, previous, spectator = false) {
  audio.unlock();
  store.askFolder().catch(() => {}); // aprovecha este clic para el permiso
  const name = $('name').value.trim();
  const code = $('code').value.trim();
  if (!name) { status('Escribe tu nombre'); return; }
  const mode = previous?.mode || document.querySelector('input[name="mode"]:checked').value;
  if (create && !rom) { status('Elige primero tu ROM'); return; }
  if (!create && code.length !== 6) { status('El código tiene 6 caracteres'); return; }
  localStorage.setItem('name', name);
  $('create').disabled = $('join').disabled = $('watch-only').disabled = $('reopen').disabled = true;
  status('Conectando…');
  try {
    const save = spectator ? null : (await store.getFile('save'))?.bytes || null;
    // Crear otra sala o unirse a una descarta la foto de la partida anterior.
    if (!previous?.session && !spectator) await dropSession();
    const options = { ui, spectator, name, save, mode, session: previous?.session, code, reopen: previous?.code, rom: rom?.bytes, romHash: rom?.hash || null, romName: rom?.name, shareRom: $('share-rom').checked };
    room = create ? new HostRoom(options) : new GuestRoom(options);
    status('');
    await room.open();
    // El código queda en la dirección: al recargar se vuelve a entrar solo.
    if (!create) history.replaceState(null, '', `?sala=${room.code}${spectator ? '&mirar=1' : ''}`);
  } catch (err) {
    room?.close();
    room = null;
    status(err.message || 'No se pudo conectar');
  }
  $('create').disabled = $('join').disabled = $('watch-only').disabled = $('reopen').disabled = false;
}

// La última sala creada aquí se puede reabrir con el mismo código durante un día.
function lastRoom() {
  try {
    const last = JSON.parse(localStorage.getItem('last-room'));
    return last && Date.now() - last.at < 7 * 86400000 && /^[A-Z0-9]{6}$/.test(last.code) ? last : null;
  } catch (_) {
    return null;
  }
}
const dropSession = () => store.putFile('session', null).catch(() => {});

// Si la última sala quedó a medias, se puede continuar donde estaba.
async function offerReopen() {
  const last = lastRoom();
  if (!last) return;
  if (last.host === false) {
    // Entraste como invitado: se vuelve a entrar con el mismo código.
    $('reopen').textContent = `Volver a la sala ${last.code}`;
    $('reopen').hidden = false;
    $('reopen').onclick = () => { $('code').value = last.code; enter(false); };
    return;
  }
  const photo = await store.getFile('session').catch(() => null);
  const usable = photo?.code === last.code && photo.romHash === rom?.hash && Date.now() - photo.at < 7 * 86400000;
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
$('share-game').onclick = () => { closeWindows(); shareRoom(); };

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
$('watch-only').onclick = () => enter(false, null, true);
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
// ---- Ventanas: una abierta a la vez ----

// El mando tiene su propio cierre, y el resumen espera una respuesta.
function closeWindows() {
  for (const win of document.querySelectorAll('dialog.win:not(#pad)')) if (win.open) win.close();
  $('panel').hidden = true;
}

// El botón de la barra abre su ventana, o la cierra si ya estaba.
function toggleWindow(id, open) {
  const shown = id === 'panel' ? !$('panel').hidden : $(id).open;
  openDrawer(false); // en móvil, que el menú no tape la ventana
  closeWindows();
  if (shown) return;
  open();
  document.activeElement?.blur(); // las teclas siguen siendo del juego
}

for (const close of document.querySelectorAll('[data-close]')) close.onclick = () => close.closest('dialog').close();
$('exchange-open').onclick = () => toggleWindow('exchange', () => $('exchange').show());
$('settings-open').onclick = () => toggleWindow('settings', () => $('settings').show());
$('toggle-panel').onclick = () => {
  toggleWindow('panel', () => { $('panel').hidden = false; });
  $('toggle-panel').classList.remove('unread');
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

// ---- Clips ----

// Grabar gasta batería: en el móvil está apagado en cada visita hasta que se
// toca el botón. En el PC se recuerda lo elegido.
const clips = createClips($('main-canvas'), audio);
const handheld = matchMedia('(pointer: coarse)').matches;
let clipsOn = !handheld && localStorage.getItem('clips') !== '0';

function setClips(on) {
  clipsOn = on;
  if (!handheld) localStorage.setItem('clips', on ? '1' : '0');
  $('clips-toggle').textContent = on ? 'Clips: sí' : 'Clips: no';
  if (!on) clips.stop();
}

async function saveClip() {
  if (!clips.running) {
    setClips(true);
    clips.start();
    notice('Clips activados. Cuando pase algo, vuelve a tocar para guardarlo.');
    return;
  }
  const clip = await clips.save();
  if (!clip) return;
  const name = `quetzal-clip-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${clip.extension}`;
  const file = new File([clip.blob], name, { type: clip.blob.type.split(';')[0] });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return; // cerró el menú a propósito
    }
  }
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(clip.blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  notice(`Clip de ${clip.seconds} s guardado en tus descargas`);
}

if (clips.supported) {
  setClips(clipsOn);
  $('clips-toggle').onclick = () => setClips(!clipsOn);
  $('save-clip').onclick = $('clip-touch').onclick = (e) => { e.currentTarget.blur(); saveClip(); };
  // Graba mientras se está en el juego.
  setInterval(() => {
    if ($('game').hidden) clips.stop();
    else if (clipsOn) clips.start();
  }, 1000);
} else {
  for (const id of ['clips-toggle', 'clip-touch', 'save-clip']) $(id).hidden = true;
}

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
  closeWindows();
  $('controls-panel').hidden = true;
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
  closeWindows();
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
  closeWindows();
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
const onlyWatching = new URLSearchParams(location.search).has('mirar');
navigator.storage?.persist?.(); // que el navegador no borre las partidas
// Con el enlace de invitación se entra directo; si falta el nombre, basta Enter.
function followLink() {
  const code = $('code').value.toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code) || code === lastRoom()?.code) return;
  if ($('name').value.trim()) {
    enter(false, null, onlyWatching);
    return;
  }
  status('Escribe tu nombre y pulsa Enter para entrar');
  $('name').focus();
}
for (const id of ['name', 'code']) {
  $(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && $('code').value.trim().length === 6) enter(false, null, onlyWatching);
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
