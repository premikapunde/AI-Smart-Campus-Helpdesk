import assert from 'node:assert/strict';
import { once } from 'node:events';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from './app.js';
import { createDatabase } from './database.js';

let database;
let server;
let baseUrl;
let originalFetch;
let originalApiKey;
let originalModel;

beforeEach(async () => {
  database = createDatabase(':memory:');
  server = createApp({ database }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  originalFetch = globalThis.fetch;
  originalApiKey = process.env.OPENAI_API_KEY;
  originalModel = process.env.OPENAI_MODEL;
});

afterEach(async () => {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalApiKey;
  if (originalModel === undefined) delete process.env.OPENAI_MODEL;
  else process.env.OPENAI_MODEL = originalModel;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  database.close();
});

async function sendChat(body) {
  return originalFetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('all seven requested campus topics have Hindi and English demo answers', async () => {
  const examples = [
    ['What time does the library close?', 'लाइब्रेरी का समय क्या है?', /Library hours/, /लाइब्रेरी का समय/],
    ['How can I apply for admission?', 'प्रवेश के लिए आवेदन कैसे करें?', /Admission eligibility/, /प्रवेश की पात्रता/],
    ['When are fees due?', 'मेरी फीस की आखिरी तारीख क्या है?', /fee payments/, /फीस/],
    ['Who do I contact about my hostel room?', 'हॉस्टल के कमरे के लिए किससे संपर्क करूँ?', /hostel room/, /हॉस्टल/],
    ['Where is the exam timetable?', 'परीक्षा का टाइम टेबल कहाँ मिलेगा?', /Exam dates/, /परीक्षा की तारीखें/],
    ['How do I apply for a scholarship?', 'छात्रवृत्ति के लिए आवेदन कैसे करूँ?', /Scholarship eligibility/, /छात्रवृत्ति की पात्रता/],
    ['Give me college information.', 'कॉलेज के बारे में जानकारी दें।', /specific college/, /किसी खास कॉलेज/],
  ];

  for (const [englishQuestion, hindiQuestion, englishPattern, hindiPattern] of examples) {
    const english = await sendChat({ message: englishQuestion });
    const englishResult = await english.json();
    assert.equal(english.status, 200, englishQuestion);
    assert.equal(englishResult.demo, true, englishQuestion);
    assert.match(englishResult.answer, englishPattern, englishQuestion);

    const hindi = await sendChat({ message: hindiQuestion });
    const hindiResult = await hindi.json();
    assert.equal(hindi.status, 200, hindiQuestion);
    assert.equal(hindiResult.demo, true, hindiQuestion);
    assert.match(hindiResult.answer, hindiPattern, hindiQuestion);
  }
});

test('answers common topics and safely handles questions without a sample', async () => {
  const wifi = await sendChat({ message: 'How do I connect to campus Wi-Fi?' });
  assert.match((await wifi.json()).answer, /contact the campus IT helpdesk/);

  const hostel = await sendChat({ message: 'हॉस्टल की मरम्मत के लिए किससे पूछूँ?' });
  assert.match((await hostel.json()).answer, /डेमो उत्तर: हॉस्टल/);

  const studentId = await sendChat({ message: 'I lost my student ID card' });
  assert.match((await studentId.json()).answer, /replacement student ID card/);

  const complaint = await sendChat({ message: 'How do I submit a complaint?' });
  assert.match((await complaint.json()).answer, /Your concern, tracked/);

  const unknown = await sendChat({ message: 'Tell me about the campus observatory' });
  assert.match((await unknown.json()).answer, /does not have a sample/);
});

test('chat language selection controls the sample-answer language', async () => {
  const hindiSelected = await sendChat({ message: 'When does the library open?', language: 'hi' });
  assert.match((await hindiSelected.json()).answer, /डेमो उत्तर: लाइब्रेरी/);

  const englishSelected = await sendChat({ message: 'लाइब्रेरी कब खुलती है?', language: 'en' });
  assert.match((await englishSelected.json()).answer, /Demo answer: Library hours/);

  const unsupported = await sendChat({ message: 'Hello', language: 'fr' });
  assert.equal(unsupported.status, 400);
});

test('never calls an external AI provider, even if an API key is present', async () => {
  process.env.OPENAI_API_KEY = 'test-key-that-is-never-sent';
  process.env.OPENAI_MODEL = 'test-model';
  const originalGlobalFetch = globalThis.fetch;
  let externalCalls = 0;
  globalThis.fetch = (...args) => {
    if (String(args[0]).startsWith('https://api.openai.com/')) externalCalls += 1;
    return originalGlobalFetch(...args);
  };

  const response = await sendChat({ message: 'How do exams work?' });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.demo, true);
  assert.equal(externalCalls, 0);
});

test('rejects empty or oversized chat messages and invalid history', async () => {
  assert.equal((await sendChat({ message: '   ' })).status, 400);
  assert.equal((await sendChat({ message: 'a'.repeat(2001) })).status, 400);
  assert.equal((await sendChat({ message: 'Hi', history: Array(13).fill({ role: 'user', content: 'Hi' }) })).status, 400);
});
