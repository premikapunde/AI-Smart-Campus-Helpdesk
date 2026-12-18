import { createHash, randomBytes } from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { createDatabase } from './database.js';
import { hashPassword, passwordMatches } from './passwords.js';

const SESSION_COOKIE = 'campus.sid';
const ADMIN_SESSION_COOKIE = 'campus.admin.sid';
const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COMPLAINT_CATEGORIES = ['Facilities', 'IT', 'Library', 'Hostel', 'Academics', 'Other'];
const COMPLAINT_STATUSES = ['submitted', 'in_progress', 'resolved', 'closed'];
const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const ADMIN_LOGIN_FAILURE_LIMIT = 5;
const ADMIN_LOGIN_IP_LIMIT = 30;
const ADMIN_SESSION_CLEANUP_INTERVAL_MS = 60 * 1000;

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_LIFETIME_MS,
  };
}

function adminCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Strict',
    path: '/api/admin',
    maxAge: SESSION_LIFETIME_MS,
  };
}

function sessionTokenFrom(request) {
  const cookieHeader = request.headers.cookie || '';
  const pair = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  if (!pair) return null;

  const token = pair.slice(SESSION_COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function adminTokenFrom(request) {
  const pair = (request.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  if (!pair) return null;
  const token = pair.slice(ADMIN_SESSION_COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function authenticatedAdmin(request, database) {
  const token = adminTokenFrom(request);
  if (!token) return null;
  const hash = createHash('sha256').update(token).digest('hex');
  return database.prepare(`
    SELECT admins.id, admins.name, admins.email
    FROM admin_sessions JOIN admins ON admins.id = admin_sessions.admin_id
    WHERE admin_sessions.id = ? AND admin_sessions.expires_at > ?
  `).get(hash, Date.now()) || null;
}

function retryAfterSeconds(until, now) {
  return Math.max(1, Math.ceil((until - now) / 1000));
}

function checkAdminLoginIpLimit(database, ipAddress, now) {
  const row = database.prepare('SELECT * FROM admin_login_ip_limits WHERE ip_address = ?').get(ipAddress);
  if (row?.locked_until > now) return retryAfterSeconds(row.locked_until, now);

  const expired = !row
    || now - row.window_started_at >= ADMIN_LOGIN_WINDOW_MS
    || (row.locked_until > 0 && row.locked_until <= now);
  const windowStartedAt = expired ? now : row.window_started_at;
  const attempts = expired ? 0 : row.attempt_count;
  if (attempts >= ADMIN_LOGIN_IP_LIMIT) {
    const lockedUntil = now + ADMIN_LOGIN_LOCKOUT_MS;
    database.prepare(`UPDATE admin_login_ip_limits SET locked_until = ? WHERE ip_address = ?`)
      .run(lockedUntil, ipAddress);
    return retryAfterSeconds(lockedUntil, now);
  }
  database.prepare(`INSERT INTO admin_login_ip_limits (ip_address, window_started_at, attempt_count, locked_until)
    VALUES (?, ?, ?, 0)
    ON CONFLICT(ip_address) DO UPDATE SET window_started_at = excluded.window_started_at,
      attempt_count = excluded.attempt_count, locked_until = 0`)
    .run(ipAddress, windowStartedAt, attempts + 1);
  return 0;
}

function adminEmailLockout(database, emailKey, now) {
  const row = database.prepare('SELECT failure_count, window_started_at, locked_until FROM admin_login_lockouts WHERE email_key = ?')
    .get(emailKey);
  if (row?.locked_until > now) return retryAfterSeconds(row.locked_until, now);
  if (row && (now - row.window_started_at >= ADMIN_LOGIN_WINDOW_MS || (row.locked_until > 0 && row.locked_until <= now))) {
    database.prepare('DELETE FROM admin_login_lockouts WHERE email_key = ?').run(emailKey);
  }
  return 0;
}

function recordAdminLoginFailure(database, emailKey, now) {
  const row = database.prepare('SELECT failure_count, window_started_at FROM admin_login_lockouts WHERE email_key = ?')
    .get(emailKey);
  const expired = !row || now - row.window_started_at >= ADMIN_LOGIN_WINDOW_MS;
  const windowStartedAt = expired ? now : row.window_started_at;
  const failures = (expired ? 0 : row.failure_count) + 1;
  const lockedUntil = failures >= ADMIN_LOGIN_FAILURE_LIMIT ? now + ADMIN_LOGIN_LOCKOUT_MS : 0;
  database.prepare(`INSERT INTO admin_login_lockouts (email_key, window_started_at, failure_count, locked_until)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(email_key) DO UPDATE SET window_started_at = excluded.window_started_at,
      failure_count = excluded.failure_count, locked_until = excluded.locked_until`)
    .run(emailKey, windowStartedAt, failures, lockedUntil);
  return lockedUntil;
}

function safeUser(user) {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.created_at };
}

function authenticatedStudent(request, database) {
  const token = sessionTokenFrom(request);
  if (!token) return null;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  return database.prepare(`
    SELECT users.id, users.name, users.email
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ? AND sessions.expires_at > ?
  `).get(tokenHash, Date.now()) || null;
}

function safeComplaint(complaint) {
  return {
    ticketId: complaint.ticket_id,
    title: complaint.title,
    description: complaint.description,
    category: complaint.category,
    status: complaint.status,
    createdAt: complaint.created_at,
    updatedAt: complaint.updated_at,
  };
}

function campusDemoAnswer(message, requestedLanguage) {
  const text = message.toLocaleLowerCase();
  const hindi = requestedLanguage === 'hi'
    || (requestedLanguage === undefined && /[\u0900-\u097f]/u.test(message));
  const topics = [
    {
      matches: /library|लाइब्रेरी|पुस्तकालय/u,
      en: 'Demo answer: Library hours can vary by campus and exam schedule. Please check your college website or ask the library desk for today’s hours.',
      hi: 'डेमो उत्तर: लाइब्रेरी का समय कॉलेज और परीक्षा के दिनों के अनुसार बदल सकता है। आज का समय कॉलेज की वेबसाइट पर देखें या लाइब्रेरी डेस्क से पूछें।',
    },
    {
      matches: /admission|enroll|enrol|प्रवेश|दाखिला|एडमिशन/u,
      en: 'Demo answer: Admission eligibility, documents, and deadlines depend on the course and college. Check the official admissions page or contact the admissions office for current details.',
      hi: 'डेमो उत्तर: प्रवेश की पात्रता, दस्तावेज़ और तारीखें कोर्स तथा कॉलेज के अनुसार अलग होती हैं। ताज़ा जानकारी के लिए official admissions page देखें या admissions office से संपर्क करें।',
    },
    {
      matches: /fee|fees|payment|फीस|शुल्क/u,
      en: 'Demo answer: For fee payments, due dates, or receipts, contact your college accounts office and check the official student portal for current details.',
      hi: 'डेमो उत्तर: फीस, आखिरी तारीख या रसीद के लिए कॉलेज के accounts office से संपर्क करें और ताज़ा जानकारी official student portal पर देखें।',
    },
    {
      matches: /hostel|हॉस्टल|छात्रावास/u,
      en: 'Demo answer: For hostel room, maintenance, or visitor questions, contact your hostel office or warden. Their local rules are not included in this demo.',
      hi: 'डेमो उत्तर: हॉस्टल के कमरे, मरम्मत या मिलने आने वालों से जुड़े सवालों के लिए हॉस्टल कार्यालय या वार्डन से संपर्क करें। इस डेमो में आपके कॉलेज के नियम शामिल नहीं हैं।',
    },
    {
      matches: /wi[\s-]?fi|internet|वाई.?फाई|इंटरनेट/u,
      en: 'Demo answer: For campus Wi-Fi access, check your student portal for setup steps or contact the campus IT helpdesk. This demo does not know your network password.',
      hi: 'डेमो उत्तर: कैंपस Wi-Fi की जानकारी के लिए student portal के निर्देश देखें या IT helpdesk से संपर्क करें। इस डेमो को आपके नेटवर्क का पासवर्ड पता नहीं है।',
    },
    {
      matches: /exam|timetable|time.?table|schedule|परीक्षा|टाइम.?टेबल|समय.?सारणी/u,
      en: 'Demo answer: Exam dates and class timetables are campus-specific. Please check the official student portal or contact your department office.',
      hi: 'डेमो उत्तर: परीक्षा की तारीखें और कक्षा का टाइम-टेबल कॉलेज के अनुसार अलग होते हैं। कृपया official student portal देखें या अपने विभाग के कार्यालय से पूछें।',
    },
    {
      matches: /scholarship|financial aid|छात्रवृत्ति|वित्तीय सहायता/u,
      en: 'Demo answer: Scholarship eligibility and deadlines vary by scheme. Check the official scholarship portal and ask your college scholarship or student welfare office for guidance.',
      hi: 'डेमो उत्तर: छात्रवृत्ति की पात्रता और तारीखें योजना के अनुसार बदलती हैं। official scholarship portal देखें और कॉलेज के scholarship या student welfare office से मार्गदर्शन लें।',
    },
    {
      matches: /college information|about (the )?college|college details|university information|कॉलेज के बारे|कॉलेज की जानकारी|महाविद्यालय|विश्वविद्यालय/u,
      en: 'Demo answer: This demo does not contain verified details about a specific college. Please check the college’s official website or prospectus for courses, contacts, and campus information.',
      hi: 'डेमो उत्तर: इस demo में किसी खास कॉलेज की सत्यापित जानकारी नहीं है। कोर्स, संपर्क और कैंपस जानकारी के लिए कॉलेज की official website या prospectus देखें।',
    },
    {
      matches: /id card|student id|identity card|आई.?डी|पहचान पत्र/u,
      en: 'Demo answer: Ask the student services or administration office about a new or replacement student ID card. The required documents vary by campus.',
      hi: 'डेमो उत्तर: नया या खोया हुआ student ID card बनवाने के लिए student services या administration office से पूछें। ज़रूरी दस्तावेज़ कॉलेज के अनुसार बदल सकते हैं।',
    },
    {
      matches: /complaint|report|issue|problem|शिकायत|समस्या|दिक्कत/u,
      en: 'Demo answer: Sign in and open “Your concern, tracked” to submit a complaint and check its ticket status. For an urgent issue, contact your campus helpdesk directly.',
      hi: 'डेमो उत्तर: शिकायत दर्ज करने और ticket status देखने के लिए sign in करके “Your concern, tracked” खोलें। ज़रूरी समस्या के लिए सीधे कैंपस helpdesk से संपर्क करें।',
    },
  ];
  const topic = topics.find(({ matches }) => matches.test(text));
  if (topic) return hindi ? topic.hi : topic.en;
  return hindi
    ? 'यह मुफ़्त डेमो कुछ आम कैंपस विषयों के तय उदाहरण देता है। इस सवाल का उदाहरण उपलब्ध नहीं है। कृपया अपने कॉलेज के helpdesk से पूछें।'
    : 'This free demo has predefined examples for a few common campus topics. It does not have a sample for this question. Please ask your college helpdesk.';
}

let defaultDatabase;

export function createApp(options = {}) {
  const database = options.database ?? (defaultDatabase ??= createDatabase());
  const app = express();
  const startedAt = Date.now();
  database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(startedAt);
  database.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(startedAt);
  database.prepare('DELETE FROM admin_login_lockouts WHERE window_started_at <= ? AND locked_until <= ?')
    .run(startedAt - ADMIN_LOGIN_WINDOW_MS, startedAt);
  database.prepare('DELETE FROM admin_login_ip_limits WHERE window_started_at <= ? AND locked_until <= ?')
    .run(startedAt - ADMIN_LOGIN_WINDOW_MS, startedAt);
  const clientOrigins = [...new Set([
    process.env.CLIENT_URL || 'http://127.0.0.1:5173',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ])];

  app.disable('x-powered-by');
  app.use((request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('X-Frame-Options', 'DENY');
    response.set('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(cors({ origin: clientOrigins, credentials: true }));
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok', message: 'Campus Helpdesk API is running.' });
  });

  const adminRouter = express.Router();
  let nextAdminSessionCleanupAt = startedAt + ADMIN_SESSION_CLEANUP_INTERVAL_MS;
  adminRouter.use((request, response, next) => {
    const now = Date.now();
    if (now >= nextAdminSessionCleanupAt) {
      database.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(now);
      database.prepare('DELETE FROM admin_login_lockouts WHERE window_started_at <= ? AND locked_until <= ?')
        .run(now - ADMIN_LOGIN_WINDOW_MS, now);
      database.prepare('DELETE FROM admin_login_ip_limits WHERE window_started_at <= ? AND locked_until <= ?')
        .run(now - ADMIN_LOGIN_WINDOW_MS, now);
      nextAdminSessionCleanupAt = now + ADMIN_SESSION_CLEANUP_INTERVAL_MS;
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const origin = request.get('Origin');
      if (!origin || !clientOrigins.includes(origin)) {
        return response.status(403).json({ error: 'This admin request came from an untrusted origin.' });
      }
    }
    return next();
  });
  adminRouter.post('/auth/login', async (request, response) => {
    const now = Date.now();
    const retryIpAfter = checkAdminLoginIpLimit(database, request.ip || 'unknown', now);
    if (retryIpAfter) {
      response.set('Retry-After', String(retryIpAfter));
      return response.status(429).json({ error: 'Too many admin sign-in attempts. Try again later.' });
    }

    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!EMAIL_PATTERN.test(email) || email.length > 254 || password.length < 1 || password.length > 128) {
      return response.status(400).json({ error: 'Enter a valid email address and password.' });
    }
    const emailKey = createHash('sha256').update(email).digest('hex');
    const retryEmailAfter = adminEmailLockout(database, emailKey, now);
    if (retryEmailAfter) {
      response.set('Retry-After', String(retryEmailAfter));
      return response.status(429).json({ error: 'Too many admin sign-in attempts. Try again later.' });
    }
    const admin = database.prepare('SELECT id, name, email, password_hash FROM admins WHERE email = ?').get(email);
    if (!admin || !(await passwordMatches(password, admin.password_hash))) {
      recordAdminLoginFailure(database, emailKey, Date.now());
      return response.status(401).json({ error: 'Email or password is incorrect.' });
    }
    database.prepare('DELETE FROM admin_login_lockouts WHERE email_key = ?').run(emailKey);
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    database.prepare('INSERT INTO admin_sessions (id, admin_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, admin.id, Date.now() + SESSION_LIFETIME_MS);
    response.cookie(ADMIN_SESSION_COOKIE, token, adminCookieOptions());
    return response.json({ admin: { id: admin.id, name: admin.name, email: admin.email } });
  });
  adminRouter.get('/auth/me', (request, response) => {
    const admin = authenticatedAdmin(request, database);
    return response.json({ admin: admin || null });
  });
  adminRouter.post('/auth/logout', (request, response) => {
    const token = adminTokenFrom(request);
    if (token) database.prepare('DELETE FROM admin_sessions WHERE id = ?')
      .run(createHash('sha256').update(token).digest('hex'));
    response.clearCookie(ADMIN_SESSION_COOKIE, { ...adminCookieOptions(), maxAge: undefined });
    return response.json({ message: 'Admin is logged out.' });
  });
  adminRouter.use((request, response, next) => {
    const admin = authenticatedAdmin(request, database);
    if (!admin) return response.status(401).json({ error: 'Admin sign-in is required.' });
    request.admin = admin;
    return next();
  });
  adminRouter.get('/stats', (_request, response) => {
    const students = database.prepare('SELECT COUNT(*) AS count FROM users').get().count;
    const complaints = database.prepare('SELECT COUNT(*) AS count FROM complaints').get().count;
    const statusRows = database.prepare('SELECT status, COUNT(*) AS count FROM complaints GROUP BY status').all();
    const byStatus = Object.fromEntries(COMPLAINT_STATUSES.map((status) => [status, 0]));
    statusRows.forEach(({ status, count }) => { byStatus[status] = count; });
    const byCategory = database.prepare('SELECT category, COUNT(*) AS count FROM complaints GROUP BY category ORDER BY category').all();
    return response.json({ students, complaints, byStatus, byCategory });
  });
  adminRouter.get('/students', (request, response) => {
    const page = Math.max(1, Number.parseInt(request.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(request.query.limit, 10) || 20));
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    const like = `%${query}%`;
    const total = database.prepare('SELECT COUNT(*) AS count FROM users WHERE name LIKE ? OR email LIKE ?').get(like, like).count;
    const students = database.prepare(`
      SELECT id, name, email, created_at AS createdAt FROM users
      WHERE name LIKE ? OR email LIKE ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
    `).all(like, like, limit, (page - 1) * limit);
    return response.json({ students, page, limit, total });
  });
  adminRouter.get('/complaints', (request, response) => {
    const page = Math.max(1, Number.parseInt(request.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(request.query.limit, 10) || 20));
    const status = typeof request.query.status === 'string' ? request.query.status : '';
    const category = typeof request.query.category === 'string' ? request.query.category : '';
    const query = typeof request.query.q === 'string' ? request.query.q.trim().slice(0, 100) : '';
    if (status && !COMPLAINT_STATUSES.includes(status)) return response.status(400).json({ error: 'Choose a valid status.' });
    if (category && !COMPLAINT_CATEGORIES.includes(category)) return response.status(400).json({ error: 'Choose a valid category.' });
    const like = `%${query}%`;
    const where = `(? = '' OR complaints.status = ?) AND (? = '' OR complaints.category = ?)
      AND (? = '' OR complaints.ticket_id LIKE ? OR complaints.title LIKE ? OR users.name LIKE ? OR users.email LIKE ?)`;
    const parameters = [status, status, category, category, query, like, like, like, like];
    const total = database.prepare(`SELECT COUNT(*) AS count FROM complaints JOIN users ON users.id = complaints.user_id WHERE ${where}`)
      .get(...parameters).count;
    const complaints = database.prepare(`
      SELECT complaints.id, complaints.ticket_id AS ticketId, complaints.title, complaints.description,
        complaints.category, complaints.status, complaints.created_at AS createdAt,
        complaints.updated_at AS updatedAt, users.name AS studentName, users.email AS studentEmail
      FROM complaints JOIN users ON users.id = complaints.user_id WHERE ${where}
      ORDER BY complaints.created_at DESC, complaints.id DESC LIMIT ? OFFSET ?
    `).all(...parameters, limit, (page - 1) * limit);
    return response.json({ complaints, page, limit, total });
  });
  adminRouter.patch('/complaints/:ticketId/status', (request, response) => {
    const ticketId = request.params.ticketId.toUpperCase();
    const status = request.body?.status;
    if (!/^CC-[A-F0-9]{12}$/.test(ticketId)) return response.status(400).json({ error: 'Enter a valid ticket ID.' });
    if (!COMPLAINT_STATUSES.includes(status)) return response.status(400).json({ error: 'Choose a valid complaint status.' });
    const complaint = database.prepare('SELECT id, status FROM complaints WHERE ticket_id = ?').get(ticketId);
    if (!complaint) return response.status(404).json({ error: 'Complaint not found.' });
    if (complaint.status !== status) {
      database.exec('BEGIN');
      try {
        database.prepare('UPDATE complaints SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(status, complaint.id);
        database.prepare(`INSERT INTO complaint_status_history (complaint_id, admin_id, previous_status, new_status)
          VALUES (?, ?, ?, ?)`).run(complaint.id, request.admin.id, complaint.status, status);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
    const updated = database.prepare(`
      SELECT complaints.ticket_id AS ticketId, complaints.status, complaints.updated_at AS updatedAt,
        complaints.title, complaints.category, users.name AS studentName, users.email AS studentEmail
      FROM complaints JOIN users ON users.id = complaints.user_id WHERE complaints.id = ?
    `).get(complaint.id);
    return response.json({ complaint: updated });
  });
  app.use('/api/admin', adminRouter);

  app.post('/api/chat', async (request, response) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const language = body.language;
    const history = Array.isArray(body.history) ? body.history : [];

    if (!message || message.length > 2000) {
      return response.status(400).json({ error: 'Please enter a message up to 2,000 characters.' });
    }
    if (language !== undefined && !['en', 'hi'].includes(language)) {
      return response.status(400).json({ error: 'Chat language must be en or hi.' });
    }
    if (history.length > 12 || history.some((item) => (
      !item || !['user', 'assistant'].includes(item.role)
      || typeof item.content !== 'string' || !item.content.trim() || item.content.length > 2000
    ))) {
      return response.status(400).json({ error: 'Chat history is invalid. Please start a new chat.' });
    }
    return response.json({ answer: campusDemoAnswer(message, language), demo: true });
  });

  app.post('/api/complaints', (request, response) => {
    const student = authenticatedStudent(request, database);
    if (!student) return response.status(401).json({ error: 'Please log in to submit a complaint.' });

    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const category = typeof body.category === 'string' ? body.category : '';
    if (title.length < 5 || title.length > 120) {
      return response.status(400).json({ error: 'Complaint title must be between 5 and 120 characters.' });
    }
    if (description.length < 10 || description.length > 2000) {
      return response.status(400).json({ error: 'Description must be between 10 and 2,000 characters.' });
    }
    if (!COMPLAINT_CATEGORIES.includes(category)) {
      return response.status(400).json({ error: 'Choose a valid complaint category.' });
    }

    let ticketId;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = `CC-${randomBytes(6).toString('hex').toUpperCase()}`;
      const exists = database.prepare('SELECT 1 FROM complaints WHERE ticket_id = ?').get(candidate);
      if (!exists) {
        ticketId = candidate;
        break;
      }
    }
    if (!ticketId) return response.status(503).json({ error: 'Could not create a ticket right now. Please try again.' });

    database.prepare(`
      INSERT INTO complaints (ticket_id, user_id, title, description, category)
      VALUES (?, ?, ?, ?, ?)
    `).run(ticketId, student.id, title, description, category);
    const complaint = database.prepare('SELECT * FROM complaints WHERE ticket_id = ?').get(ticketId);
    return response.status(201).json({ complaint: safeComplaint(complaint) });
  });

  app.get('/api/complaints', (request, response) => {
    const student = authenticatedStudent(request, database);
    if (!student) return response.status(401).json({ error: 'Please log in to view your complaints.' });
    const complaints = database.prepare(`
      SELECT * FROM complaints WHERE user_id = ? ORDER BY created_at DESC, id DESC
    `).all(student.id).map(safeComplaint);
    return response.json({ complaints });
  });

  app.get('/api/complaints/:ticketId', (request, response) => {
    const student = authenticatedStudent(request, database);
    if (!student) return response.status(401).json({ error: 'Please log in to track a complaint.' });
    const ticketId = request.params.ticketId.toUpperCase();
    if (!/^CC-[A-F0-9]{12}$/.test(ticketId)) {
      return response.status(400).json({ error: 'Enter a valid ticket ID, such as CC-1234ABCDEF00.' });
    }
    const complaint = database.prepare('SELECT * FROM complaints WHERE ticket_id = ? AND user_id = ?')
      .get(ticketId, student.id);
    if (!complaint) return response.status(404).json({ error: 'No complaint was found for that ticket ID on your account.' });
    return response.json({ complaint: safeComplaint(complaint) });
  });

  app.post('/api/auth/register', async (request, response) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (name.length < 2 || name.length > 80) {
      return response.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
    }
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return response.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (password.length < 8 || password.length > 128) {
      return response.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    }

    const passwordHash = await hashPassword(password);
    let result;
    try {
      result = database.prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
        .run(name, email, passwordHash);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint failed: users.email')) {
        return response.status(409).json({ error: 'An account with this email already exists.' });
      }
      throw error;
    }

    const user = database.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?')
      .get(result.lastInsertRowid);
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Date.now() + SESSION_LIFETIME_MS;
    database.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, user.id, expiresAt);
    response.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    return response.status(201).json({ user: safeUser(user) });
  });

  app.post('/api/auth/login', async (request, response) => {
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!EMAIL_PATTERN.test(email) || email.length > 254 || password.length < 1 || password.length > 128) {
      return response.status(400).json({ error: 'Enter a valid email address and password.' });
    }

    const user = database.prepare('SELECT id, name, email, created_at, password_hash FROM users WHERE email = ?')
      .get(email);
    if (!user || !(await passwordMatches(password, user.password_hash))) {
      return response.status(401).json({ error: 'Email or password is incorrect.' });
    }

    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = Date.now() + SESSION_LIFETIME_MS;
    database.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, user.id, expiresAt);
    response.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    return response.json({ user: safeUser(user) });
  });

  app.get('/api/auth/me', (request, response) => {
    const token = sessionTokenFrom(request);
    if (!token) return response.json({ user: null });
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const user = database.prepare(`
      SELECT users.id, users.name, users.email, users.created_at
      FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.id = ? AND sessions.expires_at > ?
    `).get(tokenHash, Date.now());
    response.json({ user: user ? safeUser(user) : null });
  });

  app.get('/api/student/profile', (request, response) => {
    const token = sessionTokenFrom(request);
    const tokenHash = token && createHash('sha256').update(token).digest('hex');
    const user = tokenHash && database.prepare(`
      SELECT users.id, users.name, users.email, users.created_at
      FROM sessions JOIN users ON users.id = sessions.user_id
      WHERE sessions.id = ? AND sessions.expires_at > ?
    `).get(tokenHash, Date.now());
    if (!user) return response.status(401).json({ error: 'Please log in to view your profile.' });
    return response.json({ user: safeUser(user) });
  });

  app.patch('/api/student/profile', (request, response) => {
    const student = authenticatedStudent(request, database);
    if (!student) return response.status(401).json({ error: 'Please log in to edit your profile.' });

    const body = request.body && typeof request.body === 'object' ? request.body : {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (name.length < 2 || name.length > 80) {
      return response.status(400).json({ error: 'Name must be between 2 and 80 characters.' });
    }
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return response.status(400).json({ error: 'Enter a valid email address.' });
    }

    try {
      database.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?')
        .run(name, email, student.id);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint failed: users.email')) {
        return response.status(409).json({ error: 'An account with this email already exists.' });
      }
      throw error;
    }

    const updatedUser = database.prepare('SELECT id, name, email, created_at FROM users WHERE id = ?')
      .get(student.id);
    return response.json({ user: safeUser(updatedUser) });
  });

  app.post('/api/auth/logout', (request, response) => {
    const token = sessionTokenFrom(request);
    if (token) {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      database.prepare('DELETE FROM sessions WHERE id = ?').run(tokenHash);
    }
    response.clearCookie(SESSION_COOKIE, { ...sessionCookieOptions(), maxAge: undefined });
    return response.json({ message: 'You are logged out.' });
  });

  app.use((error, _request, response, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      return response.status(400).json({ error: 'Request body must contain valid JSON.' });
    }
    if (error.type === 'entity.too.large') {
      return response.status(413).json({ error: 'Request body is too large.' });
    }
    console.error(error);
    return response.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}
