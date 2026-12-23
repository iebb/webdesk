// SSH private-key handling for the SSH plugin.
// Keys arrive once (upload, paste or server-side generation), are validated here, and are then only
// ever stored sealed (AES-256-GCM) with the connection. The browser and agents only see the key type
// and fingerprint; nothing here logs or echoes key material.
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

const { utils } = ssh2;
export const MAX_KEY_BYTES = 16 * 1024;
const err = (message) => Object.assign(new Error(message), { status: 400 });

export const fingerprint = (publicSSH) => 'SHA256:' + crypto.createHash('sha256').update(publicSSH).digest('base64').replace(/=+$/, '');

/** Validate a private key (and passphrase). Returns { type, bits, fingerprint }; throws a 400 with a safe message. */
export function inspectKey(pem, passphrase) {
  const text = String(pem || '').replace(/\r\n/g, '\n').trim();
  if (!text) throw err('The key is empty.');
  if (Buffer.byteLength(text) > MAX_KEY_BYTES) throw err('That file is too large to be an SSH private key.');
  if (/^(ssh-|ecdsa-|sk-)\S+ AAAA/.test(text)) throw err('That is a public key. Upload the private key (for example id_ed25519, not id_ed25519.pub).');
  if (!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text) && !/^PuTTY-User-Key-File/.test(text)) throw err('That does not look like an SSH private key.');
  const parsed = utils.parseKey(text, passphrase || undefined);
  if (parsed instanceof Error) {
    if (/no passphrase given/i.test(parsed.message)) throw err('This key is encrypted. Enter its passphrase.');
    if (/bad passphrase|integrity check failed|decrypt/i.test(parsed.message)) throw err('The passphrase does not unlock this key.');
    throw err('The key could not be read. Supported: OpenSSH, PEM (PKCS#1/PKCS#8) and PuTTY keys.');
  }
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!key?.isPrivateKey?.()) throw err('That is not a private key.');
  const type = key.type;
  if (type === 'ssh-dss') throw err('DSA keys are insecure and no longer supported by OpenSSH. Use an Ed25519 key.');
  let bits = null;
  if (type === 'ssh-rsa') {
    try { bits = crypto.createPublicKey(key.getPublicPEM()).asymmetricKeyDetails?.modulusLength || null; } catch {}
    if (bits && bits < 2048) throw err(`This RSA key is only ${bits} bits. Use at least 2048 bits, or better an Ed25519 key.`);
  }
  return { type, bits, fingerprint: fingerprint(key.getPublicSSH()), encrypted: !!passphrase };
}

/** Make a fresh Ed25519 key pair on the server. The private key never leaves the gateway. */
export function generateKey(comment = 'webdesk', make = utils.generateKeyPairSync) {
  const opts = { comment: String(comment).replace(/[^\w@.-]/g, '').slice(0, 60) || 'webdesk' };
  // ssh2 writes about 1 Ed25519 key in 256 a byte short, and nothing can read those: check, and make another.
  for (let tries = 1; ; tries++) {
    const kp = make('ed25519', opts);
    try {
      const info = inspectKey(kp.private), key = utils.parseKey(kp.private), probe = Buffer.from('webdesk');
      if (key.verify(probe, key.sign(probe)) !== true) throw new Error('The new key does not work.');
      return { privateKey: kp.private, publicKey: kp.public.trim(), info };
    } catch (e) { if (tries >= 20) throw e; }
  }
}
