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

// ---- Mando ----
// Sin configurar se usa la disposición estándar. Quien tenga un mando con los
// botones en otro orden los asigna una vez y queda guardado para ese modelo.

export const PAD_BUTTONS = ['a', 'b', 'l', 'r', 'start', 'select', 'up', 'down', 'left', 'right'];

let configuring = false;
const maps = new Map(); // asignación guardada por modelo de mando

const connected = () => [...(navigator.getGamepads?.() || [])].filter(Boolean);

function mapOf(id) {
  if (!maps.has(id)) {
    try {
      maps.set(id, JSON.parse(localStorage.getItem(`pad:${id}`)));
    } catch (_) {
      maps.set(id, null);
    }
  }
  return maps.get(id);
}

export function savePad(id, map) {
  maps.set(id, map);
  if (map) localStorage.setItem(`pad:${id}`, JSON.stringify(map));
  else localStorage.removeItem(`pad:${id}`);
}

// Algunos mandos dan la cruceta como un solo eje: 8 direcciones desde arriba, en
// el sentido del reloj, y un valor fuera de rango cuando está suelta.
const hatDirection = (value) => (Math.abs(value) > 1.05 ? -1 : Math.round((value + 1) * 3.5));

function isPressed(gp, bind) {
  if (bind.button !== undefined) return !!gp.buttons[bind.button]?.pressed;
  const value = gp.axes[bind.axis] ?? 0;
  if (bind.hat === undefined) return value * bind.sign > 0.5;
  const now = hatDirection(value);
  return now >= 0 && [7, 0, 1].includes((now - bind.hat + 8) % 8); // incluye las diagonales
}

// ---- Cruceta para emotes ----
// Se juega con la palanca, así que la cruceta reacciona; se puede apagar.

const DPAD = ['up', 'right', 'down', 'left']; // en este orden, las reacciones 1 a 4
let dpadEmotes = localStorage.getItem('dpad-emotes') !== '0';

export const dpadSends = () => dpadEmotes;

export function setDpadEmotes(on) {
  dpadEmotes = on;
  localStorage.setItem('dpad-emotes', on ? '1' : '0');
}

// La asignación de esa dirección, o null. La palanca (ejes 0 y 1) sigue moviendo.
function dpadBind(map, name) {
  if (!map) return { button: 12 + ['up', 'down', 'left', 'right'].indexOf(name) };
  const bind = map[name];
  return !bind || (bind.hat === undefined && bind.axis <= 1) ? null : bind;
}

// Direcciones de la cruceta pulsadas ahora, un bit por cada una de DPAD.
export function readDpad() {
  let mask = 0;
  for (const gp of dpadEmotes && !configuring ? connected() : []) {
    const map = mapOf(gp.id);
    DPAD.forEach((name, i) => {
      const bind = dpadBind(map, name);
      if (bind && isPressed(gp, bind)) mask |= 1 << i;
    });
  }
  return mask;
}

export function readKeys() {
  let pad = 0;
  for (const gp of configuring ? [] : connected()) {
    const map = mapOf(gp.id);
    const skip = (name) => dpadEmotes && DPAD.includes(name) && dpadBind(map, name);
    if (map) {
      for (const [name, bind] of Object.entries(map)) if (!skip(name) && isPressed(gp, bind)) pad |= BITS[name];
    } else {
      for (const [index, name] of Object.entries(PAD)) if (!skip(name) && gp.buttons[index]?.pressed) pad |= BITS[name];
    }
    if (gp.axes[0] < -0.5) pad |= BITS.left;
    if (gp.axes[0] > 0.5) pad |= BITS.right;
    if (gp.axes[1] < -0.5) pad |= BITS.up;
    if (gp.axes[1] > 0.5) pad |= BITS.down;
  }
  return keyboard | touch | pad;
}

// Mientras se asignan botones, el mando no mueve el juego.
export function configurePad(on) {
  configuring = on;
}

const snapshot = () => connected().map((gp) => ({ id: gp.id, index: gp.index, buttons: gp.buttons.map((b) => b.pressed), axes: [...gp.axes] }));

// Qué está pulsado ahora respecto del mando en reposo, o null.
function pressedSince(rest, now) {
  const button = now.buttons.findIndex((pressed, n) => pressed && !rest.buttons[n]);
  if (button >= 0) return { id: now.id, bind: { button } };
  for (let axis = 0; axis < now.axes.length; axis++) {
    const value = now.axes[axis];
    const old = rest.axes[axis];
    if (Math.abs(value) > 1.05) continue; // cruceta suelta
    if (Math.abs(old) > 1.05) return { id: now.id, bind: { axis, hat: hatDirection(value) } };
    if (Math.abs(value - old) > 0.6 && Math.abs(value) > 0.6) return { id: now.id, bind: { axis, sign: Math.sign(value) } };
  }
  return null;
}

// Devuelve una función que da cada pulsación nueva una sola vez: hay que soltar
// todo antes de que cuente la siguiente.
export function listenPad() {
  const rest = new Map();
  let held = true;
  return () => {
    let pressed = null;
    for (const now of snapshot()) {
      if (!rest.has(now.index)) rest.set(now.index, { buttons: now.buttons.map(() => false), axes: now.axes });
      pressed = pressed || pressedSince(rest.get(now.index), now);
    }
    const fresh = held ? null : pressed;
    held = !!pressed;
    return fresh;
  };
}
