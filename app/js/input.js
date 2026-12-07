// Teclado, mando y botones táctiles, combinados en la máscara de teclas de GBA.
const BITS = { a: 1, b: 2, select: 4, start: 8, right: 16, left: 32, up: 64, down: 128, r: 256, l: 512 };

const KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyX: 'a', KeyZ: 'b', Enter: 'start', Backspace: 'select', KeyA: 'l', KeyS: 'r',
};

// Índices del mando estándar del navegador.
const PAD = { 0: 'a', 1: 'b', 4: 'l', 5: 'r', 8: 'select', 9: 'start', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };

let keyboard = 0;
let touch = 0;

const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);

export function initInput(touchRoot) {
  window.addEventListener('keydown', (e) => {
    const name = KEYS[e.code];
    if (!name || typing(e)) return;
    keyboard |= BITS[name];
    e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    const name = KEYS[e.code];
    if (name) keyboard &= ~BITS[name];
  });
  window.addEventListener('blur', () => { keyboard = 0; touch = 0; });

  // Se mira qué botón hay bajo cada dedo, para poder deslizar por la cruceta.
  const pointers = new Map();
  const refresh = () => {
    touch = 0;
    const active = new Set();
    for (const { x, y } of pointers.values()) {
      const el = document.elementFromPoint(x, y)?.closest('[data-key]');
      if (!el || !touchRoot.contains(el)) continue;
      for (const name of el.dataset.key.split(' ')) touch |= BITS[name];
      active.add(el);
    }
    touchRoot.querySelectorAll('[data-key]').forEach((el) => el.classList.toggle('on', active.has(el)));
  };
  touchRoot.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    refresh();
  });
  window.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    refresh();
  });
  const release = (e) => {
    if (pointers.delete(e.pointerId)) refresh();
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  touchRoot.addEventListener('contextmenu', (e) => e.preventDefault());
}

export function readKeys() {
  let pad = 0;
  for (const gp of navigator.getGamepads?.() || []) {
    if (!gp) continue;
    for (const [index, name] of Object.entries(PAD)) if (gp.buttons[index]?.pressed) pad |= BITS[name];
    if (gp.axes[0] < -0.5) pad |= BITS.left;
    if (gp.axes[0] > 0.5) pad |= BITS.right;
    if (gp.axes[1] < -0.5) pad |= BITS.up;
    if (gp.axes[1] > 0.5) pad |= BITS.down;
  }
  return keyboard | touch | pad;
}
