// Casino con el dinero del juego (no vale nada fuera de él): tragamonedas, ruleta
// y carrera de Pokémon. El anfitrión sortea y cobra; cada pantalla solo lo anima.

export const BETS = [1000, 10000, 100000, 1000000];
export const SYMBOLS = [25, 133, 94, 143, 39, 6]; // especies de los rodillos
const RACERS = [25, 94, 133, 6, 448, 282, 39, 143, 1, 4, 7, 54];
const REDS = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
export const RACE_BETS_MS = 15000;
export const RACE_RUN_MS = 5200;
export const RACE_PAYS = 4;

const pick = (n, random) => Math.floor(random() * n);

// Cada premio es cuántas veces la apuesta se devuelve (0: se pierde).
export function spinSlots(random = Math.random) {
  const reels = [0, 1, 2].map(() => pick(SYMBOLS.length, random));
  const different = new Set(reels).size;
  return { reels, pays: different === 1 ? 12 : different === 2 ? 1.5 : 0 };
}

export const colorOfNumber = (n) => (n === 0 ? 'green' : REDS.includes(n) ? 'red' : 'black');

// choice: 'red', 'black', 'even', 'odd', 'd1', 'd2', 'd3' o un número de 0 a 36.
export function rouletteChoice(choice) {
  if (['red', 'black', 'even', 'odd', 'd1', 'd2', 'd3'].includes(choice)) return true;
  return Number.isInteger(choice) && choice >= 0 && choice <= 36;
}

export function spinRoulette(choice, random = Math.random) {
  const number = pick(37, random);
  let pays = 0;
  if (choice === number) pays = 36;
  else if (number > 0) {
    if (choice === 'red' || choice === 'black') pays = colorOfNumber(number) === choice ? 2 : 0;
    else if (choice === 'even') pays = number % 2 === 0 ? 2 : 0;
    else if (choice === 'odd') pays = number % 2 ? 2 : 0;
    else if (typeof choice === 'string') pays = `d${Math.ceil(number / 12)}` === choice ? 3 : 0;
  }
  return { number, pays };
}

export function newRacers(random = Math.random) {
  const pool = [...RACERS];
  return [0, 1, 2, 3].map(() => pool.splice(pick(pool.length, random), 1)[0]);
}

// ---- Ventana ----

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
const button = (text, onclick, pressed) => {
  const b = Object.assign(el('button', '', text), { type: 'button', onclick });
  if (pressed !== undefined) b.setAttribute('aria-pressed', pressed);
  return b;
};
// La acción principal de cada juego, a lo ancho.
const go = (text, onclick) => Object.assign(button(text, onclick), { className: 'go' });
const money = (v) => `₽ ${v.toLocaleString('es')}`;
const short = (v) => (v >= 1000000 ? `${v / 1000000} M` : `${v / 1000} mil`);

let data = null;   // { face, balance, send, sound, names, mySeat }
let tab = 'slots';
let bet = BETS[0];
let choice = 'red';
let spinning = false;
let race = null;   // último estado de la carrera
let message = '';

const dialog = () => document.getElementById('casino');
const body = () => document.getElementById('casino-body');

const picture = (dex) => Object.assign(new Image(), { src: data.face(dex) || '', alt: '' });

export function showBalance() {
  if (!data || spinning || !dialog().open) return;
  const value = data.balance();
  document.getElementById('casino-balance').textContent = value === undefined ? '' : `Tienes ${money(value)}`;
}

function say(text, won) {
  message = text;
  const line = document.getElementById('casino-result');
  if (!line) return;
  line.textContent = text;
  line.className = won === undefined ? '' : won ? 'won' : 'lost';
}

function draw() {
  for (const t of dialog().querySelectorAll('[data-game]')) {
    t.setAttribute('aria-pressed', t.dataset.game === tab);
    t.onclick = () => { if (!spinning) { tab = t.dataset.game; message = ''; draw(); } };
  }
  const chips = el('div', 'chips');
  chips.append(...BETS.map((v) => button(short(v), () => { bet = v; draw(); }, v === bet)));
  const stage = el('div', `stage ${tab}`);
  const controls = el('div', 'play');
  if (tab === 'slots') drawSlots(stage, controls);
  else if (tab === 'roulette') drawRoulette(stage, controls);
  else drawRace(stage, controls);
  const result = el('p', '', message);
  result.id = 'casino-result';
  body().replaceChildren(stage, el('p', 'hint', 'Apuesta'), chips, controls, result);
  showBalance();
  // Que las teclas del juego no pulsen un botón sin querer.
  document.activeElement?.blur();
}

function drawSlots(stage, controls) {
  for (let i = 0; i < 3; i++) {
    const reel = el('div', 'reel');
    reel.append(picture(SYMBOLS[i]));
    stage.append(reel);
  }
  controls.append(go('Tirar',() => data.send({ game: 'slots', bet })), el('span', 'hint', '3 iguales ×12 · 2 iguales ×1,5'));
}

function drawRoulette(stage, controls) {
  stage.append(el('div', 'wheel', '–'));
  const options = [['red', 'Rojo'], ['black', 'Negro'], ['even', 'Par'], ['odd', 'Impar'], ['d1', '1–12'], ['d2', '13–24'], ['d3', '25–36']];
  const bets = el('div', 'bets');
  bets.append(...options.map(([id, text]) => button(text, () => { choice = id; draw(); }, choice === id)));
  const number = el('select');
  number.setAttribute('aria-label', 'Un número');
  number.append(new Option('Número ×36', ''), ...Array.from({ length: 37 }, (_, n) => new Option(`${n}`, `${n}`)));
  number.value = typeof choice === 'number' ? `${choice}` : '';
  number.onchange = () => { choice = number.value === '' ? 'red' : Number(number.value); draw(); };
  bets.append(number);
  controls.append(bets, go('Girar',() => data.send({ game: 'roulette', bet, choice })), el('span', 'hint', 'Color y par ×2 · docena ×3'));
}

function drawRace(stage, controls) {
  if (!race || race.phase === 'done') {
    stage.append(el('p', 'hint', race ? 'Carrera terminada.' : 'Apuesta por un corredor: todos tienen 15 segundos para sumarse.'));
    controls.append(go('Abrir carrera',() => data.send({ game: 'race', bet })));
    if (!race) return;
    stage.replaceChildren();
  }
  race.racers.forEach((dex, lane) => {
    const track = el('div', `lane${race.phase === 'done' && race.winner === lane ? ' winner' : ''}`);
    const runner = picture(dex);
    if (race.phase === 'run') {
      // El ganador llega primero; los demás, un poco después y cada uno a su ritmo.
      const time = lane === race.winner ? 4 : 4.3 + Math.random() * 0.8;
      runner.style.animation = `casino-run ${time}s cubic-bezier(${0.2 + Math.random() * 0.5}, 0, ${0.4 + Math.random() * 0.4}, 1) forwards`;
    } else if (race.phase === 'done') {
      runner.style.left = race.winner === lane ? 'calc(100% - 40px)' : '72%';
    }
    const backers = race.bets.filter((b) => b.lane === lane).map((b) => data.names()[b.seat]).join(', ');
    track.append(runner, el('small', '', backers));
    if (race.phase === 'bets' && !race.bets.some((b) => b.seat === data.mySeat())) {
      track.append(button('Apostar', () => data.send({ game: 'race', bet, lane })));
    }
    stage.append(track);
  });
  if (race.phase === 'bets') {
    const count = el('span', 'hint', countdown());
    count.id = 'casino-count';
    controls.append(count);
  }
}

const countdown = () => `Cierra en ${Math.max(0, Math.ceil((race.until - Date.now()) / 1000))} s · el ganador paga ×${RACE_PAYS}`;

function tickCountdown() {
  const count = document.getElementById('casino-count');
  if (!count || race?.phase !== 'bets') return;
  count.textContent = countdown();
  setTimeout(tickCountdown, 500);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function animateSlots({ reels, pays, bet: amount }) {
  if (tab !== 'slots') { tab = 'slots'; draw(); }
  spinning = true;
  say('…');
  await Promise.all([...body().querySelectorAll('.reel')].map(async (reel, i) => {
    for (let t = 0; t < 12 + i * 5; t++) {
      reel.replaceChildren(picture(SYMBOLS[t % SYMBOLS.length]));
      await wait(80);
    }
    reel.replaceChildren(picture(SYMBOLS[reels[i]]));
  }));
  finish(pays, amount);
}

async function animateRoulette({ number, pays, bet: amount }) {
  if (tab !== 'roulette') { tab = 'roulette'; draw(); }
  spinning = true;
  say('…');
  const wheel = body().querySelector('.wheel');
  for (let t = 0; t <= 24; t++) {
    const n = t === 24 ? number : Math.floor(Math.random() * 37);
    wheel.textContent = n;
    wheel.dataset.color = colorOfNumber(n);
    await wait(50 + t * t * 0.45);
  }
  finish(pays, amount);
}

function finish(pays, amount) {
  spinning = false;
  const net = Math.round(amount * pays) - amount;
  say(net > 0 ? `¡Ganaste ${money(net)}!` : net === 0 ? 'Recuperas lo apostado' : `Perdiste ${money(-net)}`, net > 0);
  data.sound(net > 0 ? 'coins' : 'ko');
  showBalance();
}

// Llega lo que decidió el anfitrión.
export function casinoNews(news) {
  if (!data) return;
  if (news.error) { say(news.error, false); return; }
  if (news.game === 'slots') animateSlots(news);
  else if (news.game === 'roulette') animateRoulette(news);
  else if (news.game === 'race') {
    const before = race?.phase;
    race = news.race;
    race.until = Date.now() + race.left; // cada reloj cuenta desde que le llega
    if (before !== race.phase) {
      if (race.phase === 'bets') data.sound('join');
      message = '';
      if (race.phase === 'done') {
        const mine = race.bets.find((b) => b.seat === data.mySeat());
        if (mine) {
          const won = mine.lane === race.winner;
          message = won ? `¡Ganó tu corredor: +${money(mine.bet * (RACE_PAYS - 1))}!` : `Perdiste ${money(mine.bet)}`;
          data.sound(won ? 'coins' : 'ko');
        }
      }
    }
    if (tab === 'race' && dialog().open) {
      // Durante la carrera no se redibuja, para no cortar la animación.
      if (race.phase !== 'run' || before !== 'run') {
        draw();
        tickCountdown();
      }
    }
  }
}

export function openCasino(next) {
  data = next;
  document.getElementById('casino-close').onclick = () => dialog().close();
  if (!dialog().open) dialog().show();
  spinning = false;
  draw();
}

export function resetCasino() {
  race = null;
  message = '';
}
