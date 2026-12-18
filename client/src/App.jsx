import { useEffect, useState } from 'react';
import ProfilePage from './ProfilePage.jsx';
import './App.css';

const features = [
  { icon: '✦', title: 'AI that understands', text: 'Get helpful answers to common campus questions, any time of day.' },
  { icon: '◎', title: 'Your concern, tracked', text: 'Send a campus issue and follow its progress from one simple place.' },
  { icon: '◉', title: 'Hindi or English', text: 'Ask for help in the language that feels most comfortable to you.' },
];

const chatTranslations = {
  en: {
    language: 'Chat language',
    back: '← Back to CampusCare',
    kicker: 'CAMPUSCARE AI · FREE DEMO',
    title: 'How can I help?',
    intro: 'Ask in Hindi or English. Please avoid sharing private information.',
    demo: 'Demo mode is active · answers are predefined examples · no paid AI calls',
    empty: 'Your conversation will appear here. Ask a campus question to begin.',
    question: 'Your question',
    placeholder: 'Type your question… / अपना सवाल लिखें…',
    send: 'Send',
    you: 'You',
    waiting: 'Getting a demo answer…',
    note: 'These are sample answers, not official campus information. Confirm details with college staff.',
    error: 'The demo could not answer right now. Please try again.',
  },
  hi: {
    language: 'चैट की भाषा',
    back: '← CampusCare पर वापस जाएँ',
    kicker: 'CAMPUSCARE AI · मुफ़्त डेमो',
    title: 'मैं कैसे मदद करूँ?',
    intro: 'हिंदी या English में पूछें। निजी जानकारी साझा न करें।',
    demo: 'डेमो सक्रिय है · जवाब पहले से तय उदाहरण हैं · कोई paid AI call नहीं',
    empty: 'आपकी बातचीत यहाँ दिखेगी। शुरू करने के लिए कैंपस से जुड़ा सवाल पूछें।',
    question: 'आपका सवाल',
    placeholder: 'अपना सवाल लिखें… / Type your question…',
    send: 'भेजें',
    you: 'आप',
    waiting: 'डेमो जवाब तैयार हो रहा है…',
    note: 'ये उदाहरण हैं, कॉलेज की आधिकारिक जानकारी नहीं। सही जानकारी कॉलेज staff से लें।',
    error: 'अभी डेमो जवाब नहीं मिल पाया। कृपया फिर कोशिश करें।',
  },
};

const pagePaths = {
  home: '/',
  login: '/login',
  register: '/register',
  profile: '/profile',
  chat: '/chat',
  tracking: '/tracking',
};

function pageFromPath() {
  const pathname = window.location.pathname.replace(/\/$/, '') || '/';
  return Object.entries(pagePaths).find(([, path]) => path === pathname)?.[0] || 'home';
}

function App() {
  const [page, setPage] = useState(pageFromPath);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatLanguage, setChatLanguage] = useState('en');
  const [complaints, setComplaints] = useState([]);
  const [complaintsLoading, setComplaintsLoading] = useState(false);
  const [complaintBusy, setComplaintBusy] = useState(false);
  const [complaintError, setComplaintError] = useState('');
  const [createdComplaint, setCreatedComplaint] = useState(null);
  const [trackedComplaint, setTrackedComplaint] = useState(null);
  const [trackingBusyId, setTrackingBusyId] = useState('');

  useEffect(() => {
    function syncPageFromUrl() {
      setPage(pageFromPath());
    }
    window.addEventListener('popstate', syncPageFromUrl);
    return () => window.removeEventListener('popstate', syncPageFromUrl);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error('The account service could not be reached.');
        return response.json();
      })
      .then(({ user: currentUser }) => {
        if (!cancelled) setUser(currentUser);
      })
      .catch(() => {
        if (!cancelled) setNotice('Account service is unavailable. Please check that both servers are running.');
      })
      .finally(() => {
        if (!cancelled) setAuthReady(true);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (page !== 'profile') return undefined;
    let cancelled = false;
    fetch('/api/student/profile', { credentials: 'include' })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) {
          const error = new Error(result.error || 'Could not refresh your profile.');
          error.status = response.status;
          throw error;
        }
        return result.user;
      })
      .then((profile) => {
        if (!cancelled) {
          setUser(profile);
          setFormError('');
        }
      })
      .catch((error) => {
        if (!cancelled) {
          if (error.status === 401) {
            setUser(null);
            navigateToPage('login');
            setFormError(error.message || 'Please log in again.');
          } else {
            setFormError(error.message || 'Could not refresh your profile. Your saved account details are still shown.');
          }
        }
      });
    return () => { cancelled = true; };
  }, [page]);

  useEffect(() => {
    if (page !== 'tracking') return undefined;
    let cancelled = false;
    fetch('/api/complaints', { credentials: 'include' })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) {
          const error = new Error(result.error || 'Could not load your complaints.');
          error.status = response.status;
          throw error;
        }
        return result.complaints;
      })
      .then((items) => {
        if (!cancelled) setComplaints(items);
      })
      .catch((error) => {
        if (!cancelled && error.status === 401) {
          setUser(null);
          navigateToPage('login');
          setFormError(error.message);
        } else if (!cancelled) {
          setComplaintError(error.message || 'Could not connect to complaint tracking.');
        }
      })
      .finally(() => {
        if (!cancelled) setComplaintsLoading(false);
      });
    return () => { cancelled = true; };
  }, [page]);

  function navigateToPage(nextPage, { replace = false } = {}) {
    const path = pagePaths[nextPage] || pagePaths.home;
    if (window.location.pathname !== path) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', path);
    }
    setPage(nextPage);
  }

  function openPage(nextPage) {
    setFormError('');
    setNotice('');
    if (nextPage === 'tracking') {
      setComplaints([]);
      setTrackedComplaint(null);
      setCreatedComplaint(null);
      setComplaintError('');
      setComplaintsLoading(true);
    }
    navigateToPage(nextPage);
  }

  async function submitAccountForm(event) {
    event.preventDefault();
    setBusy(true);
    setFormError('');
    const form = new FormData(event.currentTarget);
    const isRegister = page === 'register';
    const details = {
      ...(isRegister ? { name: form.get('name') } : {}),
      email: form.get('email'),
      password: form.get('password'),
    };

    try {
      const response = await fetch(`/api/auth/${isRegister ? 'register' : 'login'}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not complete your request.');
      setUser(result.user);
      setNotice(isRegister ? 'Your student account is ready.' : 'You are signed in.');
      navigateToPage('profile');
    } catch (error) {
      setFormError(error.message || 'Could not connect to the account service.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error('Could not log out. Please try again.');
      setUser(null);
      setComplaints([]);
      setTrackedComplaint(null);
      setCreatedComplaint(null);
      setNotice('You have logged out.');
      navigateToPage('home');
    } catch (error) {
      setFormError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(details) {
    const response = await fetch('/api/student/profile', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(details),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save your profile.');
    setUser(result.user);
    return result.user;
  }

  async function submitComplaint(event) {
    event.preventDefault();
    if (complaintBusy) return;
    const form = new FormData(event.currentTarget);
    const details = {
      title: String(form.get('title') || '').trim(),
      category: String(form.get('category') || ''),
      description: String(form.get('description') || '').trim(),
    };
    const formElement = event.currentTarget;
    setComplaintBusy(true);
    setComplaintError('');
    try {
      const response = await fetch('/api/complaints', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit your complaint.');
      setCreatedComplaint(result.complaint);
      setTrackedComplaint(result.complaint);
      setComplaints((current) => [result.complaint, ...current.filter((item) => item.ticketId !== result.complaint.ticketId)]);
      formElement.reset();
    } catch (error) {
      setComplaintError(error.message || 'Could not connect to complaint tracking.');
    } finally {
      setComplaintBusy(false);
    }
  }

  async function trackComplaint(ticketId) {
    const normalizedId = ticketId.trim().toUpperCase();
    if (!normalizedId) return;
    setTrackingBusyId(normalizedId);
    setComplaintError('');
    try {
      const response = await fetch(`/api/complaints/${encodeURIComponent(normalizedId)}`, { credentials: 'include' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not find that complaint.');
      setTrackedComplaint(result.complaint);
    } catch (error) {
      setTrackedComplaint(null);
      setComplaintError(error.message || 'Could not connect to complaint tracking.');
    } finally {
      setTrackingBusyId('');
    }
  }

  async function submitTrackingLookup(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await trackComplaint(String(form.get('ticketId') || ''));
  }

  async function sendChatMessage(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const message = String(form.get('message') || '').trim();
    if (!message || chatBusy) return;

    const history = chatMessages.slice(-12);
    setChatMessages((current) => [...current, { role: 'user', content: message }]);
    setChatError('');
    setChatBusy(true);
    event.currentTarget.reset();
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, history, language: chatLanguage }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The AI assistant could not answer.');
      setChatMessages((current) => [...current, { role: 'assistant', content: result.answer }]);
    } catch (error) {
      setChatError(chatLanguage === 'hi' ? chatTranslations.hi.error : error.message || chatTranslations.en.error);
    } finally {
      setChatBusy(false);
    }
  }

  const isAccountPage = page === 'login' || page === 'register';
  const chatCopy = chatTranslations[chatLanguage];

  return (
    <>
      <header className="site-header">
        <button className="brand brand-button" type="button" onClick={() => openPage('home')} aria-label="CampusCare home">
          <span className="brand-mark">✳</span><span>CampusCare</span>
        </button>
        <nav className="nav-links" aria-label="Main navigation">
          <a href="#how-it-helps" onClick={() => openPage('home')}>How it helps</a>
          <a href="#features" onClick={() => openPage('home')}>Features</a>
          <a href="#footer" onClick={() => openPage('home')}>About</a>
        </nav>
        <div className="nav-actions">
          {user ? (
            <>
              <button className="button button-outline" type="button" onClick={() => openPage('profile')}>My profile</button>
              <button className="button button-primary" type="button" onClick={logout} disabled={busy}>Log out</button>
            </>
          ) : (
            <>
              <button className="button button-outline" type="button" onClick={() => openPage('login')} disabled={!authReady}>Log in</button>
              <button className="button button-primary" type="button" onClick={() => openPage('register')} disabled={!authReady}>Get started <span aria-hidden="true">→</span></button>
            </>
          )}
        </div>
      </header>

      {notice && <div className="notice-bar" role="status">{notice}</div>}

      {page === 'home' && (
        <main className="hero-wrap">
          <section className="hero" aria-labelledby="hero-title">
            <div className="hero-copy">
              <div className="eyebrow"><span className="eyebrow-dot" /> YOUR CAMPUS, BETTER CONNECTED</div>
              <h1 id="hero-title">Campus help,<br />made simple.</h1>
              <p>One friendly place to ask questions, raise concerns, and stay in the loop. Here to make campus life a little easier.</p>
              <div className="hero-actions" id="get-started">
                <button className="button button-primary" type="button" onClick={() => openPage(user ? 'profile' : 'register')}>Create your account <span aria-hidden="true">→</span></button>
                <a className="button button-quiet" href="#how-it-helps">Explore the helpdesk</a>
              </div>
            </div>
            <div className="hero-visual" aria-label="Example campus helpdesk updates">
              <div className="orbit" />
              <div className="campus-card">
                <div className="card-top"><span>Your campus updates</span><span className="live-pill">● All caught up</span></div>
                <div className="ticket"><span className="ticket-icon">☼</span><span><strong>Library hours</strong><small>Today · Campus info</small></span><span className="ticket-status">ANSWERED</span></div>
                <div className="ticket"><span className="ticket-icon">⌁</span><span><strong>Water cooler, Block B</strong><small>Updated · Facilities</small></span><span className="ticket-status">IN PROGRESS</span></div>
                <div className="ticket"><span className="ticket-icon">✦</span><span><strong>Need a hand?</strong><small>Ask in Hindi or English</small></span><span className="ticket-status">24 / 7</span></div>
              </div>
            </div>
          </section>

          <section className="stats" id="how-it-helps" aria-label="Helpdesk benefits">
            <div className="stat"><span className="stat-icon">⌕</span><span><strong>Answers when you need them</strong><span>Get pointed in the right direction, day or night.</span></span></div>
            <div className="stat"><span className="stat-icon">↗</span><span><strong>Know what’s happening</strong><span>See updates as your campus request moves along.</span></span></div>
            <div className="stat"><span className="stat-icon">♡</span><span><strong>Made for every student</strong><span>A simpler way to get support in your language.</span></span></div>
          </section>

          <section id="features">
            <div className="section-head"><div><h2>A little help goes a long way.</h2><p>Campus support that meets you where you are.</p></div><a className="section-link" href="#get-started">Explore the helpdesk ↗</a></div>
            <div className="feature-grid">{features.map((feature, index) => (
              <button
                className="feature feature-action"
                key={feature.title}
                type="button"
                onClick={() => {
                  setChatError('');
                  openPage(index === 1 ? 'tracking' : 'chat');
                }}
              >
                <span className="feature-icon" aria-hidden="true">{feature.icon}</span>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
                <span className="feature-cta">{index === 1 ? 'View tracking information →' : index === 2 ? 'Choose chat language →' : 'Open campus chat →'}</span>
              </button>
            ))}</div>
          </section>
        </main>
      )}

      {page === 'chat' && (
        <main className="chat-screen">
          <button className="back-link" type="button" onClick={() => openPage('home')}>{chatCopy.back}</button>
          <section className="chat-card" aria-labelledby="chat-title">
            <header className="chat-heading">
              <span className="auth-icon" aria-hidden="true">✦</span>
              <div className="chat-heading-copy"><p className="auth-kicker">{chatCopy.kicker}</p><h1 id="chat-title">{chatCopy.title}</h1><p>{chatCopy.intro}</p></div>
              <label className="chat-language-field">{chatCopy.language}
                <select value={chatLanguage} onChange={(event) => setChatLanguage(event.target.value)}>
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                </select>
              </label>
            </header>
            <p className="chat-demo-badge" role="status">{chatCopy.demo}</p>
            <div className="chat-transcript" role="log" aria-live="polite" aria-label={chatCopy.question}>
              {chatMessages.length === 0 && <p className="chat-empty">{chatCopy.empty}</p>}
              {chatMessages.map((item, index) => <div className={`chat-message ${item.role}`} key={`${item.role}-${index}`}><span>{item.role === 'user' ? chatCopy.you : 'CampusCare AI'}</span><p>{item.content}</p></div>)}
              {chatBusy && <p className="chat-wait" role="status">{chatCopy.waiting}</p>}
            </div>
            {chatError && <p className="form-error chat-error" role="alert">{chatError}</p>}
            <form className="chat-form" onSubmit={sendChatMessage}>
              <label className="sr-only" htmlFor="chat-message">{chatCopy.question}</label>
              <textarea id="chat-message" name="message" rows="2" maxLength="2000" required placeholder={chatCopy.placeholder} disabled={chatBusy} />
              <button className="button button-primary" type="submit" disabled={chatBusy}>{chatCopy.send}</button>
            </form>
            <p className="chat-note">{chatCopy.note}</p>
          </section>
        </main>
      )}

      {page === 'tracking' && (
        <main className="auth-screen complaint-screen">
          <button className="back-link" type="button" onClick={() => openPage('home')}>← Back to CampusCare</button>
          <section className="auth-card complaint-card" aria-labelledby="tracking-title">
            <span className="auth-icon" aria-hidden="true">◎</span>
            <p className="auth-kicker">STUDENT HELP DESK</p>
            <h1 id="tracking-title">Complaint tracking</h1>
            <p className="auth-intro">Submit a campus issue to receive a ticket ID, then use that ID to check its latest status.</p>

            {createdComplaint && (
              <div className="complaint-receipt" role="status">
                <strong>Your complaint was submitted</strong>
                <span>Save this ticket ID to track your complaint:</span>
                <code>{createdComplaint.ticketId}</code>
              </div>
            )}

            <form className="complaint-form" onSubmit={submitComplaint}>
              <h2>Submit a complaint</h2>
              <label className="form-field">Short title<input name="title" type="text" minLength="5" maxLength="120" required placeholder="For example: Projector not working" /></label>
              <label className="form-field">Category
                <select name="category" defaultValue="Facilities" required>
                  <option>Facilities</option><option>IT</option><option>Library</option><option>Hostel</option><option>Academics</option><option>Other</option>
                </select>
              </label>
              <label className="form-field">What happened?<textarea name="description" rows="4" minLength="10" maxLength="2000" required placeholder="Share the location and a short description. Do not include passwords or other private information." /></label>
              {complaintError && <p className="form-error" role="alert">{complaintError}</p>}
              <button className="button button-primary auth-submit" type="submit" disabled={complaintBusy}>{complaintBusy ? 'Submitting…' : 'Submit complaint'}</button>
            </form>

            <form className="track-lookup" onSubmit={submitTrackingLookup}>
              <h2>Track by ticket ID</h2>
              <label className="form-field">Ticket ID<input name="ticketId" type="text" pattern="CC-[A-Fa-f0-9]{12}" maxLength="15" required placeholder="CC-1234ABCDEF00" /></label>
              <button className="button button-outline" type="submit" disabled={Boolean(trackingBusyId)}>{trackingBusyId ? 'Checking…' : 'Check status'}</button>
            </form>

            {trackedComplaint && (
              <section className="tracked-complaint" aria-live="polite" aria-labelledby="tracked-title">
                <div className="tracking-result-head"><h2 id="tracked-title">Ticket status</h2><span className={`status-pill status-${trackedComplaint.status}`}>{trackedComplaint.status.replace('_', ' ')}</span></div>
                <strong>{trackedComplaint.title}</strong>
                <span>Ticket {trackedComplaint.ticketId} · {trackedComplaint.category}</span>
                <p>{trackedComplaint.description}</p>
                <small>Last updated {new Date(`${trackedComplaint.updatedAt.replace(' ', 'T')}Z`).toLocaleString()}</small>
              </section>
            )}

            <section className="complaint-list" aria-labelledby="my-complaints-title">
              <h2 id="my-complaints-title">My complaints</h2>
              {complaintsLoading && <p role="status">Loading your complaints…</p>}
              {!complaintsLoading && complaints.length === 0 && <p className="complaint-empty">No complaints yet. Submitted complaints will appear here with their ticket IDs.</p>}
              {complaints.map((complaint) => (
                <article className="complaint-list-item" key={complaint.ticketId}>
                  <div><strong>{complaint.title}</strong><span>{complaint.ticketId} · {complaint.category}</span></div>
                  <span className={`status-pill status-${complaint.status}`}>{complaint.status.replace('_', ' ')}</span>
                  <button className="complaint-track-button" type="button" disabled={Boolean(trackingBusyId)} onClick={() => trackComplaint(complaint.ticketId)}>
                    {trackingBusyId === complaint.ticketId ? 'Checking…' : 'Track status'}
                  </button>
                </article>
              ))}
            </section>
          </section>
        </main>
      )}

      {isAccountPage && (
        <main className="auth-screen">
          <button className="back-link" type="button" onClick={() => openPage('home')}>← Back to CampusCare</button>
          <section className="auth-card" aria-labelledby="account-title">
            <span className="auth-icon" aria-hidden="true">✳</span>
            <p className="auth-kicker">STUDENT HELP DESK</p>
            <h1 id="account-title">{page === 'register' ? 'Create your account' : 'Welcome back'}</h1>
            <p className="auth-intro">{page === 'register' ? 'Sign up to stay connected with campus support.' : 'Log in to view your student account.'}</p>
            <form key={page} className="auth-form" onSubmit={submitAccountForm}>
              {page === 'register' && <label className="form-field">Full name<input name="name" type="text" autoComplete="name" minLength="2" maxLength="80" required placeholder="Your name" /></label>}
              <label className="form-field">Email address<input name="email" type="email" autoComplete="email" maxLength="254" required placeholder="you@example.edu" /></label>
              <label className="form-field">Password<input name="password" type="password" autoComplete={page === 'register' ? 'new-password' : 'current-password'} minLength={page === 'register' ? 8 : undefined} maxLength="128" required placeholder={page === 'register' ? 'At least 8 characters' : 'Enter your password'} /></label>
              {formError && <p className="form-error" role="alert">{formError}</p>}
              <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : page === 'register' ? 'Create account' : 'Log in'}</button>
            </form>
            <p className="auth-switch">{page === 'register' ? 'Already have an account?' : 'New to CampusCare?'}{' '}
              <button type="button" onClick={() => openPage(page === 'register' ? 'login' : 'register')}>{page === 'register' ? 'Log in' : 'Create an account'}</button>
            </p>
          </section>
        </main>
      )}

      {page === 'profile' && (
        <ProfilePage
          key={user?.id ?? 'profile-loading'}
          user={user}
          onBack={() => openPage('home')}
          onLogout={logout}
          onSave={saveProfile}
        />
      )}

      {page === 'home' && <footer className="site-footer" id="footer"><span>© 2026 CampusCare · A better campus starts with being heard.</span><span>Built for students, with care. <a href="/admin/login">Admin sign in</a></span></footer>}
    </>
  );
}

export default App;
