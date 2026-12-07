// Servidor para jugar desde el PC y desde móviles de la misma red Wi-Fi.
// Además guarda en partidas/ una copia de cada partida que cambia.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, 'app');
const SAVES = path.join(__dirname, 'partidas');
const MAX_SAVE = 200000;
const KEEP = 200; // versiones por jugador
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// Solo letras, números, guion y guion bajo: el nombre acaba siendo una carpeta.
const folderFor = (player) =>
  path.join(SAVES, String(player || '').normalize('NFC').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 16) || 'jugador');

const versions = (dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.sav')).sort();
  } catch (_) {
    return [];
  }
};

// Nunca se sobrescribe: cada cambio es un archivo nuevo.
function storeSave(dir, data) {
  const list = versions(dir);
  const last = list[list.length - 1];
  if (last && fs.readFileSync(path.join(dir, last)).equals(data)) return;
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(dir, `${stamp}.sav`), data, { flag: 'wx' });
  versions(dir).slice(0, -KEEP).forEach((f) => fs.unlinkSync(path.join(dir, f)));
}

function api(req, res, url) {
  const dir = folderFor(url.searchParams.get('player'));
  if (req.method === 'GET') {
    const last = versions(dir).pop();
    if (!last) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(path.join(dir, last)));
    return;
  }
  // Exigir este tipo impide que otra web envíe datos aquí desde el navegador.
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/octet-stream') {
    res.writeHead(405).end();
    return;
  }
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_SAVE) req.destroy();
    else chunks.push(chunk);
  });
  req.on('end', () => {
    try {
      if (size < 512) {
        res.writeHead(400).end();
        return;
      }
      storeSave(dir, Buffer.concat(chunks));
      res.writeHead(204).end();
    } catch (err) {
      console.error('No se pudo guardar la partida:', err.message);
      res.writeHead(500).end();
    }
  });
}

http.createServer((req, res) => {
  let name;
  let url;
  try {
    url = new URL(req.url, 'http://x');
    name = decodeURIComponent(url.pathname);
  } catch (_) {
    res.writeHead(400).end();
    return;
  }
  if (name === '/api/save') {
    api(req, res, url);
    return;
  }
  if (name.endsWith('/')) name += 'index.html';
  const file = path.join(ROOT, name);
  if (!file.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('No encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}).listen(PORT, '0.0.0.0', () => {
  console.log(`En este PC:   http://localhost:${PORT}/`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`En el móvil:  http://${net.address}:${PORT}/`);
      }
    }
  }
});
