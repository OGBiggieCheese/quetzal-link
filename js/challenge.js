// Reto del grupo: 30 minutos para atrapar y subir niveles. Lo lleva el anfitrión
// con las lecturas de equipos y reparte el marcador a los demás.

export const CHALLENGE_MS = 30 * 60 * 1000;
export const CAPTURE_POINTS = 3; // cada nivel vale 1

export function createChallenge(names, teams, now = Date.now()) {
  const players = names.map((name) => ({ name, captures: 0, mons: new Map(), caught: null }));
  const challenge = {
    end: now + CHALLENGE_MS,

    // Se llama con cada lectura de equipos.
    update(next) {
      next.forEach((entry, seat) => {
        const player = players[seat];
        if (!player || !entry) return;
        // Una captura cuenta cuando el combate pasa a «atrapado».
        if (player.caught === false && entry.caught) player.captures++;
        player.caught = Boolean(entry.caught);
        for (const mon of entry.team) {
          const seen = player.mons.get(mon.id);
          if (!seen) player.mons.set(mon.id, { first: mon.level, top: mon.level });
          else seen.top = Math.max(seen.top, mon.level);
        }
      });
    },

    state(time = Date.now(), done = time >= challenge.end) {
      const scores = players.map((p, seat) => {
        const levels = [...p.mons.values()].reduce((total, m) => total + m.top - m.first, 0);
        return { seat, name: p.name, captures: p.captures, levels, points: p.captures * CAPTURE_POINTS + levels };
      }).sort((a, b) => b.points - a.points);
      return { left: done ? 0 : Math.max(0, challenge.end - time), done, scores };
    },
  };
  challenge.update(teams);
  return challenge;
}

export const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export function winnerText({ scores }) {
  const best = scores[0]?.points || 0;
  const winners = scores.filter((s) => s.points === best);
  if (!best) return { title: 'Empate', detail: 'Nadie sumó puntos' };
  if (winners.length > 1) return { title: 'Empate', detail: `${winners.map((w) => w.name).join(' y ')} · ${best} puntos` };
  return { title: `🏆 ¡Ganó ${winners[0].name}!`, detail: `${winners[0].captures} atrapados · ${winners[0].levels} niveles · ${best} puntos` };
}
