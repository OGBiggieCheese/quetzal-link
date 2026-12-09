// Caídas: un Pokémon debilitado (con un golpe según el tipo del rival) y la
// derrota de todo el equipo. Van sobre la pantalla del juego, sin recibir toques.

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const random = (from, to) => from + Math.random() * (to - from);

// Por número de tipo del juego: nombre, color, forma y movimiento de las partículas.
const TYPES = [
  ['Normal', '#d8d8c0', 'star', 'burst'],
  ['Lucha', '#ff7a45', 'star', 'burst'],
  ['Volador', '#b8d8ff', 'feather', 'wind'],
  ['Veneno', '#c05cff', 'bubble', 'rise'],
  ['Tierra', '#d9a860', 'dot', 'burst'],
  ['Roca', '#b8a070', 'rock', 'fall'],
  ['Bicho', '#a8d820', 'dot', 'wind'],
  ['Fantasma', '#8a6cff', 'wisp', 'rise'],
  ['Acero', '#cfe3f0', 'shard', 'slash'],
  ['', '#cccccc', 'dot', 'burst'],
  ['Fuego', '#ff7b1c', 'flame', 'rise'],
  ['Agua', '#3fa9ff', 'drop', 'fall'],
  ['Planta', '#5fd35f', 'leaf', 'wind'],
  ['Eléctrico', '#ffe23f', 'bolt', 'strike'],
  ['Psíquico', '#ff5fae', 'ring', 'pulse'],
  ['Hielo', '#9ff3ff', 'shard', 'fall'],
  ['Dragón', '#7a6cff', 'flame', 'burst'],
  ['Siniestro', '#a0788c', 'shard', 'slash'],
  ['Hada', '#ffa8e0', 'star', 'rise'],
];

const SHAPES = {
  dot: (c, s) => { c.arc(0, 0, s * 0.5, 0, 7); },
  bubble: (c, s) => { c.arc(0, 0, s * 0.7, 0, 7); },
  ring: (c, s) => { c.arc(0, 0, s, 0, 7); },
  rock: (c, s) => { [[-1, -0.3], [-0.2, -1], [0.9, -0.5], [0.8, 0.7], [-0.5, 0.9]].forEach(([x, y]) => c.lineTo(x * s, y * s)); },
  shard: (c, s) => { c.moveTo(0, -s * 1.8); c.lineTo(s * 0.35, 0); c.lineTo(0, s * 1.8); c.lineTo(-s * 0.35, 0); },
  leaf: (c, s) => { c.ellipse(0, 0, s * 1.2, s * 0.5, 0, 0, 7); },
  feather: (c, s) => { c.ellipse(0, 0, s * 1.6, s * 0.35, 0, 0, 7); },
  drop: (c, s) => { c.moveTo(0, -s * 1.5); c.quadraticCurveTo(s, s * 0.6, 0, s); c.quadraticCurveTo(-s, s * 0.6, 0, -s * 1.5); },
  flame: (c, s) => { c.moveTo(0, -s * 1.8); c.bezierCurveTo(s * 1.4, -s * 0.2, s, s, 0, s); c.bezierCurveTo(-s, s, -s * 1.4, -s * 0.2, 0, -s * 1.8); },
  wisp: (c, s) => { c.arc(0, 0, s * 0.6, Math.PI, 0); c.quadraticCurveTo(s * 0.4, s, 0, s * 2); c.quadraticCurveTo(-s * 0.4, s, -s * 0.6, 0); },
  star: (c, s) => { for (let i = 0; i < 10; i++) { const r = i % 2 ? s * 0.4 : s * 1.2; c.lineTo(Math.sin(i * 0.628) * r, -Math.cos(i * 0.628) * r); } },
  bolt: (c, s) => { [[0.2, -2], [-0.8, 0.2], [-0.1, 0.2], [-0.4, 2], [0.8, -0.4], [0.1, -0.4]].forEach(([x, y]) => c.lineTo(x * s, y * s)); },
};

// Cómo arranca cada partícula, con la pantalla de w × h y el golpe en el centro.
const MOTIONS = {
  rise: (w, h) => ({ x: random(w * 0.2, w * 0.8), y: random(h * 0.55, h * 1.1), vx: random(-20, 20), vy: -random(h * 0.35, h * 0.8) }),
  fall: (w, h) => ({ x: random(w * 0.15, w * 0.85), y: random(-h * 0.5, h * 0.1), vx: 0, vy: random(h * 0.8, h * 1.4) }),
  wind: (w, h) => ({ x: random(-w * 0.6, w * 0.1), y: random(h * 0.1, h * 0.8), vx: random(w * 0.8, w * 1.4), vy: random(-h * 0.1, h * 0.2) }),
  burst: (w, h) => { const a = random(0, 6.28); const v = random(w * 0.2, w * 0.7); return { x: w / 2, y: h * 0.45, vx: Math.cos(a) * v, vy: Math.sin(a) * v }; },
  slash: (w, h) => ({ x: random(w * 0.25, w * 0.75), y: random(h * 0.2, h * 0.7), vx: -w * 0.5, vy: h * 0.5 }),
  strike: (w, h) => ({ x: random(w * 0.3, w * 0.7), y: random(h * 0.05, h * 0.65), vx: 0, vy: 0 }),
  pulse: (w, h) => ({ x: w / 2, y: h * 0.45, vx: 0, vy: 0 }),
};

// Dibuja el golpe durante `ms` en un lienzo propio.
function blow(canvas, [, color, shape, motion], ms) {
  const width = canvas.width = canvas.clientWidth;
  const height = canvas.height = canvas.clientHeight;
  const context = canvas.getContext('2d');
  const size = Math.max(5, width / 42);
  const count = motion === 'pulse' ? 5 : motion === 'strike' ? 22 : 60;
  const parts = Array.from({ length: count }, (_, i) => ({
    ...MOTIONS[motion](width, height),
    born: motion === 'pulse' ? i * 160 : random(0, ms * 0.45),
    life: motion === 'strike' ? 180 : motion === 'slash' ? 320 : random(600, 1100),
    size: size * random(0.6, 1.5),
    turn: motion === 'slash' ? 0.78 : motion === 'wind' ? random(-0.6, 0.6) : shape === 'rock' ? random(0, 6) : 0,
  }));
  const start = performance.now();
  const draw = (now) => {
    const time = now - start;
    context.clearRect(0, 0, width, height);
    for (const p of parts) {
      const age = time - p.born;
      if (age < 0 || age > p.life) continue;
      const done = age / p.life;
      context.save();
      context.translate(p.x + (p.vx * age) / 1000, p.y + (p.vy * age) / 1000);
      context.rotate(p.turn + (motion === 'burst' ? done * 3 : 0));
      context.globalAlpha = 1 - done * done;
      context.beginPath();
      SHAPES[shape](context, shape === 'ring' ? p.size * (1 + done * 12) : p.size);
      context.closePath();
      context.fillStyle = context.strokeStyle = color;
      context.lineWidth = 3;
      if (shape === 'ring' || shape === 'bubble') context.stroke();
      else context.fill();
      context.restore();
    }
    if (time < ms && canvas.isConnected) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

// ---- Muertes propias de cada tipo ----

// Por número de tipo, igual que TYPES.
const SPECIAL = ['dizzy', 'punch', 'tornado', 'melt', 'sink', 'crush', 'cocoon', 'ghost', 'slice', null,
  'burn', 'splash', 'drain', 'shock', 'float', 'freeze', 'blast', 'claw', 'charm'];
const NO_PARTICLES = ['splash', 'slice', 'claw', 'punch'];

// Dibujos que acompañan a cada muerte: [clase, contenido SVG].
const svg = (box, body) => `<svg viewBox="${box}" preserveAspectRatio="none">${body}</svg>`;
const PROPS = {
  punch: [['fist', svg('0 0 100 100', '<g fill="#ff5a3c" stroke="#3d0b00" stroke-width="3.500" stroke-linejoin="round" stroke-linecap="round"><path d="M32 72h40v22H32z" fill="#fff"/><path d="M14 36c0-9 15-9 15 0v-8c0-10 16-10 16 0v-2c0-10 17-10 17 0v4c0-9 17-9 17 1v25c0 12-9 18-18 18H32c-10 0-18-9-18-20z"/><path d="M29 36v16M45 28v22M62 30v20M14 52c10-8 32-6 34 4s-14 12-22 8" fill="none"/></g>')], ['twinkle', svg('0 0 100 100', '<path fill="#fff" d="M50 0l9 41 41 9-41 9-9 41-9-41-41-9 41-9z"/>')]],
  tornado: [['funnel', svg('0 0 100 100', '<g fill="none" stroke="#cfe6ff" stroke-width="3.500" stroke-linecap="round"><path d="M4 12q46 16 92 0M10 28q40 15 80-1M18 44q32 14 64-1M26 60q24 12 48-1M34 75q16 9 32-1M42 89q8 6 16-1"/></g>')]],
  melt: [['puddle', '']],
  sink: [['hole', svg('0 0 100 30', '<ellipse cx="50" cy="15" rx="46" ry="12" fill="#1d1005"/><path d="M4 15l-4-5M20 4l-3-4M96 16l4 5M78 26l5 4M30 27l-6 3M66 4l5-4" stroke="#d9a860" stroke-width="2"/>')]],
  crush: [['boulder', svg('0 0 100 70', '<path d="M8 66 2 40 18 12 46 2l32 7 20 28-8 29z" fill="#8d7a56" stroke="#3d3220" stroke-width="3" stroke-linejoin="round"/><path d="M18 12 46 2l32 7 20 28-26-12-30-2-24 14L2 40z" fill="#b9a67c"/><path d="M98 37 90 66H46l28-14z" fill="#6b5b3e"/><path d="M30 14l8 18-14 12M62 12l-6 14 18 8 2 18" fill="none" stroke="#3d3220" stroke-width="2.500"/>')], ['dust', '']],
  cocoon: [['silk', svg('0 0 100 100', '<ellipse cx="50" cy="52" rx="34" ry="46" fill="#f2f2e6" stroke="#bdbda8" stroke-width="2"/><path d="M18 34q34 20 66-4M16 52q36 22 70-2M20 72q30 14 60-6M30 14q20 22 46 12M32 90q14-26 44-24" fill="none" stroke="#c9c9b4" stroke-width="2"/>')]],
  ghost: [['shadow', ''], ['eyes', svg('0 0 100 40', '<g fill="#c9a8ff"><path d="M8 12q18-6 28 18-22 6-28-18zM92 12q-18-6-28 18 22 6 28-18z"/></g>')]],
  drain: [['vines', svg('0 0 100 100', '<g fill="none" stroke="#3fae3f" stroke-width="5" stroke-linecap="round"><path pathLength="1" d="M10 104C0 70 90 82 76 54S20 46 34 24"/><path pathLength="1" d="M90 104C104 72 8 66 24 42s56-6 46-26"/><path pathLength="1" d="M52 104C40 86 70 80 66 66"/></g>')]],
  freeze: [['ice', '']],
  blast: [['fireball', ''], ['crater', '']],
  claw: [['dark', ''], ['slashes', svg('0 0 100 100', '<g stroke="#ff2b4d" stroke-width="5" stroke-linecap="round"><path pathLength="1" d="M18 8 62 92"/><path pathLength="1" d="M36 4 80 88"/><path pathLength="1" d="M56 2 96 78"/></g>')]],
  dizzy: [['orbit', '<i>★</i><i>★</i><i>★</i>']],
  charm: [['hearts', '<i>♥</i><i>♥</i><i>♥</i><i>♥</i><i>♥</i><i>♥</i><i>♥</i>']],
  slice: [['cut', '']],
};
// Los que parten el sprite en trozos: recortes de cada uno.
const PIECES = {
  slice: ['0 0, 100% 0, 100% 35%, 0 65%', '0 65%, 100% 35%, 100% 100%, 0 100%'],
  freeze: ['0 0, 55% 0, 45% 52%, 0 40%', '55% 0, 100% 0, 100% 55%, 45% 52%', '0 40%, 45% 52%, 40% 100%, 0 100%', '45% 52%, 100% 55%, 100% 100%, 40% 100%'],
};

function dress(stage, special) {
  for (const [name, body] of PROPS[special] || []) {
    const prop = el('span', `prop ${name}`);
    prop.innerHTML = body; // solo dibujos fijos de arriba
    prop.querySelectorAll('i').forEach((i, n) => i.style.setProperty('--n', n));
    stage.append(prop);
  }
  const victim = stage.querySelector('.victim');
  (PIECES[special] || []).forEach((shape, i) => {
    const piece = picture(victim.src, `piece p${i}`);
    piece.style.clipPath = `polygon(${shape})`;
    stage.append(piece);
  });
}
const SPLASH_HIT = 550; // ms: igual que el retraso de «splash-out» en el CSS
const SPLASH_OUT = 800;

// Chorro de agua desde la izquierda que alcanza al Pokémon y se lo lleva.
function hydro(canvas, stage) {
  const width = canvas.width = canvas.clientWidth;
  const height = canvas.height = canvas.clientHeight;
  const context = canvas.getContext('2d');
  const x = width / 2;
  const y = stage.offsetTop + stage.offsetHeight * 0.55;
  const thick = stage.offsetHeight * 0.55;
  const start = performance.now();
  const draw = (now) => {
    const time = now - start;
    context.clearRect(0, 0, width, height);
    const front = time < SPLASH_HIT
      ? (x * Math.max(0, time - 200)) / (SPLASH_HIT - 200)
      : x + (width * 1.1 * (time - SPLASH_HIT) ** 2) / SPLASH_OUT ** 2;
    const fade = Math.max(0, 1 - Math.max(0, time - 1500) / 400);
    if (front > 0) {
      // Tres capas: agua, claro y espuma en el centro, con el borde ondulando.
      [['#2b7fe0', 1, 0.85], ['#6fc3ff', 0.62, 0.9], ['#e8f8ff', 0.26, 0.95]].forEach(([color, share, alpha], layerIndex) => {
        const half = (thick * share * fade) / 2;
        const wave = (px, side) => side * (half + Math.sin(px / 17 - time / 40 + layerIndex * 2 + side) * half * 0.18);
        context.beginPath();
        for (let px = 0; px <= front; px += 8) context.lineTo(px, y + wave(px, -1));
        context.arc(Math.min(front, width * 1.5), y, half * 1.15, -Math.PI / 2, Math.PI / 2);
        for (let px = front; px >= 0; px -= 8) context.lineTo(px, y + wave(px, 1));
        context.fillStyle = color;
        context.globalAlpha = alpha * fade;
        context.fill();
      });
      // Salpicaduras en la punta.
      context.fillStyle = '#cfeaff';
      for (let i = 0; i < 26; i++) {
        context.globalAlpha = Math.random() * fade;
        context.beginPath();
        context.arc(front + random(-thick * 0.4, thick * 0.7), y + random(-thick, thick), random(2, 6), 0, 7);
        context.fill();
      }
      context.globalAlpha = 1;
    }
    if (time < 1900 && canvas.isConnected) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}

const BONES = `<svg viewBox="0 0 60 90" preserveAspectRatio="xMidYMid meet">
<g fill="#fff"><path d="M30 4c13 0 20 9 20 20 0 7-3 11-8 13v6H18v-6c-5-2-8-6-8-13C10 13 17 4 30 4z"/></g>
<g fill="#000"><ellipse cx="22" cy="24" rx="5.500" ry="6.500"/><ellipse cx="38" cy="24" rx="5.500" ry="6.500"/><path d="M30 29l-3 6h6z"/></g>
<g stroke="#000" stroke-width="1.500"><path d="M24 37v6M30 37v6M36 37v6"/></g>
<g stroke="#fff" stroke-width="3.500" stroke-linecap="round" fill="none">
<path d="M30 46v22M20 50q10-5 20 0M21 57q9-5 18 0M23 63q7-4 14 0M20 49 9 60l-3 11M40 49l11 11 3 11M30 69l-10 8-3 11M30 69l10 8 3 11"/></g></svg>`;

// Ajusta el esqueleto a la parte dibujada del sprite, que tiene margen alrededor.
function fitBones(bones, image) {
  const size = image.naturalWidth;
  if (!size) return;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: image.naturalHeight });
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let left = canvas.width; let top = canvas.height; let right = 0; let bottom = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (!data[i]) continue;
    const px = ((i - 3) / 4) % canvas.width;
    const py = Math.floor((i - 3) / 4 / canvas.width);
    left = Math.min(left, px); right = Math.max(right, px);
    top = Math.min(top, py); bottom = Math.max(bottom, py);
  }
  if (right <= left) return;
  Object.assign(bones.style, {
    left: `${(left / canvas.width) * 100}%`,
    top: `${(top / canvas.height) * 100}%`,
    width: `${((right - left + 1) / canvas.width) * 100}%`,
    height: `${((bottom - top + 1) / canvas.height) * 100}%`,
  });
}

// Humo y, si es eléctrico, el esqueleto que parpadea.
function scorch(stage, special) {
  if (special === 'shock') {
    const bones = el('span', 'bones');
    bones.innerHTML = BONES;
    const victim = stage.querySelector('.victim');
    victim.decode().then(() => fitBones(bones, victim)).catch(() => {});
    stage.append(bones);
  }
  for (let i = 0; i < 6; i++) {
    const puff = el('i', 'smoke');
    puff.style.left = `${random(22, 68)}%`;
    puff.style.animationDelay = `${1.7 + i * 0.16}s`;
    stage.append(puff);
  }
}

function layer(anchor, id, className) {
  const area = anchor.getBoundingClientRect();
  const box = el('div', className);
  box.id = id;
  box.setAttribute('role', 'status');
  Object.assign(box.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
  document.body.append(box);
  return box;
}

const picture = (src, className) => Object.assign(new Image(), { src, alt: '', className });

// ---- Cola: de una en una, para que no se pisen ----

const FAINT_MS = 3200;
const WIPE_MS = 7000;
const queue = [];
let busy = false;

function next() {
  const job = queue.shift();
  busy = Boolean(job);
  if (job) setTimeout(next, job());
}

function play(job) {
  queue.push(job);
  if (!busy) next();
}

// full: la propia o la que se está mirando; las demás, en pequeño arriba.
// data: { image, title, detail, type }
export function faintCard(anchor, { image, title, detail, type }, full) {
  play(() => {
    const kind = TYPES[type] || TYPES[9];
    const box = layer(anchor, 'faint', full ? 'fall' : 'fall small');
    box.style.setProperty('--tone', kind[1]);
    const stage = el('div', 'stage');
    if (image) stage.append(picture(image, 'victim'), picture(image, 'soul'));
    const text = el('div', 'text');
    text.append(el('b', '', title), el('span', '', detail));
    const canvas = el('canvas', 'blow');
    box.append(el('i', 'flash'), stage, canvas, text);
    const special = full && image && !still() ? SPECIAL[type] : null;
    if (special) {
      box.classList.add('special', special);
      dress(stage, special);
    }
    if (special === 'burn' || special === 'shock') scorch(stage, special);
    if (special === 'splash') hydro(canvas, stage);
    else if (!still() && !NO_PARTICLES.includes(special)) blow(canvas, kind, 1900);
    setTimeout(() => box.remove(), FAINT_MS);
    return FAINT_MS;
  });
}

// Todo el equipo fuera de combate. images: las caras de los caídos.
export function wipeCard(anchor, detail, images) {
  play(() => {
    const box = layer(anchor, 'ko', 'wipe');
    const title = el('b', 'title');
    [...'DERROTA'].forEach((letter, i) => {
      const span = el('span', '', letter);
      span.style.animationDelay = `${0.25 + i * 0.09}s`;
      title.append(span);
    });
    const row = el('div', 'fallen');
    images.filter(Boolean).forEach((src, i) => {
      const one = el('div');
      one.style.setProperty('--wait', `${1.3 + i * 0.42}s`);
      one.append(picture(src, 'victim'), picture(src, 'soul'));
      row.append(one);
    });
    box.append(el('i', 'flash'), title, row, el('p', '', detail));
    setTimeout(() => box.remove(), WIPE_MS);
    return WIPE_MS;
  });
}

export const typeName = (type) => TYPES[type]?.[0] || '';
