// Emotes de un conjunto público de 7TV. No se copian al proyecto: la lista y las
// imágenes se piden a sus servidores. Si fallan, queda el nombre escrito.
import { icon, isIcon } from './icons.js';

const SET = '63ceff42dedb49b243844225';
const RECENT = 'emotes-recent';

const emotes = new Map(); // nombre → { id, ratio }
let loading = null;

export function loadEmotes() {
  loading ||= fetch(`https://7tv.io/v3/emote-sets/${SET}`)
    .then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    })
    .then((set) => {
      for (const { id, name, data } of set.emotes || []) {
        if (!/^[0-9A-Za-z]+$/.test(id) || !name) continue;
        const file = data?.host?.files?.[0];
        emotes.set(name, { id, ratio: file?.width && file?.height ? file.width / file.height : 1 });
      }
    })
    .catch((err) => {
      loading = null; // se vuelve a intentar la próxima vez
      throw err;
    });
  return loading;
}

export const isEmote = (name) => emotes.has(name);

// Primero los usados hace poco en este dispositivo.
export function emoteNames() {
  let recent = [];
  try {
    recent = JSON.parse(localStorage.getItem(RECENT)) || [];
  } catch (_) { /* lista dañada: se ignora */ }
  const first = recent.filter((name) => emotes.has(name));
  return [...first, ...[...emotes.keys()].filter((name) => !first.includes(name))];
}

export function remember(name) {
  const recent = emoteNames().slice(0, 12);
  localStorage.setItem(RECENT, JSON.stringify([name, ...recent.filter((n) => n !== name)]));
}

// La proporción se fija de antemano para medir el mensaje antes de que cargue.
export function emoteImage(name, size = '2x') {
  const { id, ratio } = emotes.get(name);
  const img = document.createElement('img');
  img.className = 'emote';
  img.alt = name;
  img.title = name;
  img.loading = size === '1x' ? 'lazy' : 'eager';
  img.style.aspectRatio = String(ratio);
  img.src = `https://cdn.7tv.app/emote/${id}/${size}.webp`;
  return img;
}

// El texto de un mensaje, con los nombres de emotes cambiados por su imagen y
// las palabras :nombre: por su icono.
export function withEmotes(text) {
  return String(text).split(/(\s+)/).map((word) => {
    const name = /^:([a-z]+):$/.exec(word)?.[1];
    if (name && isIcon(name)) return icon(name);
    return emotes.has(word) ? emoteImage(word) : word;
  });
}
