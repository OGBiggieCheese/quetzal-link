// Flecha hacia el shiny o radiante del mapa: en el borde de la pantalla si está
// fuera de la vista, y encima de él cuando ya se ve. No recibe toques.

const TILE = 16;
const CENTER_X = 120;        // el jugador, en píxeles de la pantalla de 240 × 160
const CENTER_Y = 80;
const EDGE_X = 106;          // hasta dónde llega la flecha desde el centro
const EDGE_Y = 66;
const MARGIN = 6;

let layer = null;

// canvas: la pantalla grande. rare: salvajes con dx y dy en casillas.
export function guide(canvas, rare) {
  const list = rare.filter((m) => m.dx !== undefined);
  if (!list.length) {
    layer?.remove();
    layer = null;
    return;
  }
  if (!layer) {
    layer = Object.assign(document.createElement('div'), { id: 'guide' });
    layer.setAttribute('aria-hidden', 'true');
    document.body.append(layer);
  }
  const area = canvas.getBoundingClientRect();
  const scale = area.width / 240;
  Object.assign(layer.style, { left: `${area.left}px`, top: `${area.top}px`, width: `${area.width}px`, height: `${area.height}px` });
  while (layer.children.length > list.length) layer.lastChild.remove();
  while (layer.children.length < list.length) {
    const mark = document.createElement('span');
    mark.append(document.createElement('i'), document.createElement('b'));
    layer.append(mark);
  }
  list.forEach((mon, i) => {
    const mark = layer.children[i];
    const x = mon.dx * TILE;
    const y = mon.dy * TILE;
    const seen = Math.abs(x) <= CENTER_X - MARGIN && y >= MARGIN - CENTER_Y + 16 && y <= CENTER_Y - MARGIN;
    // Fuera de la vista se recorta la dirección hasta tocar el borde.
    const reach = seen ? 1 : Math.min(EDGE_X / Math.abs(x || 1), EDGE_Y / Math.abs(y || 1));
    const left = CENTER_X + x * reach;
    const top = seen ? CENTER_Y + y - 15 : CENTER_Y + y * reach;
    mark.className = `${mon.radiant ? 'radiant' : 'shiny'}${seen ? ' seen' : ''}`;
    Object.assign(mark.style, { left: `${left * scale}px`, top: `${top * scale}px` });
    mark.firstChild.style.rotate = `${seen ? 90 : (Math.atan2(y, x) * 180) / Math.PI}deg`;
    mark.lastChild.textContent = seen ? '' : `${Math.abs(mon.dx) + Math.abs(mon.dy)}`;
  });
}
