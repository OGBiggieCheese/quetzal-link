// Ventana «Grupo»: ficha de cada entrenador, reto, podio y salón de la fama.
import { clock, winnerText, CAPTURE_POINTS } from './challenge.js';

const FAME_KEY = 'fame';
const FAME_MAX = 60;

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
const picture = (src, className) => Object.assign(new Image(), { src, alt: '', className });

// ---- Salón de la fama: se guarda en este dispositivo ----

export function fame() {
  try {
    return JSON.parse(localStorage.getItem(FAME_KEY)) || [];
  } catch (_) {
    return [];
  }
}

// entries: { key, who, name, shiny, radiant, image }. `key` identifica al Pokémon.
export function addFame(entries) {
  const list = fame();
  const known = new Set(list.map((m) => m.key));
  const fresh = entries.filter((m) => !known.has(m.key)).map((m) => ({ ...m, at: Date.now() }));
  if (!fresh.length) return;
  try {
    localStorage.setItem(FAME_KEY, JSON.stringify([...fresh, ...list].slice(0, FAME_MAX)));
  } catch (_) { /* sin sitio: se queda como estaba */ }
}

const kind = (m) => (m.shiny && m.radiant ? '✨ Shiny radiante' : m.radiant ? '🌈 Radiante' : '✨ Shiny');

// ---- Vistas ----

function trainerCard({ names, teams, colorOf, faceOf, money }, seat) {
  const box = el('div', 'card');
  box.style.borderColor = colorOf(seat);
  const title = el('h3', '', names[seat]);
  title.style.color = colorOf(seat);
  box.append(title);
  const entry = teams[seat];
  if (!entry) {
    box.append(el('p', 'hint', 'Todavía no se puede leer su partida.'));
    return box;
  }
  const trainer = entry.trainer;
  if (trainer) {
    const medals = el('div', 'medals');
    medals.title = `${trainer.badges} de 8 medallas`;
    for (let i = 0; i < 8; i++) medals.append(el('i', i < trainer.badges ? 'won' : ''));
    const found = fame().filter((m) => m.who === names[seat]).length;
    box.append(medals, el('p', 'data', `${money(trainer.money)} · ${trainer.hours} h ${trainer.minutes} min · ${found} ✨`));
  }
  const team = el('div', 'squad');
  for (const mon of entry.team) {
    const one = el('figure', mon.hp ? '' : 'fainted');
    const face = faceOf(mon, { full: true });
    if (face) one.append(picture(face));
    const bar = Object.assign(document.createElement('meter'), { min: 0, max: mon.max, low: mon.max * 0.2, high: mon.max * 0.5, optimum: mon.max, value: mon.hp });
    one.append(el('figcaption', '', mon.name), el('small', '', `Nv ${mon.level}`), bar);
    team.append(one);
  }
  box.append(team);
  return box;
}

function podium({ names, teams, colorOf }) {
  const found = fame();
  const levels = (seat) => (teams[seat]?.team || []).map((m) => m.level);
  const categories = [
    ['Medallas', (seat) => teams[seat]?.trainer?.badges, (v) => `${v}`],
    ['Pokémon más fuerte', (seat) => (levels(seat).length ? Math.max(...levels(seat)) : undefined), (v) => `Nv ${v}`],
    ['Suma de niveles', (seat) => (levels(seat).length ? levels(seat).reduce((a, b) => a + b, 0) : undefined), (v) => `${v}`],
    ['Horas jugadas', (seat) => teams[seat]?.trainer?.hours, (v) => `${v} h`],
    ['Rarezas encontradas', (seat) => found.filter((m) => m.who === names[seat]).length, (v) => `${v}`],
  ];
  const box = el('div', 'podium');
  for (const [title, value, text] of categories) {
    const ranked = names.map((name, seat) => ({ name, seat, v: value(seat) })).filter((p) => p.v !== undefined).sort((a, b) => b.v - a.v);
    if (!ranked.length) continue;
    const section = el('section');
    section.append(el('h3', '', title));
    ranked.forEach((p) => {
      // Con empate se comparte el puesto.
      const place = ranked.findIndex((other) => other.v === p.v);
      const row = el('p');
      const name = el('b', '', p.name);
      name.style.color = colorOf(p.seat);
      row.append(el('span', '', ['🥇', '🥈', '🥉'][place] || '·'), name, el('span', 'value', text(p.v)));
      section.append(row);
    });
    box.append(section);
  }
  return box;
}

function hall() {
  const box = el('div', 'hall');
  const list = fame();
  if (!list.length) {
    box.append(el('p', 'hint', 'Aquí quedarán los shinys y radiantes que aparezcan mientras jueguen.'));
    return box;
  }
  for (const mon of list) {
    const one = el('figure', mon.radiant ? 'radiant' : '');
    if (mon.image) one.append(picture(mon.image));
    one.append(
      el('figcaption', '', mon.name),
      el('small', '', kind(mon)),
      el('small', 'hint', `${mon.who} · ${new Date(mon.at).toLocaleDateString('es', { day: 'numeric', month: 'short' })}`),
    );
    box.append(one);
  }
  return box;
}

function contest({ colorOf, challenge, act }) {
  const box = el('div', 'podium contest');
  const running = challenge && !challenge.done;
  box.append(el('p', 'hint', `30 minutos: cada Pokémon atrapado vale ${CAPTURE_POINTS} puntos y cada nivel subido, 1.`));
  if (running) box.append(el('p', 'time', `⏱ ${clock(challenge.left)}`));
  else if (challenge) box.append(el('h3', '', winnerText(challenge).title));
  if (challenge) {
    const section = el('section');
    challenge.scores.forEach((p) => {
      const row = el('p');
      const name = el('b', '', p.name);
      name.style.color = colorOf(p.seat);
      row.append(name, el('span', 'value', `${p.captures} atrapados · ${p.levels} niveles · ${p.points} pts`));
      section.append(row);
    });
    box.append(section);
  }
  box.append(Object.assign(el('button', '', running ? 'Terminar ya' : 'Empezar reto'), { type: 'button', onclick: () => act(running ? 'stop' : 'start') }));
  return box;
}

// data: { names, teams, colorOf, faceOf, money, challenge, act }.
// view: 'card' | 'contest' | 'podium' | 'hall'.
export function openClub(data, view = 'card', seat = 0) {
  document.getElementById('club').dataset.shown = view;
  const dialog = document.getElementById('club');
  const body = document.getElementById('club-body');
  for (const tab of dialog.querySelectorAll('[data-view]')) {
    tab.setAttribute('aria-pressed', tab.dataset.view === view);
    tab.onclick = () => openClub(data, tab.dataset.view, seat);
  }
  document.getElementById('club-close').onclick = () => dialog.close();
  if (view === 'contest') body.replaceChildren(contest(data));
  else if (view === 'podium') body.replaceChildren(podium(data));
  else if (view === 'hall') body.replaceChildren(hall());
  else {
    const chips = el('div', 'row');
    data.names.forEach((name, i) => {
      const chip = Object.assign(el('button', '', name), { type: 'button', onclick: () => openClub(data, 'card', i) });
      chip.style.color = data.colorOf(i);
      chip.setAttribute('aria-pressed', i === seat);
      chips.append(chip);
    });
    body.replaceChildren(chips, trainerCard(data, seat));
  }
  if (!dialog.open) dialog.show();
  // Que las teclas del juego no pulsen un botón sin querer.
  document.activeElement?.blur();
}
