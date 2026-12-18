import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from './app.js';
import { createDatabase } from './database.js';
import { hashPassword } from './passwords.js';

let database;
let server;
let baseUrl;
let adminCookie;
let studentCookie;

async function request(path, { method = 'GET', body, cookie, origin = 'http://127.0.0.1:5173' } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(async () => {
  database = createDatabase(':memory:');
  const adminHash = await hashPassword('TestAdminPassword123!');
  const adminResult = database.prepare('INSERT INTO admins (name, email, password_hash) VALUES (?, ?, ?)')
    .run('Campus Admin', 'admin@example.edu', adminHash);
  database.prepare('INSERT INTO admin_sessions (id, admin_id, expires_at) VALUES (?, ?, ?)')
    .run('expired-admin-session-hash', adminResult.lastInsertRowid, Date.now() - 1);
  const studentHash = await hashPassword('TestStudentPassword123!');
  const student = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run('Test Student', 'student@example.edu', studentHash);
  database.prepare(`INSERT INTO complaints (ticket_id, user_id, title, description, category)
    VALUES ('CC-012345ABCDEF', ?, 'Projector broken', 'The classroom projector is not working.', 'IT')`).run(student.lastInsertRowid);
  server = createApp({ database }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const adminLogin = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'TestAdminPassword123!' },
  });
  adminCookie = adminLogin.headers.get('set-cookie')?.split(';')[0];
  const studentLogin = await request('/api/auth/login', {
    method: 'POST', body: { email: 'student@example.edu', password: 'TestStudentPassword123!' },
  });
  studentCookie = studentLogin.headers.get('set-cookie')?.split(';')[0];
});

afterEach(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  database.close();
});

test('admin APIs require an admin session and reject a student session', async () => {
  assert.equal((await request('/api/admin/stats')).status, 401);
  assert.equal((await request('/api/admin/stats', { cookie: studentCookie })).status, 401);
  assert.ok(adminCookie?.startsWith('campus.admin.sid='));
  assert.equal((await request('/api/admin/stats', { cookie: adminCookie })).status, 200);
});

test('every protected admin data and mutation endpoint rejects anonymous and student sessions', async () => {
  const protectedRequests = [
    { path: '/api/admin/stats' },
    { path: '/api/admin/students' },
    { path: '/api/admin/complaints' },
    { path: '/api/admin/complaints/CC-012345ABCDEF/status', method: 'PATCH', body: { status: 'resolved' } },
  ];
  for (const options of protectedRequests) {
    assert.equal((await request(options.path, options)).status, 401, `anonymous ${options.method || 'GET'} ${options.path}`);
    assert.equal((await request(options.path, { ...options, cookie: studentCookie })).status, 401, `student ${options.method || 'GET'} ${options.path}`);
  }
  assert.equal(database.prepare("SELECT status FROM complaints WHERE ticket_id = 'CC-012345ABCDEF'").get().status, 'submitted');
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM complaint_status_history').get().count, 0);
});

test('admin write requests reject missing or untrusted origins without changing complaint data', async () => {
  const withoutOrigin = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'TestAdminPassword123!' }, origin: null,
  });
  assert.equal(withoutOrigin.status, 403);
  const untrustedLogin = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'TestAdminPassword123!' }, origin: 'https://attacker.example',
  });
  assert.equal(untrustedLogin.status, 403);
  const untrustedUpdate = await request('/api/admin/complaints/CC-012345ABCDEF/status', {
    method: 'PATCH', body: { status: 'resolved' }, cookie: adminCookie, origin: 'https://attacker.example',
  });
  assert.equal(untrustedUpdate.status, 403);
  assert.equal(database.prepare("SELECT status FROM complaints WHERE ticket_id = 'CC-012345ABCDEF'").get().status, 'submitted');
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM complaint_status_history').get().count, 0);
});

test('admin password failures trigger a persisted temporary account lockout', async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await request('/api/admin/auth/login', {
      method: 'POST', body: { email: 'admin@example.edu', password: 'incorrect-password' },
    });
    assert.equal(response.status, 401);
  }
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  server = createApp({ database }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const correctPasswordDuringLockout = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'TestAdminPassword123!' },
  });
  assert.equal(correctPasswordDuringLockout.status, 429);
  assert.ok(Number(correctPasswordDuringLockout.headers.get('retry-after')) > 0);
});

test('admin login requests are rate limited by client IP', async () => {
  for (let attempt = 1; attempt < 30; attempt += 1) {
    const response = await request('/api/admin/auth/login', {
      method: 'POST', body: { email: `unknown-${attempt}@example.edu`, password: 'not-correct' },
    });
    assert.equal(response.status, 401);
  }
  const limited = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'unknown-final@example.edu', password: 'not-correct' },
  });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

test('expired admin sessions are removed automatically at backend startup', async () => {
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM admin_sessions WHERE expires_at <= ?').get(Date.now()).count, 0);
});

test('expired admin sessions are cleaned during normal admin API traffic', async () => {
  const adminId = database.prepare('SELECT id FROM admins WHERE email = ?').get('admin@example.edu').id;
  const originalNow = Date.now;
  const now = originalNow();
  const sessionId = 'periodically-expired-admin-session';
  database.prepare('INSERT INTO admin_sessions (id, admin_id, expires_at) VALUES (?, ?, ?)')
    .run(sessionId, adminId, now + 30_000);
  Date.now = () => now + 60_000;
  try {
    const response = await request('/api/admin/stats', { cookie: adminCookie });
    assert.equal(response.status, 200);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM admin_sessions WHERE id = ?').get(sessionId).count, 0);
  } finally {
    Date.now = originalNow;
  }
});

test('admin login rejects an incorrect password and uses an HttpOnly separate cookie', async () => {
  const rejected = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'wrong-password' },
  });
  assert.equal(rejected.status, 401);
  const accepted = await request('/api/admin/auth/login', {
    method: 'POST', body: { email: 'admin@example.edu', password: 'TestAdminPassword123!' },
  });
  assert.match(accepted.headers.get('content-type'), /application\/json/);
  assert.equal(typeof (await accepted.json()).admin.email, 'string');
  assert.match(accepted.headers.get('set-cookie'), /campus\.admin\.sid=.*HttpOnly.*SameSite=Strict/);
});

test('dashboard returns counts and safe student and complaint details', async () => {
  const stats = await (await request('/api/admin/stats', { cookie: adminCookie })).json();
  assert.equal(stats.students, 1);
  assert.equal(stats.complaints, 1);
  assert.equal(stats.byStatus.submitted, 1);
  const studentResult = await (await request('/api/admin/students', { cookie: adminCookie })).json();
  assert.equal(studentResult.students[0].email, 'student@example.edu');
  assert.equal('password_hash' in studentResult.students[0], false);
  const complaintResult = await (await request('/api/admin/complaints', { cookie: adminCookie })).json();
  assert.equal(complaintResult.complaints[0].ticketId, 'CC-012345ABCDEF');
  assert.equal(complaintResult.complaints[0].studentName, 'Test Student');
});

test('admin status updates are validated, audited, and visible to the student', async () => {
  const invalid = await request('/api/admin/complaints/CC-012345ABCDEF/status', {
    method: 'PATCH', body: { status: 'not-a-status' }, cookie: adminCookie,
  });
  assert.equal(invalid.status, 400);
  const updated = await request('/api/admin/complaints/CC-012345ABCDEF/status', {
    method: 'PATCH', body: { status: 'in_progress' }, cookie: adminCookie,
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).complaint.status, 'in_progress');
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM complaint_status_history').get().count, 1);
  const tracked = await request('/api/complaints/CC-012345ABCDEF', { cookie: studentCookie });
  assert.equal((await tracked.json()).complaint.status, 'in_progress');
});

test('admin logout invalidates its session without affecting student data', async () => {
  const result = await request('/api/admin/auth/logout', { method: 'POST', cookie: adminCookie });
  assert.equal(result.status, 200);
  assert.equal((await request('/api/admin/stats', { cookie: adminCookie })).status, 401);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM complaints').get().count, 1);
});
