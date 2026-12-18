import { useState } from 'react';

function ProfilePage({ user, onBack, onLogout, onSave }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function submitProfile(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await onSave({ name: name.trim(), email: email.trim() });
      setEditing(false);
      setSaved(true);
    } catch (saveError) {
      setError(saveError.message || 'Could not save your profile. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="auth-screen profile-screen">
      <section className="auth-card profile-card" aria-labelledby="profile-title">
        <span className="auth-icon" aria-hidden="true">◎</span>
        <p className="auth-kicker">STUDENT ACCOUNT</p>
        <h1 id="profile-title">My Profile</h1>
        <p className="auth-intro">Your CampusCare account details.</p>

        {user ? (
          editing ? (
            <form className="profile-edit-form" onSubmit={submitProfile}>
              <label className="form-field">Full name
                <input name="name" type="text" autoComplete="name" minLength="2" maxLength="80" required value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <label className="form-field">Email address
                <input name="email" type="email" autoComplete="email" maxLength="254" required value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <div className="profile-actions">
                <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
                <button className="button button-outline" type="button" onClick={() => { setEditing(false); setName(user.name); setEmail(user.email); setError(''); }} disabled={saving}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <dl className="profile-details">
                <div><dt>Full name</dt><dd>{user.name}</dd></div>
                <div><dt>Email address</dt><dd>{user.email}</dd></div>
                <div><dt>Member since</dt><dd>{user.createdAt ? new Date(user.createdAt.replace(' ', 'T') + 'Z').toLocaleDateString() : 'CampusCare student'}</dd></div>
              </dl>
              {saved && <p className="profile-saved" role="status">Profile updated successfully.</p>}
              <button className="button button-primary profile-edit-button" type="button" onClick={() => { setEditing(true); setSaved(false); }}>Edit Profile</button>
              {error && <p className="form-error" role="alert">{error}</p>}
            </>
          )
        ) : (
          <p className="auth-intro" role="status">Loading your profile…</p>
        )}

        <button className="button button-outline profile-logout" type="button" onClick={onLogout} disabled={!user}>Log out</button>
        <button className="back-link profile-back" type="button" onClick={onBack}>Back to Homepage</button>
      </section>
    </main>
  );
}

export default ProfilePage;
