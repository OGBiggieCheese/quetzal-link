// Iconos de línea propios, para que se vean igual en todos los dispositivos.
// En el HTML: <i data-icon="chat"></i>. En un mensaje de chat: la palabra :chat:.

const face = '<circle cx="12" cy="12" r="9"/>';
const ICONS = {
  chat: '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
  swap: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  group: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.5c2.2.8 3.5 2.7 3.5 5.5"/>',
  casino: '<rect x="3" y="5" width="15" height="15" rx="2"/><path d="M3 9h15M8 9v11M13 9v11M18 13h3V7"/><circle cx="21" cy="6" r="1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  film: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>',
  grave: '<path d="M6 21V9a6 6 0 0 1 12 0v12M3 21h18M12 8v7M9 10.500h6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  up: '<path d="M12 7l6 10H6z" fill="currentColor"/>',
  down: '<path d="M12 17 6 7h12z" fill="currentColor"/>',
  left: '<path d="M7 12l10-6v12z" fill="currentColor"/>',
  right: '<path d="M17 12 7 18V6z" fill="currentColor"/>',
  smile: `${face}<path d="M8 14c2 3 6 3 8 0M9 9v1M15 9v1"/>`,
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
  crown: '<path d="M3 7l5 4 4-6 4 6 5-4-2 11H5z"/>',
  medal: '<circle cx="12" cy="15" r="6"/><path d="M8.5 10 5 3h5l2 5 2-5h5l-3.500 7"/>',
  flag: '<path d="M5 21V4M5 4h14l-3 5 3 5H5"/>',
  sword: '<path d="M20 4l-1 5-9 9-4-4 9-9zM4 20l4-4M4 14l6 6"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H3c0 3 2 5 4 5M17 6h4c0 3-2 5-4 5M12 14v4M8 20h8"/>',
  shine: '<path d="M10 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM18 15v6M15 18h6"/>',
  rainbow: '<path d="M3 18a9 9 0 0 1 18 0M7 18a5 5 0 0 1 10 0M11 18a1 1 0 0 1 2 0"/>',
  timer: '<circle cx="12" cy="14" r="7"/><path d="M12 14v-4M9 3h6M12 3v4M18 8l1.5-1.5"/>',
  coin: `${face}<path d="M10 17V7h3a3 3 0 0 1 0 6H8M8 15h6"/>`,
  heart: '<path d="M12 20C5 15 3 12 3 8.500A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 9 1.500c0 3.500-2 6.500-9 11.500z"/>',
};

export const isIcon = (name) => Object.hasOwn(ICONS, name);

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon i-${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

for (const place of document.querySelectorAll('[data-icon]')) place.append(icon(place.dataset.icon));
