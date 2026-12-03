const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = process.cwd();
const PORT = Number(process.env.PORT || 8080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let decodedPath = '/';
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch (_) {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  const rel = decodedPath.replace(/^[/\\]+/, '');
  let target = path.resolve(ROOT, rel);
  const normRoot = process.platform === 'win32' ? ROOT.toLowerCase() : ROOT;
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target;
  if (normTarget !== normRoot && !normTarget.startsWith(normRoot + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, 'index.html');
  }

  // Prevent exposing internal .nusaserver directory
  if (path.relative(ROOT, target).startsWith('.nusaserver')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[NusaServer Static] Serving ${ROOT} on http://0.0.0.0:${PORT}`);
});
