# Quetzal Link

Multijugador de GBA en el navegador, de 1 a 4 jugadores, con cable virtual.

## Usar

```powershell
node server.js
```

Abre la dirección de red local que muestra la consola (no `localhost`, para que el
enlace de invitación sirva a los demás).

1. Cada uno pone su nombre, elige su ROM y, si ya jugaba, importa su `.sav`.
2. Uno crea la sala y elige el modo; los demás entran con el código o el enlace.
3. Con todos dentro, el anfitrión pulsa **Empezar**.

| Modo | Quién emula | ROM | Si alguien se cae |
|---|---|---|---|
| A (teclas) | Todos | La misma en todos | Hay que crear sala nueva |
| B (vídeo) | El anfitrión | Solo el anfitrión | Se reconecta solo (o entra con el mismo nombre) |

**Intercambio o combate entre dos:** salid del multijugador dentro del juego,
pulsad *Cable y chat → Solo con…*, el otro acepta y volved a entrar al cable en el juego.

**Partidas:** guarda siempre desde el menú del juego y espera al aviso
*Partida guardada*. Hay dos copias:

- En el navegador de cada dispositivo (historial de 20 versiones).
- En `partidas/<nombre>/` del PC que ejecuta `server.js`, un `.sav` por cambio
  (hasta 200). Usa siempre el mismo nombre. Se recupera con *Traer copia del PC*.

La copia en el PC no existe si la web está en un hosting estático. Cualquiera en
tu red local que sepa tu nombre puede leer esa copia.

## Equipos y combates

Junto a la pantalla que miras se ve su equipo (nombre, nivel y vida), y avisa cuando
un amigo entra en combate. Las direcciones de memoria (`app/js/team.js`) son de Moemon
Quetzal español Alpha 9v1; en otra versión puede no aparecer nada.

## Fluidez

- **Qué modo usar:** el A si todos los dispositivos aguantan (ver `bench.html`); el B si alguno no.
- **Anfitrión:** el PC con mejor conexión, por cable si se puede. Es quien juega sin retraso de red.
- Teclas, fotogramas, imagen y sonido van por un canal sin reintentos (`app/js/net.js`);
  partidas, chat y cable por uno fiable.
- La velocidad x2/x4 no adelanta el reloj del cartucho.

## Carpetas

- `app/`: la web completa; es lo único que hay que publicar.
- `motor/`: los archivos del motor que modificamos (funciones añadidas al final de
  `mgba_splitscreen_web.c`). El resto del código fuente es
  [mgba-splitscreen](https://github.com/Spuds0588/mgba-splitscreen) en el commit
  `a8cb708e04be7d0ba8eabfd6b44349a43bc59607`.
- `engine/` (no se sube): clon de ese repositorio; `motor/` va en `mgba-splitscreen/web/`.
- `build.sh`: recompila el motor (necesita Docker abierto) y lo copia a `app/`.

## Licencia

El motor es mGBA / mgba-splitscreen, bajo MPL 2.0 (`app/LICENSE-mGBA.txt`). Si se
publica la web, hay que publicar también el código fuente modificado del motor.

No incluyas ROMs ni partidas en el repositorio ni en el hosting.
