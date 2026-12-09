// Tarjeta de la sesión: se dibuja en un canvas para verla y compartirla como imagen.

const WIDTH = 1080;
const MARGIN = 48;
const HEAD = 210;
const BLOCK = 372;
const GAP = 28;
const FOOT = 70;
const STATS = [['levels', 'niveles'], ['captures', 'atrapados'], ['battles', 'combates'], ['faints', 'bajas'], ['rares', 'shinys']];
const FONT = 'system-ui, "Segoe UI", sans-serif';

const load = (src) => new Promise((resolve) => {
  if (!src) { resolve(null); return; }
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = src;
});

function box(context, x, y, width, height, radius, color, line = 3) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.strokeStyle = color;
  context.lineWidth = line;
  context.stroke();
}

function write(context, text, x, y, size, color, { align = 'left', weight = 400, max } = {}) {
  context.font = `${weight} ${size}px ${FONT}`;
  context.fillStyle = color;
  context.textAlign = align;
  context.fillText(text, x, y, max);
}

// Fila de seis huecos con el equipo, a partir de `y`.
async function squad(context, team, y) {
  const slot = (WIDTH - MARGIN * 2 - 40) / 6;
  const images = await Promise.all(team.slice(0, 6).map((mon) => load(mon.image)));
  context.imageSmoothingEnabled = false;
  team.slice(0, 6).forEach((mon, i) => {
    const x = MARGIN + 20 + slot * i;
    box(context, x + 6, y, slot - 12, 146, 18, '#333', 2);
    const image = images[i];
    if (image) {
      const scale = Math.min((slot - 28) / image.width, 104 / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.globalAlpha = mon.fainted ? 0.35 : 1;
      context.drawImage(image, x + (slot - width) / 2, y + 6 + (104 - height) / 2, width, height);
      context.globalAlpha = 1;
    }
    write(context, `Nv ${mon.level}`, x + slot / 2, y + 134, 24, '#bbb', { align: 'center' });
  });
}

function blank(height) {
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height });
  const context = canvas.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.textBaseline = 'alphabetic';
  return { canvas, context };
}

// Foto al ganar una medalla: el equipo de todos en ese momento, primero quien ganó.
// players: [{ name, color, badges, winner, team: [{ image, level, fainted }] }]
export async function drawPhoto({ title, date, players }) {
  const block = 262;
  const { canvas, context } = blank(HEAD + players.length * (block + GAP) + FOOT);
  write(context, title, WIDTH / 2, 100, 54, '#ffd54a', { align: 'center', weight: 600, max: WIDTH - MARGIN * 2 });
  write(context, date, WIDTH / 2, 156, 32, '#999', { align: 'center' });
  let y = HEAD;
  for (const player of players) {
    box(context, MARGIN, y, WIDTH - MARGIN * 2, block, 28, player.color, player.winner ? 6 : 3);
    write(context, player.name, MARGIN + 32, y + 66, 46, player.color, { weight: 700, max: 460 });
    for (let i = 0; i < 8 && player.badges !== undefined; i++) {
      context.beginPath();
      context.arc(WIDTH - MARGIN - 44 - (7 - i) * 40, y + 50, 14, 0, Math.PI * 2);
      context.fillStyle = i < player.badges ? '#ffd54a' : '#000';
      context.fill();
      context.strokeStyle = i < player.badges ? '#fff' : '#555';
      context.lineWidth = 3;
      context.stroke();
    }
    await squad(context, player.team, y + 96);
    y += block + GAP;
  }
  write(context, 'quetzalLink', WIDTH / 2, canvas.height - 28, 24, '#555', { align: 'center' });
  return canvas;
}

// players: [{ name, color, levels, captures, battles, faints, rares, medals, team: [{ image, level, fainted }] }]
export async function drawCard({ time, date, players }) {
  const { canvas, context } = blank(HEAD + players.length * (BLOCK + GAP) + FOOT);

  context.letterSpacing = '14px';
  write(context, 'QUETZAL', WIDTH / 2, 92, 64, '#fff', { align: 'center', weight: 300 });
  context.letterSpacing = '0px';
  write(context, `Jugamos ${time} · ${date}`, WIDTH / 2, 148, 32, '#999', { align: 'center' });
  context.fillStyle = '#333';
  context.fillRect(MARGIN, 180, WIDTH - MARGIN * 2, 2);

  const best = Math.max(...players.map((p) => p.levels));
  let y = HEAD;
  for (const player of players) {
    const mvp = best > 0 && player.levels === best && players.length > 1;
    box(context, MARGIN, y, WIDTH - MARGIN * 2, BLOCK, 28, player.color, mvp ? 6 : 3);
    write(context, player.name, MARGIN + 32, y + 62, 46, player.color, { weight: 700, max: 460 });
    const notes = [mvp && 'Subió más niveles', player.medals && `+${player.medals} ${player.medals === 1 ? 'medalla' : 'medallas'}`].filter(Boolean);
    write(context, notes.join(' · '), WIDTH - MARGIN - 32, y + 58, 28, '#ffd54a', { align: 'right' });

    const column = (WIDTH - MARGIN * 2 - 40) / STATS.length;
    STATS.forEach(([key, label], i) => {
      const x = MARGIN + 20 + column * i + column / 2;
      write(context, String(player[key]), x, y + 142, 60, player[key] ? '#fff' : '#555', { align: 'center', weight: 600 });
      write(context, label, x, y + 180, 26, '#888', { align: 'center' });
    });

    await squad(context, player.team, y + 206);
    y += BLOCK + GAP;
  }
  write(context, 'quetzalLink', WIDTH / 2, canvas.height - 28, 24, '#555', { align: 'center' });
  return canvas;
}
