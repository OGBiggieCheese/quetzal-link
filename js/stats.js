// Estadísticas acumuladas de todas las sesiones, guardadas en este dispositivo.

const KEY = 'totals';
const DAYS_MAX = 400;

export function totals() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch (_) {
    return {};
  }
}

export const clearTotals = () => localStorage.removeItem(KEY);

// added: { nombre: { ms, battles, captures, levels, faints, medals, rares } },
// con lo que hay que sumar desde la lectura anterior.
export function addTotals(added) {
  const all = totals();
  const today = new Date().toLocaleDateString('sv'); // AAAA-MM-DD
  for (const [name, amounts] of Object.entries(added)) {
    const player = all[name] ||= { days: [] };
    if (!player.days.includes(today)) player.days = [...player.days, today].slice(-DAYS_MAX);
    for (const [key, amount] of Object.entries(amounts)) player[key] = (player[key] || 0) + amount;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch (_) { /* sin sitio: se queda como estaba */ }
}
