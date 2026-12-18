import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { createDatabase } from './database.js';
import { hashPassword } from './passwords.js';

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('Run this command in an interactive terminal so the password can stay hidden.');
  }
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (key) => {
      if (key === '\u0003') return finish(new Error('Admin setup cancelled.'));
      if (key === '\r' || key === '\n') return finish();
      if (key === '\u007f' || key === '\b') value = value.slice(0, -1);
      else if (key >= ' ') value += key;
    };
    stdin.on('data', onData);
  });
}

const prompts = createInterface({ input: stdin, output: stdout });
let database;
try {
  const name = (await prompts.question('Admin name: ')).trim();
  const email = (await prompts.question('Admin email: ')).trim().toLowerCase();
  prompts.close();
  const password = await readHidden('Admin password (hidden): ');
  const confirmation = await readHidden('Confirm password (hidden): ');
  if (name.length < 2 || name.length > 80) throw new Error('Name must be 2 to 80 characters.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('Enter a valid email address.');
  if (password.length < 12 || password.length > 128) throw new Error('Use a password between 12 and 128 characters.');
  if (password !== confirmation) throw new Error('The passwords did not match.');
  database = createDatabase();
  const passwordHash = await hashPassword(password);
  database.prepare('INSERT INTO admins (name, email, password_hash) VALUES (?, ?, ?)').run(name, email, passwordHash);
  stdout.write('Admin account created. Sign in at /admin/login. The password was not saved in plain text.\n');
} catch (error) {
  prompts.close();
  stdout.write(`Admin setup failed: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  database?.close();
}
