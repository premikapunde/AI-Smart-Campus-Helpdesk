import { useCallback, useEffect, useState } from 'react'
import './admin.css'

async function api(path, options = {}) {
  const response = await fetch(`/api/admin${path}`, {
    credentials: 'include',
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  })
  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    throw new Error('The admin API did not return JSON. Confirm the Express server is running on port 4000 and restart the Vite server so its API proxy is active.')
  }
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not complete the request.')
  return data
}

const statusLabels = { submitted: 'Submitted', in_progress: 'In Progress', resolved: 'Resolved', closed: 'Closed' }
const readableDate = (value) => value ? new Date(value).toLocaleDateString() : '—'

function AdminLogin({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setError(''); setBusy(true)
    try { const session = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }); onLogin(session.admin) }
    catch (problem) { setError(problem.message) }
    finally { setBusy(false) }
  }
  return <main className="admin-login-wrap"><form className="admin-login" onSubmit={submit}>
    <a className="admin-brand" href="/">CampusCare <span>ADMIN</span></a>
    <h1>Admin sign in</h1><p>Use the admin account created by your campus setup.</p>
    <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
    {error && <p className="admin-error" role="alert">{error}</p>}
    <button className="admin-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in securely'}</button>
    <a className="admin-back" href="/">Back to CampusCare</a>
  </form></main>
}

export default function AdminApp() {
  const [admin, setAdmin] = useState(undefined)
  const [section, setSection] = useState('overview')
  const [stats, setStats] = useState(null)
  const [students, setStudents] = useState([])
  const [complaints, setComplaints] = useState([])
  const [page, setPage] = useState(1)
  const [studentTotal, setStudentTotal] = useState(0)
  const [complaintTotal, setComplaintTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!admin) return
    try {
      if (section === 'overview') setStats(await api('/stats'))
      if (section === 'students') {
        const data = await api(`/students?q=${encodeURIComponent(query)}&page=${page}`)
        setStudents(data.students); setStudentTotal(data.total)
      }
      if (section === 'complaints') {
        const params = new URLSearchParams({ q: query, page: String(page) })
        if (statusFilter) params.set('status', statusFilter)
        const data = await api(`/complaints?${params}`)
        setComplaints(data.complaints); setComplaintTotal(data.total)
      }
    } catch (problem) { setError(problem.message) }
    finally { setLoading(false) }
  }, [admin, section, query, statusFilter, page])

  useEffect(() => { api('/auth/me').then((data) => setAdmin(data.admin)).catch(() => setAdmin(null)) }, [])
  // Dashboard data is reloaded whenever the authenticated view or filters change.
  useEffect(() => { load() }, [load])

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }) } finally { setAdmin(null); window.history.replaceState({}, '', '/admin/login') }
  }
  async function updateStatus(ticketId, status) {
    setError(''); setMessage('')
    try {
      await api(`/complaints/${encodeURIComponent(ticketId)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) })
      setMessage(`${ticketId} status updated to ${statusLabels[status]}.`)
      await load()
    } catch (problem) { setError(problem.message) }
  }

  if (admin === undefined) return <main className="admin-loading">Checking admin session…</main>
  if (!admin) return <AdminLogin onLogin={setAdmin} />
  return <div className="admin-shell">
    <aside className="admin-sidebar"><a className="admin-brand" href="/admin">CampusCare <span>ADMIN</span></a>
      <p className="admin-side-label">WORKSPACE</p>
      {[['overview', '▦', 'Overview'], ['students', '♙', 'Students'], ['complaints', '▤', 'Complaints']].map(([key, icon, text]) =>
        <button key={key} className={`admin-nav ${section === key ? 'active' : ''}`} onClick={() => { setSection(key); setPage(1); setQuery(''); setMessage(''); setError('') }}><span>{icon}</span>{text}</button>)}
      <div className="admin-side-bottom"><strong>{admin.name}</strong><small>{admin.email}</small><button className="admin-logout" onClick={logout}>Sign out</button><a href="/">← Student homepage</a></div>
    </aside>
    <main className="admin-main"><header className="admin-topbar"><div><p className="admin-kicker">CAMPUSCARE / ADMIN</p><h1>{section === 'overview' ? 'Dashboard overview' : section === 'students' ? 'Students' : 'Complaints'}</h1></div><span className="admin-avatar">{admin.name.slice(0, 1).toUpperCase()}</span></header>
      {section !== 'overview' && <div className="admin-tools"><input aria-label="Search" placeholder={section === 'students' ? 'Search name or email' : 'Search ticket, title, student'} value={query} onChange={(e) => { setError(''); setPage(1); setQuery(e.target.value) }} />
        {section === 'complaints' && <select aria-label="Filter status" value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value) }}><option value="">All statuses</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}
        <button className="admin-refresh" onClick={load}>Refresh</button></div>}
      {error && <p className="admin-alert error" role="alert">{error}</p>}{message && <p className="admin-alert success" role="status">{message}</p>}
      {section === 'overview' && <>
        <div className="admin-stat-grid">{[['Registered students', stats?.students], ['All complaints', stats?.complaints], ['Submitted', stats?.byStatus?.submitted], ['In progress', stats?.byStatus?.in_progress], ['Resolved', stats?.byStatus?.resolved], ['Closed', stats?.byStatus?.closed]].map(([label, value]) => <article className="admin-stat" key={label}><span>{label}</span><strong>{value ?? '—'}</strong></article>)}</div>
        <section className="admin-panel"><div className="admin-panel-title"><div><h2>Complaints by category</h2><p>Counts across all student submissions</p></div></div>{stats?.byCategory?.length ? <div className="admin-category-list">{stats.byCategory.map((item) => <div key={item.category}><span>{item.category}</span><strong>{item.count}</strong></div>)}</div> : <p className="admin-empty">No complaint categories yet.</p>}</section>
      </>}
      {section === 'students' && <section className="admin-panel"><div className="admin-panel-title"><div><h2>Registered students</h2><p>{studentTotal} student accounts</p></div></div>{loading ? <p className="admin-empty">Loading students…</p> : <><div className="admin-table-wrap"><table><thead><tr><th>Student</th><th>Email</th><th>Joined</th></tr></thead><tbody>{students.map((student) => <tr key={student.id}><td>{student.name}</td><td>{student.email}</td><td>{readableDate(student.createdAt)}</td></tr>)}</tbody></table>{students.length === 0 && <p className="admin-empty">No students found.</p>}</div><div className="admin-pagination"><span>Page {page} of {Math.max(1, Math.ceil(studentTotal / 20))}</span><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={page * 20 >= studentTotal} onClick={() => setPage(page + 1)}>Next</button></div></>}</section>}
      {section === 'complaints' && <section className="admin-panel"><div className="admin-panel-title"><div><h2>All complaints</h2><p>{complaintTotal} complaints · review submissions and update status</p></div></div>{loading ? <p className="admin-empty">Loading complaints…</p> : <><div className="admin-table-wrap"><table><thead><tr><th>Ticket / title</th><th>Student</th><th>Category</th><th>Submitted</th><th>Status</th></tr></thead><tbody>{complaints.map((item) => <tr key={item.id}><td><strong>{item.ticketId}</strong><small className="admin-cell-detail">{item.title}</small></td><td>{item.studentName}<small className="admin-cell-detail">{item.studentEmail}</small></td><td>{item.category}</td><td>{readableDate(item.createdAt)}</td><td><select aria-label={`Status for ${item.ticketId}`} value={item.status} onChange={(e) => updateStatus(item.ticketId, e.target.value)}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></td></tr>)}</tbody></table>{complaints.length === 0 && <p className="admin-empty">No complaints found.</p>}</div><div className="admin-pagination"><span>Page {page} of {Math.max(1, Math.ceil(complaintTotal / 20))}</span><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={page * 20 >= complaintTotal} onClick={() => setPage(page + 1)}>Next</button></div></>}</section>}
    </main>
  </div>
}
