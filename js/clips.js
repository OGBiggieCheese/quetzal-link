// Clips de lo último que pasó en la pantalla que se mira. El navegador no puede
// recortar un vídeo ya grabado, así que hay dos grabadoras desfasadas 30 s que se
// reinician por turnos: la más antigua siempre guarda entre 30 y 60 s.

const HALF = 30000;
const TYPES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];

export function createClips(source, audio) {
  // Formatos que el navegador dice admitir, del más fácil de compartir al menos.
  const types = window.MediaRecorder && HTMLCanvasElement.prototype.captureStream
    ? TYPES.filter((t) => MediaRecorder.isTypeSupported(t)) : [];
  const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 320 });
  const context = canvas.getContext('2d', { alpha: false });
  let stream = null;
  let slots = []; // la más antigua, primero
  let drawing = 0;
  let rotating = 0;

  function record() {
    const type = types[0];
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1500000 });
    // A veces el formato falla al empezar (p. ej. sonido a 96 kHz): se prueba otro.
    recorder.onerror = () => {
      if (type !== types[0] || types.length < 2 || !slots.length) return;
      types.shift();
      slots.forEach(quit);
      slots = [record()];
      schedule();
    };
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.start();
    return { recorder, chunks, type, since: Date.now() };
  }

  const quit = (slot) => { if (slot.recorder.state !== 'inactive') slot.recorder.stop(); };

  // Cada 30 s: arranca la segunda o se renueva la más antigua.
  function rotate() {
    if (slots.length > 1) quit(slots.shift());
    slots.push(record());
  }

  const schedule = () => {
    clearInterval(rotating);
    rotating = setInterval(rotate, HALF);
  };

  return {
    supported: types.length > 0,
    get running() { return slots.length > 0; },

    start() {
      if (!types.length || slots.length) return;
      context.imageSmoothingEnabled = false;
      const draw = () => context.drawImage(source, 0, 0, canvas.width, canvas.height);
      draw();
      stream = canvas.captureStream(30);
      for (const track of audio.tap()?.getAudioTracks() || []) stream.addTrack(track);
      drawing = setInterval(draw, 1000 / 30);
      slots = [record()];
      schedule();
    },

    stop() {
      clearInterval(drawing);
      clearInterval(rotating);
      slots.forEach(quit);
      slots = [];
      // Solo el vídeo: la pista de sonido se vuelve a usar.
      stream?.getVideoTracks().forEach((track) => track.stop());
      stream = null;
    },

    // Entrega { blob, extension, seconds } y sigue grabando.
    save() {
      const slot = slots.shift();
      if (!slot) return Promise.resolve(null);
      const seconds = Math.round((Date.now() - slot.since) / 1000);
      const done = new Promise((resolve) => {
        if (slot.recorder.state === 'inactive') { resolve(null); return; }
        const { type, chunks } = slot;
        slot.recorder.onstop = () => resolve({ blob: new Blob(chunks, { type }), extension: type.includes('mp4') ? 'mp4' : 'webm', seconds });
      });
      quit(slot);
      slots.push(record());
      schedule();
      return done;
    },
  };
}
