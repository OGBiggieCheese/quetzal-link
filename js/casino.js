// Casino con el dinero del juego (no vale nada fuera de él): tragamonedas, ruleta,
// carrera de Pokémon, blackjack, duelo de moneda y apuestas en combates. El anfitrión sortea y cobra; cada pantalla solo lo anima.

export const BETS = [1000, 10000, 100000, 1000000];
export const SYMBOLS = [25, 133, 94, 143, 39, 6]; // especies de los rodillos
const RACERS = [25, 94, 133, 6, 448, 282, 39, 143, 1, 4, 7, 54];
const REDS = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
export const RACE_BETS_MS = 15000;
export const RACE_RUN_MS = 5200;
export const RACE_PAYS = 4;
export const DOOM_MIN = 500000;
export const DOOM_MAX = 1000000;
export const POKE_PRICE = 50000;
export const POKE_SPIN_MS = 3000;
export const POKE_LAST = 898; // 1.ª a 8.ª generación; de la 899 en adelante van las megas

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

// ---- Blackjack ----

// La banca pide hasta 17. Blackjack paga ×2,5, ganar ×2 y empatar devuelve.
const newCard = (random) => ({ r: pick(13, random) + 1, s: pick(4, random) });

export function handValue(cards) {
  let total = cards.reduce((t, c) => t + Math.min(c.r, 10), 0);
  if (cards.some((c) => c.r === 1) && total <= 11) total += 10;
  return total;
}

const natural = (cards) => cards.length === 2 && handValue(cards) === 21;

function settle(hand, random) {
  const mine = handValue(hand.player);
  if (mine <= 21 && !natural(hand.player)) {
    while (handValue(hand.dealer) < 17) hand.dealer.push(newCard(random));
  }
  const bank = handValue(hand.dealer);
  if (mine > 21) hand.pays = 0;
  else if (natural(hand.player)) hand.pays = natural(hand.dealer) ? 1 : 2.5;
  else if (natural(hand.dealer)) hand.pays = 0;
  else hand.pays = bank > 21 || mine > bank ? 2 : mine === bank ? 1 : 0;
  hand.done = true;
  return hand;
}

export function dealHand(bet, random = Math.random) {
  const hand = { bet, player: [newCard(random), newCard(random)], dealer: [newCard(random), newCard(random)], done: false, pays: 0 };
  return natural(hand.player) || natural(hand.dealer) ? settle(hand, random) : hand;
}

// action: 'hit' (pedir), 'stand' (plantarse) o 'double' (doblar: una carta y fin).
export function playHand(hand, action, random = Math.random) {
  if (hand.done) return hand;
  if (action === 'double') hand.bet *= 2;
  if (action !== 'stand') hand.player.push(newCard(random));
  return action !== 'hit' || handValue(hand.player) >= 21 ? settle(hand, random) : hand;
}

// Lo que ve el jugador: la segunda carta de la banca va tapada hasta el final.
export const handView = (hand) => ({ ...hand, dealer: hand.done ? hand.dealer : [hand.dealer[0], null] });

// ---- Duelo y combates ----

export const DUEL_MS = 30000;
export const FIGHT_BETS_MS = 20000;
export const FIGHT_PAYS = { win: 1.5, lose: 4 };
// Resultado según el juego: ganar o atrapar cuenta como victoria. Huir y
// similares no cuentan (se devuelve lo apostado).
export const fightResult = (outcome) => (outcome === 1 || outcome === 7 ? 'win' : outcome === 2 || outcome === 9 ? 'lose' : null);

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
let hand = null;   // mi mano de blackjack
let duels = [];    // retos sin responder
let rival = null;  // a quién voy a retar
let flip = null;   // último duelo en el que jugué
let fights = [];   // combates en los que se puede apostar o se apostó
let prize = null;  // último Pokémon que me tocó
let victim = null; // último Pokémon que sacrifiqué
let armed = 0;     // hasta cuándo vale el segundo toque del sacrificio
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
    t.onclick = () => { if (!spinning) { tab = t.dataset.game; message = ''; draw(); tickFights(); } };
  }
  const chips = el('div', 'chips');
  chips.append(...BETS.map((v) => button(short(v), () => { bet = v; draw(); }, v === bet)));
  const stage = el('div', `stage ${tab}`);
  const controls = el('div', 'play');
  ({ slots: drawSlots, roulette: drawRoulette, race: drawRace, cards: drawCards, duel: drawDuel, fights: drawFights, poke: drawPoke, doom: drawDoom })[tab](stage, controls);
  const result = el('p', '', message);
  result.id = 'casino-result';
  // Con una mano a medias la apuesta ya está puesta.
  const betting = tab === 'poke' || tab === 'doom' || (tab === 'cards' && hand && !hand.done) ? [] : [el('p', 'hint', 'Apuesta'), chips];
  body().replaceChildren(stage, ...betting, controls, result);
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

// ---- Blackjack: la mesa ----

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };
const FIGURES = { 1: 25, 11: 133, 12: 282, 13: 6 }; // Pikachu, Eevee, Gardevoir, Charizard

function cardFace(card) {
  if (!card) return el('div', 'card back');
  const face = el('div', `card${card.s === 1 || card.s === 2 ? ' red' : ''}`);
  face.append(el('b', '', RANKS[card.r] || card.r), FIGURES[card.r] ? picture(FIGURES[card.r]) : el('span', '', SUITS[card.s]), el('small', '', SUITS[card.s]));
  return face;
}

function drawCards(stage, controls) {
  const send = (action) => data.send({ game: 'cards', action, bet });
  if (!hand) stage.append(el('p', 'hint', 'Llega a 21 sin pasarte y gana a la banca.'));
  else {
    for (const [who, cards] of [['Banca', hand.dealer], ['Tú', hand.player]]) {
      const row = el('div', 'hand');
      row.append(...cards.map(cardFace));
      stage.append(el('small', '', `${who} · ${handValue(cards.filter(Boolean))}`), row);
    }
  }
  if (!hand || hand.done) {
    controls.append(go('Repartir', () => send('deal')), el('span', 'hint', 'Ganar ×2 · blackjack ×2,5'));
    return;
  }
  const moves = el('div', 'moves');
  moves.append(go('Pedir', () => send('hit')), go('Plantarse', () => send('stand')));
  if (hand.player.length === 2) moves.append(go('Doblar', () => send('double')));
  controls.append(moves);
}

// ---- Duelo de moneda ----

const nameOf = (seat) => data.names()[seat] || '?';

function drawDuel(stage, controls) {
  const me = data.mySeat();
  const coin = el('div', 'coin', '₽');
  coin.id = 'casino-coin';
  stage.append(coin);
  if (flip) stage.append(el('p', 'hint', `${nameOf(flip.from)} contra ${nameOf(flip.to)}: ganó ${nameOf(flip.winner)}`));
  const incoming = duels.filter((d) => d.to === me);
  for (const d of incoming) {
    const row = el('div', 'offer');
    row.append(el('span', '', `${nameOf(d.from)} te reta por ${money(d.bet)}`),
      button('Aceptar', () => data.send({ game: 'duel', action: 'accept', id: d.id })),
      button('No', () => data.send({ game: 'duel', action: 'drop', id: d.id })));
    stage.append(row);
  }
  const mine = duels.find((d) => d.from === me);
  if (mine) {
    controls.append(el('span', 'hint', `Esperando a ${nameOf(mine.to)}…`), button('Cancelar reto', () => data.send({ game: 'duel', action: 'drop', id: mine.id })));
    return;
  }
  const others = data.names().map((_, seat) => seat).filter((seat) => seat !== me);
  if (!others.length) {
    controls.append(el('span', 'hint', 'Hace falta otro jugador.'));
    return;
  }
  if (!others.includes(rival)) rival = others[0];
  const list = el('div', 'bets');
  list.append(...others.map((seat) => button(nameOf(seat), () => { rival = seat; draw(); }, seat === rival)));
  controls.append(list, go('Retar', () => data.send({ game: 'duel', action: 'challenge', to: rival, bet })), el('span', 'hint', 'El que gana se lleva la apuesta del otro.'));
}

// ---- Apuestas en combates ----

const secondsLeft = (until) => Math.max(0, Math.ceil((until - Date.now()) / 1000));

// ¿Puedo apostar todavía en el combate de ese jugador?
export function canBetOn(seat) {
  const fight = fights.find((f) => f.seat === seat);
  return !!fight && !!data && seat !== data.mySeat() && secondsLeft(fight.until) > 0 && !fight.bets.some((b) => b.seat === data.mySeat());
}

function drawFights(stage, controls) {
  if (!fights.length) stage.append(el('p', 'hint', 'Cuando alguien entre en combate, tienes 20 segundos para apostar si gana o pierde.'));
  for (const fight of fights) {
    const box = el('div', 'fight');
    const left = secondsLeft(fight.until);
    box.append(el('b', '', fight.seat === data.mySeat() ? 'Tu combate' : `Combate de ${nameOf(fight.seat)}`));
    const count = el('span', 'hint', left ? `Cierra en ${left} s` : 'Apuestas cerradas');
    count.dataset.until = fight.until;
    box.append(count);
    for (const b of fight.bets) box.append(el('small', '', `${nameOf(b.seat)}: ${b.pick === 'win' ? 'gana' : 'pierde'} · ${money(b.bet)}`));
    if (canBetOn(fight.seat)) {
      const moves = el('div', 'moves');
      moves.append(...[['win', 'Gana'], ['lose', 'Pierde']].map(([option, text]) =>
        go(`${text} ×${String(FIGHT_PAYS[option]).replace('.', ',')}`, () => data.send({ game: 'fight', on: fight.seat, pick: option, bet }))));
      box.append(moves);
    }
    stage.append(box);
  }
  controls.append(el('span', 'hint', 'Si huye del combate, se devuelve lo apostado.'));
}

function tickFights() {
  clearTimeout(tickFights.timer);
  if (tab !== 'fights' || !dialog().open) return;
  const counts = [...body().querySelectorAll('[data-until]')];
  // Al cerrarse las apuestas se redibuja para quitar los botones.
  if (counts.some((c) => !secondsLeft(+c.dataset.until) && c.textContent.startsWith('Cierra'))) draw();
  else for (const c of counts) if (secondsLeft(+c.dataset.until)) c.textContent = `Cierra en ${secondsLeft(+c.dataset.until)} s`;
  tickFights.timer = setTimeout(tickFights, 500);
}

// ---- Ruleta Pokémon ----

function drawPoke(stage, controls) {
  const box = el('div', 'capsule');
  box.append(prize ? picture(prize.species) : el('span', '', '?'));
  stage.append(box);
  controls.append(go(`Tirar · ${money(POKE_PRICE)}`, () => { if (!spinning) data.send({ game: 'poke' }); }),
    el('span', 'hint', 'Cualquier Pokémon al azar, del nivel de tu equipo. Si no hay sitio, va a la caja del PC.'));
}

async function animatePoke(news) {
  if (tab !== 'poke') tab = 'poke';
  prize = null;
  message = '';
  if (dialog().open) draw();
  spinning = true;
  say('…');
  const box = body().querySelector('.capsule');
  for (let t = 0; box && t <= 22; t++) {
    box.replaceChildren(picture(1 + Math.floor(Math.random() * POKE_LAST)));
    await wait(60 + t * t * 0.4);
  }
  spinning = false;
  prize = news;
  message = `¡Te tocó ${news.name} (nivel ${news.level})!`;
  if (dialog().open) draw();
  say(message, true);
  body().querySelector('.capsule')?.classList.add('won');
  data.sound('coins');
  showBalance();
}

// ---- Sacrificio ----

function drawDoom(stage, controls) {
  const box = el('div', `altar${victim ? ' dead' : ''}`);
  box.append(victim ? picture(victim.dex) : el('span', '', '☠'));
  stage.append(box);
  // Es para siempre: hace falta tocar dos veces.
  const sure = Date.now() < armed;
  controls.append(go(sure ? '¿Seguro? Toca otra vez' : 'Sacrificar un Pokémon', () => {
    if (spinning) return;
    if (Date.now() < armed) {
      armed = 0;
      data.send({ game: 'doom' });
    } else {
      armed = Date.now() + 3000;
      setTimeout(() => { if (tab === 'doom' && dialog().open && !spinning) draw(); }, 3100);
    }
    draw();
  }), el('span', 'hint', `Uno de tu equipo, al azar, muere para siempre. Cobras entre ${money(DOOM_MIN)} y ${money(DOOM_MAX)}.`));
}

async function animateDoom(news) {
  tab = 'doom';
  victim = null;
  message = '';
  if (dialog().open) draw();
  spinning = true;
  say('Eligiendo…');
  const box = body().querySelector('.altar');
  const team = data.team() || [];
  for (let t = 0; box && team.length && t <= 20; t++) {
    box.replaceChildren(picture(team[t % team.length].dex));
    await wait(70 + t * t * 0.45);
  }
  spinning = false;
  victim = news.mon;
  message = `Adiós, ${news.mon.name}… Cobras ${money(news.amount)}`;
  if (dialog().open) draw();
  say(message, false);
  data.sound('ko');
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

async function animateFlip(news) {
  const me = data.mySeat();
  if (news.from !== me && news.to !== me) return;
  flip = news;
  message = '';
  if (!dialog().open) openCasino(data, 'duel');
  else if (tab !== 'duel') { tab = 'duel'; }
  flip = null;
  draw();
  spinning = true;
  body().querySelector('#casino-coin').classList.add('flipping');
  await wait(1800);
  spinning = false;
  flip = news;
  const won = news.winner === me;
  message = won ? `¡Ganaste ${money(news.bet)}!` : `Perdiste ${money(news.bet)}`;
  draw();
  say(message, won);
  data.sound(won ? 'coins' : 'ko');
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
  const redraw = (name) => { if (tab === name && dialog().open && !spinning) draw(); };
  if (news.error) { say(news.error, false); return; }
  if (news.game === 'cards') {
    hand = news.hand;
    message = '';
    redraw('cards');
    if (hand.done) finish(hand.pays, hand.bet);
  } else if (news.game === 'duels') {
    duels = news.duels.map((d) => ({ ...d, until: Date.now() + d.left }));
    redraw('duel');
  } else if (news.game === 'poke') animatePoke(news);
  else if (news.game === 'doom') animateDoom(news);
  else if (news.game === 'flip') animateFlip(news);
  else if (news.game === 'fights') {
    fights = news.fights.map((f) => ({ ...f, until: Date.now() + f.left }));
    const done = news.ended;
    const mine = done?.bets.find((b) => b.seat === data.mySeat());
    if (mine) {
      const won = done.result === mine.pick;
      message = !done.result ? 'Combate sin ganador: recuperas lo apostado' : won ? `¡Acertaste! +${money(Math.round(mine.bet * (FIGHT_PAYS[mine.pick] - 1)))}` : `Perdiste ${money(mine.bet)}`;
      if (done.result) data.sound(won ? 'coins' : 'ko');
    }
    redraw('fights');
    tickFights();
  } else if (news.game === 'slots') animateSlots(news);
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

// Las noticias llegan aunque la ventana nunca se haya abierto.
export function initCasino(next) {
  data = next;
}

export function openCasino(next, game) {
  data = next;
  if (game) { tab = game; message = ''; }
  document.getElementById('casino-close').onclick = () => dialog().close();
  if (!dialog().open) dialog().show();
  spinning = false;
  draw();
  tickFights();
}

export function resetCasino() {
  race = null;
  hand = null;
  flip = null;
  duels = [];
  fights = [];
  prize = null;
  victim = null;
  armed = 0;
  message = '';
}
