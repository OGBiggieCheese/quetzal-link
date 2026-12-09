// Reloj del bucle, sonido y compresión de vídeo.
import { WIDTH, HEIGHT } from './engine.js';

// Los temporizadores de un worker no se frenan al cambiar de pestaña como
// requestAnimationFrame, así la sala no se congela si el anfitrión mira otra cosa.
export function startTicker(fn) {
  const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 4);'], { type: 'text/javascript' }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  worker.onmessage = fn;
  return () => worker.terminate();
}

// Cola circular de sonido. En vez de programar trocitos sueltos (que chasquean),
// se lee de forma continua y se acelera o frena hasta un 1,5 % para mantener un
// colchón de unos 70 ms. ScriptProcessor funciona también por http en la red local.
const CAPACITY = 65536; // muestras por canal
const CUSHION = 0.07;

export class AudioOut {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.alerts = true; // sonidos de los avisos (se pueden apagar aparte)
    this.volume = 1; // 0 a 1
    this.ring = [new Float32Array(CAPACITY), new Float32Array(CAPACITY)];
    this.write = 0;
    this.read = 0;
    this.rate = 32768;
    this.priming = true;
  }

  // Debe llamarse desde un clic o toque: los navegadores lo exigen.
  unlock() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.node = this.ctx.createScriptProcessor(1024, 0, 2);
      this.node.onaudioprocess = (e) => this.fill(e.outputBuffer);
      this.gain = this.ctx.createGain();
      this.node.connect(this.gain);
      this.gain.connect(this.ctx.destination);
      this.setVolume(this.volume);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // El sonido del juego como pista, para los clips (sin contar el volumen).
  tap() {
    if (!this.ctx) return null;
    this.recorded ||= this.ctx.createMediaStreamDestination();
    this.node.connect(this.recorded);
    return this.recorded.stream;
  }

  // Al cuadrado: la barra se nota pareja al oído.
  setVolume(volume) {
    this.volume = volume;
    if (this.gain) this.gain.gain.value = volume * volume;
  }

  // Campanitas de shiny: se generan aquí, con el mismo volumen que el juego.
  chime(radiant) {
    const notes = radiant ? [1047, 1319, 1568, 2093, 1760, 2349, 2637, 3136] : [1319, 1760, 2217, 2637, 2217, 2637, 3520];
    this.tune(notes, 0.085, 0.35);
  }

  // Avisos suaves: alguien entra, un regalo, un intercambio o una medalla.
  jingle(kind) {
    const [notes, step] = {
      join: [[784, 1047], 0.12],
      gift: [[880, 1109, 1319, 1760], 0.13],
      trade: [[659, 880, 659, 988], 0.11],
      badge: [[523, 659, 784, 1047, 784, 1047], 0.14],
      coins: [[1319, 1760, 1319, 1760, 2093, 1760, 2637], 0.07],
      ko: [[523, 440, 349, 262], 0.22],
    }[kind];
    this.tune(notes, step, 0.22);
  }

  tune(notes, step, loud) {
    if (!this.ctx || this.muted || !this.alerts || this.ctx.state !== 'running') return;
    notes.forEach((frequency, i) => {
      const at = this.ctx.currentTime + i * step;
      const tone = this.ctx.createOscillator();
      const level = this.ctx.createGain();
      tone.type = 'triangle';
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0, at);
      level.gain.linearRampToValueAtTime(loud, at + 0.01);
      level.gain.exponentialRampToValueAtTime(0.001, at + (i === notes.length - 1 ? 0.9 : 0.25));
      tone.connect(level);
      level.connect(this.gain);
      tone.start(at);
      tone.stop(at + 1);
    });
  }

  play(pcm, rate, channels = 2) {
    const frames = Math.floor(pcm.length / channels);
    if (!this.ctx || this.muted || !frames || this.ctx.state !== 'running') return;
    this.rate = rate;
    // Demasiado acumulado: se salta lo viejo para no arrastrar retraso.
    if (this.write - this.read + frames > rate * CUSHION * 4) this.read = this.write - Math.floor(rate * CUSHION);
    for (let i = 0; i < frames; i++) {
      const at = this.write % CAPACITY;
      this.ring[0][at] = pcm[i * channels] / 32768;
      this.ring[1][at] = pcm[i * channels + channels - 1] / 32768;
      this.write++;
    }
  }

  fill(output) {
    const left = output.getChannelData(0);
    const right = output.getChannelData(1);
    const target = this.rate * CUSHION;
    const level = this.write - this.read;
    if (this.priming && level >= target) this.priming = false;
    const error = Math.max(-1, Math.min(1, (level - target) / target));
    const step = (this.rate / this.ctx.sampleRate) * (1 + error * 0.015);
    for (let i = 0; i < left.length; i++) {
      if (this.priming || this.muted || this.write - this.read < 2) {
        this.priming = true;
        left[i] = right[i] = 0;
        continue;
      }
      const base = Math.floor(this.read);
      const mix = this.read - base;
      const a = base % CAPACITY;
      const b = (base + 1) % CAPACITY;
      left[i] = this.ring[0][a] + (this.ring[0][b] - this.ring[0][a]) * mix;
      right[i] = this.ring[1][a] + (this.ring[1][b] - this.ring[1][a]) * mix;
      this.read += step;
    }
  }
}

export class FrameEncoder {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.image = this.ctx.createImageData(WIDTH, HEIGHT);
    this.busy = false;
  }

  // Si la codificación anterior no ha terminado, este fotograma se salta.
  encode(pixels, done) {
    if (this.busy) return;
    this.busy = true;
    this.image.data.set(pixels);
    this.ctx.putImageData(this.image, 0, 0);
    this.canvas.toBlob(async (blob) => {
      try {
        if (blob) done(await blob.arrayBuffer());
      } finally {
        this.busy = false;
      }
    }, 'image/webp', 0.8); // donde no hay WebP, el navegador entrega PNG
  }
}
