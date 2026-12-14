import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT || 4173);
const USE_HTTPS = process.argv.includes('--https') || process.env.HTTPS === '1';
// 0.0.0.0 so a phone on the same Wi-Fi can reach it; override with HOST.
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function resolveRequestPath(urlPath) {
  const pathname = decodeURIComponent(urlPath.split('?')[0]);
  const normalized = normalize(pathname).replace(/^([/\\])+/, '');
  const candidate = resolve(join(ROOT, normalized || 'index.html'));
  if (candidate !== ROOT && !candidate.startsWith(ROOT + sep)) return null;
  return candidate;
}

async function handle(req, res) {
  if (!req.url) return send(res, 400, 'Bad request');

  let filePath = resolveRequestPath(req.url);
  if (!filePath) return send(res, 403, 'Forbidden');

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    return send(res, 404, 'Not found');
  }

  try {
    const body = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
    send(res, 200, body, type);
  } catch {
    send(res, 404, 'Not found');
  }
}

/** LAN addresses a phone could type in, best guess first. */
function lanAddresses() {
  const found = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}

function loadCertificates() {
  const keyPath = resolve(ROOT, process.env.TLS_KEY || 'certs/dev-key.pem');
  const certPath = resolve(ROOT, process.env.TLS_CERT || 'certs/dev-cert.pem');
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    console.error('HTTPS needs a certificate. Generate one first:');
    console.error('  npm run cert');
    process.exit(1);
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

const server = USE_HTTPS
  ? createSecureServer(loadCertificates(), handle)
  : createServer(handle);

server.listen(PORT, HOST, () => {
  const scheme = USE_HTTPS ? 'https' : 'http';
  console.log(`OpenMeet running at ${scheme}://localhost:${PORT}`);
  for (const address of lanAddresses()) {
    const note = USE_HTTPS ? '' : '   <- camera/mic stay blocked on a phone (not https)';
    console.log(`  On your phone: ${scheme}://${address}:${PORT}${note}`);
  }
  if (USE_HTTPS) {
    console.log('Your phone will warn about the certificate once — accept it, then allow camera/mic.');
  } else {
    console.log('Tip: npm run start:https serves https so phones can use the camera and microphone.');
  }
});
