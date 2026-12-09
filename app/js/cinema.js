// Modo cine: una sola pantalla enorme que salta sola a donde está lo interesante.
// Un shiny o radiante manda sobre un combate; sin nada, va rotando.

const MIN_HOLD = 4000;    // nunca cambia antes de esto
const SHARE = 12000;      // dos con lo mismo se turnan
const IDLE = 20000;       // si no pasa nada, ronda lenta

const score = (entry) => (entry?.rare?.length ? 2 : entry?.battle ? 1 : 0);

// A qué asiento mirar. teams: lo leído de cada uno; held: ms con el actual.
export function nextShot(teams, count, current, held) {
  const scores = Array.from({ length: count }, (_, seat) => score(teams[seat]));
  const best = Math.max(...scores, 0);
  if (held < MIN_HOLD) return current;
  if ((scores[current] ?? 0) === best && held < (best ? SHARE : IDLE)) return current;
  // El siguiente en turno de los que tienen lo más interesante.
  for (let i = 1; i <= count; i++) {
    const seat = (current + i) % count;
    if (scores[seat] === best) return seat;
  }
  return current;
}

// room: { teams(), count(), watching(), watch(seat) }
export function createCinema(room) {
  let timer = 0;
  let since = 0;
  const exit = document.getElementById('cinema-exit');

  function stop() {
    clearInterval(timer);
    timer = 0;
    document.body.classList.remove('cinema');
    exit.hidden = true;
  }

  function start() {
    document.body.classList.add('cinema');
    exit.hidden = false;
    since = 0; // la primera vez ya puede saltar
    clearInterval(timer);
    timer = setInterval(() => {
      const current = room.watching();
      const seat = nextShot(room.teams(), room.count(), current, Date.now() - since);
      if (seat === current) return;
      since = Date.now();
      room.watch(seat);
    }, 1000);
  }

  exit.onclick = stop;
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && timer) stop(); });
  return { start, stop, get on() { return Boolean(timer); } };
}
