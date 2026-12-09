// Animación del intercambio y la donación. En el intercambio cada Pokémon entra
// en una Poké Ball y cruza hasta la otra persona; en la donación viaja dentro de
// un regalo que se abre al llegar. Ocupa solo una franja de la pantalla y no
// recibe toques. Todo son animaciones CSS con retraso: sin temporizadores salvo
// el que la quita (la duración tiene que coincidir con la del CSS).
import { icon } from './icons.js';

const TOTAL_MS = 4200;
const GIFT_MS = 4800;

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text || '' });

const picture = (src, className) => (src ? Object.assign(new Image(), { src, alt: '', className }) : el('span', className));

function sparks(x) {
  const box = el('span', 'burst');
  box.style.left = x;
  for (let i = 0; i < 8; i++) {
    const star = el('i');
    const angle = (i / 8) * Math.PI * 2;
    star.style.setProperty('--x', `${Math.cos(angle) * 36}px`);
    star.style.setProperty('--y', `${Math.sin(angle) * 36}px`);
    box.append(star);
  }
  return box;
}

// Un viaje: `from` es 'left' o 'right'; `high` elige el arco por arriba o por abajo.
function trip(card, image, from, high) {
  const to = from === 'left' ? 'right' : 'left';
  const x = { left: '18%', right: '82%' };
  const leaving = picture(image, 'mon leaving');
  leaving.style.left = x[from];
  const arriving = picture(image, 'mon arriving');
  arriving.style.left = x[to];
  const path = el('span', `path from-${from}`);
  const arc = el('span', high ? 'arc high' : 'arc low');
  arc.append(el('i', 'ball'));
  path.append(arc);
  const burst = sparks(x[to]);
  card.append(leaving, path, burst, arriving);
}

function hearts(x) {
  const box = el('span', 'burst');
  box.style.left = x;
  for (let i = 0; i < 7; i++) {
    const heart = el('i', 'heart');
    heart.append(icon('heart'));
    heart.style.setProperty('--x', `${(i - 3) * 14}px`);
    heart.style.setProperty('--y', `${-26 - (i % 3) * 12}px`);
    heart.style.animationDelay = `${3.05 + (i % 4) * 0.12}s`;
    box.append(heart);
  }
  return box;
}

// El Pokémon se mete en un regalo, el regalo salta al otro lado y se destapa.
function present(card, image) {
  const leaving = picture(image, 'mon leaving');
  leaving.style.left = '18%';
  const arriving = picture(image, 'mon arriving');
  arriving.style.left = '82%';
  const path = el('span', 'path from-left');
  const arc = el('span', 'arc high');
  const box = el('span', 'present');
  box.append(el('i', 'base'), el('i', 'lid'));
  arc.append(box);
  path.append(arc);
  card.append(leaving, path, arriving, hearts('82%'));
}

// a y b son { who, name, image }. En una donación b solo trae `who`.
// anchor: pantalla del juego sobre la que aparece.
export function tradeFx({ anchor, a, b, gift }) {
  document.getElementById('swapfx')?.remove();
  const area = anchor.getBoundingClientRect();
  const width = Math.min(360, area.width - 8);
  const card = el('div', gift ? 'gift' : '');
  card.id = 'swapfx';
  card.setAttribute('role', 'status');
  Object.assign(card.style, { left: `${area.left + (area.width - width) / 2}px`, top: `${area.top + 6}px`, width: `${width}px` });
  card.style.setProperty('--travel', `${width * 0.64}px`);

  if (gift) {
    present(card, a.image);
  } else {
    trip(card, a.image, 'left', true);
    trip(card, b.image, 'right', false);
  }

  for (const [side, who] of [['left', a.who], ['right', b.who]]) card.append(el('span', `who ${side}`, who));
  const result = el('b', 'result', gift ? `${a.who} le regaló ${a.name} a ${b.who} ` : `¡${a.name} por ${b.name}!`);
  if (gift) result.append(icon('heart'));
  card.append(result);
  document.body.append(card);
  setTimeout(() => card.remove(), gift ? GIFT_MS : TOTAL_MS);
}
