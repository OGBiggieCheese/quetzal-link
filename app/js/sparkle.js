// Aviso de shiny o radiante: una tarjeta pequeña en la esquina de la pantalla del
// juego, con un estallido de estrellas. No tapa el mapa ni los controles.

const STAY_MS = 3800;

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text || '' });

function stars(box, count, delay) {
  for (let i = 0; i < count; i++) {
    const star = el('i', 'star');
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const far = 26 + Math.random() * 20;
    star.style.setProperty('--x', `${Math.cos(angle) * far}px`);
    star.style.setProperty('--y', `${Math.sin(angle) * far}px`);
    star.style.setProperty('--size', `${7 + Math.random() * 9}px`);
    star.style.animationDelay = `${delay + Math.random() * 0.2}s`;
    box.append(star);
  }
}

// anchor: pantalla del juego en cuya esquina aparece. onClick: al tocarla.
export function celebrate({ anchor, title, detail, image, radiant, onClick }) {
  document.getElementById('sparkle')?.remove();
  const area = anchor.getBoundingClientRect();
  const box = el('button', radiant ? 'radiant' : '');
  box.id = 'sparkle';
  box.type = 'button';
  Object.assign(box.style, { left: `${area.left + 4}px`, top: `${area.top + 4}px`, maxWidth: `${area.width * 0.62}px` });
  box.onclick = () => { box.remove(); onClick?.(); };

  const icon = el('span', 'icon');
  if (image) icon.append(Object.assign(new Image(), { src: image, alt: '' }));
  stars(icon, 8, 0.1);
  stars(icon, 6, 1.1);
  const text = el('span', 'text');
  text.append(el('b', '', title), el('span', '', detail));
  box.append(icon, text);
  document.body.append(box);
  setTimeout(() => box.remove(), STAY_MS);
}
