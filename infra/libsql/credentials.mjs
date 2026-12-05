import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const projectDir = fileURLToPath(new URL('../../', import.meta.url));
const runtimeDir = path.join(projectDir, '.local/libsql');
mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
const privatePath = path.join(runtimeDir, 'private.pem');
let privateKey;
if (existsSync(privatePath)) {
  privateKey = createPrivateKey(readFileSync(privatePath));
} else {
  privateKey = generateKeyPairSync('ed25519').privateKey;
  writeFileSync(privatePath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
}
const publicKey = createPublicKey(privateKey);
writeFileSync(path.join(runtimeDir, 'public.pem'), publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o600 });
const expires = Math.floor(Date.now() / 1000) + 90 * 24 * 60 * 60;
const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
const payload = Buffer.from(JSON.stringify({ id: 'default', a: 'rw', exp: expires })).toString('base64url');
const signingInput = `${header}.${payload}`;
const signature = sign(null, Buffer.from(signingInput), privateKey).toString('base64url');
writeFileSync(path.join(runtimeDir, 'client.env'), `TURSO_DATABASE_URL=http://127.0.0.1:8082\nTURSO_AUTH_TOKEN=${signingInput}.${signature}\n`, { mode: 0o600 });
console.log(`Credentials saved to .local/libsql/client.env. Token expires ${new Date(expires * 1000).toISOString()}.`);
