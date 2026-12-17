// node server/cli.js add-user <name>        prompts for a password, prints a TOTP enrollment QR
// node server/cli.js reset-totp <name>
// node server/cli.js list-users
// Set WEBREMOTE_PASSWORD to skip the prompt (automation only).
import readline from 'node:readline';
import QRCode from 'qrcode';
import { Users } from './core/store.js';
import { hashPassword, newTotpSecret, totpUri } from './auth/sessions.js';

const [cmd, name] = process.argv.slice(2);

async function ask(q) {
  if (process.env.WEBREMOTE_PASSWORD) return process.env.WEBREMOTE_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
  const a = await new Promise((r) => rl.question(q, r));
  rl.close(); process.stdout.write('\n'); return a;
}
async function enrollTotp(user) {
  const secret = newTotpSecret();
  console.log(await QRCode.toString(totpUri(user, secret), { type: 'terminal', small: true }));
  console.log(`Scan with an authenticator app, or enter this secret: ${secret}`);
  return secret;
}

if (cmd === 'add-user' && name) {
  if (Users.get(name)) { console.error('User exists'); process.exit(1); }
  const pw = await ask('Password (min 12 chars): ');
  if (pw.length < 12) { console.error('Too short'); process.exit(1); }
  Users.set(name, { password: hashPassword(pw), totp: await enrollTotp(name), role: 'admin', createdAt: Date.now() });
  console.log(`Added ${name}`);
} else if (cmd === 'reset-totp' && Users.get(name)) {
  Users.set(name, { ...Users.get(name), totp: await enrollTotp(name) });
} else if (cmd === 'list-users') {
  console.log(Users.list().join('\n'));
} else {
  console.log('usage: node server/cli.js add-user <name> | reset-totp <name> | list-users');
}
