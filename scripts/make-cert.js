/**
 * Create a local HTTPS certificate so a phone on the same Wi-Fi can use the
 * camera and microphone.
 *
 * Browsers refuse getUserMedia on plain http:// origins that are not localhost —
 * there is no prompt to allow, and the site looks broken. This script asks
 * OpenSSL (bundled with Git for Windows, or installed separately) for a
 * self-signed certificate whose subjectAltName covers every local address, so
 * `npm run start:https` produces an origin the phone will accept after one
 * certificate warning.
 *
 * Output: certs/dev-key.pem and certs/dev-cert.pem. Both are gitignored; a
 * private key must never be committed.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CERT_DIR = resolve(ROOT, 'certs');
const KEY_PATH = resolve(CERT_DIR, 'dev-key.pem');
const CERT_PATH = resolve(CERT_DIR, 'dev-cert.pem');

function lanAddresses() {
  const found = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}

/** OpenSSL is not always on PATH; Git for Windows ships one. */
function findOpenSsl() {
  const candidates = [
    process.env.OPENSSL_BIN,
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    '/usr/bin/openssl',
    '/usr/local/bin/openssl',
    '/opt/homebrew/bin/openssl',
  ].filter(Boolean);

  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return null;
}

const openssl = findOpenSsl();
if (!openssl) {
  console.error('OpenSSL was not found, so no certificate could be created.');
  console.error('Install OpenSSL (Git for Windows already includes it) or set OPENSSL_BIN.');
  console.error('Alternative: serve the site over https some other way, e.g. a tunnel or GitHub Pages.');
  process.exit(1);
}

const addresses = lanAddresses();
const sans = [
  'DNS:localhost',
  'IP:127.0.0.1',
  'IP:::1',
  ...addresses.map((address) => `IP:${address}`),
];

mkdirSync(CERT_DIR, { recursive: true });

const result = spawnSync(
  openssl,
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    KEY_PATH,
    '-out',
    CERT_PATH,
    '-days',
    '365',
    '-subj',
    '/CN=OpenMeet local dev',
    '-addext',
    `subjectAltName=${sans.join(',')}`,
    '-addext',
    'basicConstraints=critical,CA:FALSE',
    '-addext',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    '-addext',
    'extendedKeyUsage=serverAuth',
  ],
  { encoding: 'utf8' },
);

if (result.status !== 0) {
  console.error('OpenSSL could not create the certificate:');
  console.error(result.stderr || result.stdout || '(no output)');
  process.exit(1);
}

// A friendly PEM copy of the public certificate, for importing as trusted.
writeFileSync(
  resolve(CERT_DIR, 'README.txt'),
  [
    'Local HTTPS for OpenMeet',
    '',
    'Created by npm run cert. Both files are gitignored.',
    '',
    '1. npm run start:https',
    '2. On the phone, open the https:// address printed by the server.',
    '3. Accept the certificate warning once (Advanced → Proceed).',
    '4. Allow camera and microphone when the browser asks.',
    '',
    'Addresses covered:',
    ...sans.map((san) => `  ${san.replace(/^(DNS|IP):/, '')}`),
    '',
    'A self-signed certificate is fine for testing on your own network.',
    'Do not use it for anything public — browsers will warn every visitor.',
    '',
  ].join('\n'),
  'utf8',
);

console.log('Certificate created:');
console.log(`  ${KEY_PATH}`);
console.log(`  ${CERT_PATH}`);
console.log('Addresses:', sans.join(', '));
if (addresses.length === 0) {
  console.log('No LAN address was found — connect to Wi-Fi and run this again for phone testing.');
}
console.log('Next: npm run start:https');
if (!existsSync(CERT_PATH)) process.exit(1);