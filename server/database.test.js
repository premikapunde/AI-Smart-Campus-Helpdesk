import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDatabase } from './database.js';

test('database creates users, sessions, and complaints tables', () => {
  const database = createDatabase(':memory:');
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
    assert.ok(tables.includes('users'));
    assert.ok(tables.includes('sessions'));
    assert.ok(tables.includes('complaints'));
  } finally {
    database.close();
  }
});

test('emails are unique even when letter case differs', () => {
  const database = createDatabase(':memory:');
  try {
    const addUser = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)');
    addUser.run('Test Student', 'STUDENT@example.com', 'test-hash');
    assert.throws(
      () => addUser.run('Second Student', 'student@example.com', 'test-hash'),
      /UNIQUE constraint failed: users\.email/,
    );
  } finally {
    database.close();
  }
});

test('removing a user also removes that user’s sessions', () => {
  const database = createDatabase(':memory:');
  try {
    const user = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run('Test Student', 'student@example.com', 'test-hash');
    database.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
      .run('test-session', user.lastInsertRowid, Date.now() + 10_000);
    database.prepare('DELETE FROM users WHERE id = ?').run(user.lastInsertRowid);
    assert.equal(database.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
  } finally {
    database.close();
  }
});

test('removing a user also removes that user’s complaints', () => {
  const database = createDatabase(':memory:');
  try {
    const user = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run('Test Student', 'complaints@example.edu', 'test-hash');
    database.prepare(`
      INSERT INTO complaints (ticket_id, user_id, title, description, category)
      VALUES (?, ?, ?, ?, ?)
    `).run('CC-1234ABCDEF00', user.lastInsertRowid, 'Broken projector', 'Projector fails during class.', 'IT');
    database.prepare('DELETE FROM users WHERE id = ?').run(user.lastInsertRowid);
    assert.equal(database.prepare('SELECT count(*) AS count FROM complaints').get().count, 0);
  } finally {
    database.close();
  }
});

test('users and sessions remain in SQLite after the connection is reopened', () => {
  const folder = mkdtempSync(join(tmpdir(), 'campus-helpdesk-test-'));
  const path = join(folder, 'test.sqlite');
  try {
    let database = createDatabase(path);
    const student = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
      .run('Test Student', 'student@example.edu', 'test-hash');
    database.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
      .run('saved-session', student.lastInsertRowid, Date.now() + 60_000);
    database.close();

    database = createDatabase(path);
    assert.equal(database.prepare('SELECT email FROM users WHERE id = ?').get(student.lastInsertRowid).email, 'student@example.edu');
    assert.equal(database.prepare('SELECT count(*) AS count FROM sessions WHERE id = ?').get('saved-session').count, 1);
    database.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
