import assert from 'node:assert/strict';
import { once } from 'node:events';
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

async function request(path, { method = 'GET', body, cookie } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

async function registerStudent(email) {
  const response = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Campus Student', email, password: 'CampusPass123' },
  });
  assert.equal(response.status, 201);
  return response.headers.get('set-cookie')?.split(';')[0];
}

const sampleComplaint = {
  title: 'Projector not working',
  category: 'IT',
  description: 'The projector in Room 204 does not turn on during class.',
};

test('student submits a complaint, receives a unique ticket ID, and tracks its status', async () => {
  const cookie = await registerStudent('complaint-owner@example.edu');
  const createdResponse = await request('/api/complaints', {
    method: 'POST', body: sampleComplaint, cookie,
  });
  assert.equal(createdResponse.status, 201);
  const { complaint } = await createdResponse.json();
  assert.match(complaint.ticketId, /^CC-[A-F0-9]{12}$/);
  assert.equal(complaint.title, sampleComplaint.title);
  assert.equal(complaint.description, sampleComplaint.description);
  assert.equal(complaint.category, 'IT');
  assert.equal(complaint.status, 'submitted');
  assert.equal('userId' in complaint, false);

  const secondResponse = await request('/api/complaints', {
    method: 'POST', body: { ...sampleComplaint, title: 'Broken classroom light' }, cookie,
  });
  const second = await secondResponse.json();
  assert.equal(secondResponse.status, 201);
  assert.notEqual(second.complaint.ticketId, complaint.ticketId);
  assert.equal(database.prepare('SELECT count(*) AS count FROM complaints').get().count, 2);

  const listResponse = await request('/api/complaints', { cookie });
  assert.equal(listResponse.status, 200);
  const list = await listResponse.json();
  assert.equal(list.complaints.length, 2);
  assert.ok(list.complaints.some((item) => item.ticketId === complaint.ticketId));

  const trackedResponse = await request(`/api/complaints/${complaint.ticketId}`, { cookie });
  assert.equal(trackedResponse.status, 200);
  const tracked = await trackedResponse.json();
  assert.equal(tracked.complaint.ticketId, complaint.ticketId);
  assert.equal(tracked.complaint.status, 'submitted');
});

test('complaint endpoints require sign in', async () => {
  assert.equal((await request('/api/complaints')).status, 401);
  assert.equal((await request('/api/complaints', { method: 'POST', body: sampleComplaint })).status, 401);
  assert.equal((await request('/api/complaints/CC-1234ABCDEF00')).status, 401);
});

test('students can only list and track their own complaint tickets', async () => {
  const firstCookie = await registerStudent('first-student@example.edu');
  const secondCookie = await registerStudent('second-student@example.edu');
  const createdResponse = await request('/api/complaints', {
    method: 'POST', body: sampleComplaint, cookie: firstCookie,
  });
  const { complaint } = await createdResponse.json();

  const secondList = await request('/api/complaints', { cookie: secondCookie });
  assert.deepEqual((await secondList.json()).complaints, []);
  const privateTicket = await request(`/api/complaints/${complaint.ticketId}`, { cookie: secondCookie });
  assert.equal(privateTicket.status, 404);
});

test('validates complaint fields and ticket ID format', async () => {
  const cookie = await registerStudent('validation-student@example.edu');
  const tooShort = await request('/api/complaints', {
    method: 'POST', body: { ...sampleComplaint, title: 'Bad' }, cookie,
  });
  assert.equal(tooShort.status, 400);
  const invalidCategory = await request('/api/complaints', {
    method: 'POST', body: { ...sampleComplaint, category: 'Not a category' }, cookie,
  });
  assert.equal(invalidCategory.status, 400);
  assert.equal((await request('/api/complaints/not-a-ticket', { cookie })).status, 400);
});
