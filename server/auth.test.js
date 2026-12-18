import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from './app.js';
import { createDatabase } from './database.js';

let database;
let server;
let baseUrl;

beforeEach(async () => {
  database = createDatabase(':memory:');
  server = createApp({ database }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  database.close();
});

async function post(path, body, cookie) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function createStudent() {
  const response = await post('/api/auth/register', {
    name: 'Asha Student',
    email: 'asha@example.edu',
    password: 'CampusPass123',
  });
  return { response, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

test('rejects short names and passwords with clear validation messages', async () => {
  const response = await post('/api/auth/register', {
    name: 'A', email: 'asha@example.edu', password: 'short',
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Name/);
  assert.equal(database.prepare('SELECT count(*) AS count FROM users').get().count, 0);

  const shortPassword = await post('/api/auth/register', {
    name: 'Asha Student', email: 'asha@example.edu', password: 'short',
  });
  assert.equal(shortPassword.status, 400);
  assert.match((await shortPassword.json()).error, /Password/);
});

test('registration stores a password hash and starts a protected session', async () => {
  const { response, cookie } = await createStudent();
  assert.equal(response.status, 201);
  assert.ok(cookie?.startsWith('campus.sid='));
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.match(response.headers.get('set-cookie'), /SameSite=Lax/);

  const result = await response.json();
  assert.deepEqual(result.user, {
    id: 1,
    name: 'Asha Student',
    email: 'asha@example.edu',
    createdAt: result.user.createdAt,
  });
  assert.equal('password' in result.user, false);
  const storedHash = database.prepare('SELECT password_hash FROM users WHERE email = ?')
    .get('asha@example.edu').password_hash;
  assert.match(storedHash, /^scrypt\$/);
  assert.notEqual(storedHash, 'CampusPass123');

  const profile = await fetch(`${baseUrl}/api/student/profile`, { headers: { Cookie: cookie } });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).user.email, 'asha@example.edu');
});

test('blocks duplicate emails even when the letter case changes', async () => {
  const first = await createStudent();
  assert.equal(first.response.status, 201);
  const duplicate = await post('/api/auth/register', {
    name: 'Asha Again', email: 'ASHA@EXAMPLE.EDU', password: 'AnotherPass123',
  });
  assert.equal(duplicate.status, 409);
  assert.match((await duplicate.json()).error, /already exists/);
});

test('login accepts the correct password and rejects the wrong one', async () => {
  await createStudent();
  const wrongPassword = await post('/api/auth/login', {
    email: 'asha@example.edu', password: 'WrongPass123',
  });
  assert.equal(wrongPassword.status, 401);

  const login = await post('/api/auth/login', {
    email: 'ASHA@EXAMPLE.EDU', password: 'CampusPass123',
  });
  assert.equal(login.status, 200);
  assert.ok(login.headers.get('set-cookie')?.includes('campus.sid='));
  assert.equal((await login.json()).user.name, 'Asha Student');
});

test('protects student profile and reports the current login state', async () => {
  const profile = await fetch(`${baseUrl}/api/student/profile`);
  assert.equal(profile.status, 401);
  assert.equal((await profile.json()).error, 'Please log in to view your profile.');

  const currentUser = await fetch(`${baseUrl}/api/auth/me`);
  assert.deepEqual(await currentUser.json(), { user: null });
});

test('student can edit profile details, while duplicate email addresses remain blocked', async () => {
  const first = await createStudent();
  const second = await post('/api/auth/register', {
    name: 'Second Student', email: 'second@example.edu', password: 'CampusPass123',
  });
  assert.equal(second.status, 201);

  const unauthorized = await fetch(`${baseUrl}/api/student/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Updated Asha', email: 'updated@example.edu' }),
  });
  assert.equal(unauthorized.status, 401);

  const update = await fetch(`${baseUrl}/api/student/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
    body: JSON.stringify({ name: 'Updated Asha', email: 'updated@example.edu' }),
  });
  assert.equal(update.status, 200);
  const { user } = await update.json();
  assert.equal(user.name, 'Updated Asha');
  assert.equal(user.email, 'updated@example.edu');
  assert.equal('password' in user, false);

  const duplicateEmail = await fetch(`${baseUrl}/api/student/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
    body: JSON.stringify({ name: 'Updated Asha', email: 'second@example.edu' }),
  });
  assert.equal(duplicateEmail.status, 409);

  const invalidName = await fetch(`${baseUrl}/api/student/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: first.cookie },
    body: JSON.stringify({ name: 'A', email: 'updated@example.edu' }),
  });
  assert.equal(invalidName.status, 400);
});

test('logout removes the session so it cannot be used again', async () => {
  const { response, cookie } = await createStudent();
  assert.equal(response.status, 201);
  const logout = await post('/api/auth/logout', {}, cookie);
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/i);

  const profile = await fetch(`${baseUrl}/api/student/profile`, { headers: { Cookie: cookie } });
  assert.equal(profile.status, 401);
  assert.equal(database.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
});

test('a signed-in student stays signed in after the API database is reopened', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'campus-auth-restart-test-'));
  const path = join(folder, 'test.sqlite');
  let persistentDatabase;
  let temporaryServer;
  try {
    persistentDatabase = createDatabase(path);
    temporaryServer = createApp({ database: persistentDatabase }).listen(0, '127.0.0.1');
    await once(temporaryServer, 'listening');
    const firstUrl = `http://127.0.0.1:${temporaryServer.address().port}`;
    const signup = await fetch(`${firstUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Restart Student', email: 'restart@example.edu', password: 'CampusPass123' }),
    });
    assert.equal(signup.status, 201);
    const cookie = signup.headers.get('set-cookie')?.split(';')[0];

    await new Promise((resolve, reject) => temporaryServer.close((error) => error ? reject(error) : resolve()));
    temporaryServer = null;
    persistentDatabase.close();
    persistentDatabase = null;
    persistentDatabase = createDatabase(path);

    temporaryServer = createApp({ database: persistentDatabase }).listen(0, '127.0.0.1');
    await once(temporaryServer, 'listening');
    const secondUrl = `http://127.0.0.1:${temporaryServer.address().port}`;
    const profile = await fetch(`${secondUrl}/api/student/profile`, { headers: { Cookie: cookie } });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).user.email, 'restart@example.edu');
  } finally {
    if (temporaryServer?.listening) {
      await new Promise((resolve, reject) => temporaryServer.close((error) => error ? reject(error) : resolve()));
    }
    persistentDatabase?.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
