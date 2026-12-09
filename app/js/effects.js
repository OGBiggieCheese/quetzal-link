// Efectos sobre la pantalla del juego: lluvia de monedas y la tarjeta del
// ganador del reto. No reciben toques y se quitan solos.
import { icon } from './icons.js';

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });

// Capa del tamaño de la pantalla del juego; una por tipo.
function layer(anchor, id, ms) {
  document.getElementById(id)?.remove();
  const area = anchor.getBoundingClientRect();
  const box = el('div', 'fx');
  box.id = id;
  box.setAttribute('role', 'status');
  Object.assign(box.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
  box.style.setProperty('--fall', `${area.height + 40}px`);
  document.body.append(box);
  setTimeout(() => box.remove(), ms);
  return box;
}

function rain(box, count, className, text) {
  for (let i = 0; i < count; i++) {
    const drop = el('i', className, text);
    drop.style.left = `${Math.random() * 96}%`;
    drop.style.animationDelay = `${Math.random() * 1.4}s`;
    drop.style.animationDuration = `${0.9 + Math.random() * 0.8}s`;
    drop.style.setProperty('--hue', `${Math.floor(Math.random() * 360)}deg`);
    box.append(drop);
  }
}

export function coinRain(anchor, amount, label) {
  const box = layer(anchor, 'coins', 3200);
  rain(box, 34, 'coin', '₽');
  const total = el('b', 'total');
  box.append(el('span', 'from', label), total);
  const start = performance.now();
  const count = (now) => {
    const done = Math.min(1, (now - start) / 1600);
    total.textContent = `+ ₽ ${Math.round(amount * (1 - (1 - done) ** 3)).toLocaleString('es')}`;
    if (done < 1 && box.isConnected) requestAnimationFrame(count);
  };
  count(start);
}

// Franja arriba del juego cuando el dinero es para otra persona.
export function moneyNotice(anchor, text) {
  const notice = el('span', 'notice');
  notice.append(icon('coin'), ` ${text}`);
  layer(anchor, 'paid', 4000).append(notice);
}

function bigCard(anchor, id, ms, title, detail, images) {
  const box = layer(anchor, id, ms);
  const card = el('div', 'big');
  const row = el('div', 'faces');
  images.filter(Boolean).forEach((src, i) => {
    const face = Object.assign(new Image(), { src, alt: '' });
    face.style.animationDelay = `${0.3 + i * 0.1}s`;
    row.append(face);
  });
  card.append(el('b', '', title), row, el('span', '', detail));
  box.append(card);
  return box;
}

export function winnerCard(anchor, title, detail) {
  const box = bigCard(anchor, 'winner', 6000, title, detail, []);
  box.querySelector('b').prepend(icon('trophy'), ' ');
  rain(box, 40, 'confetti');
}
