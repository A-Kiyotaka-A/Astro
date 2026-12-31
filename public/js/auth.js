(function () {
  const errBox = document.getElementById('authError');
  const showErr = (msg) => { errBox.textContent = msg; errBox.style.display = 'block'; };

  const googleErrors = {
    google_state: 'Google sign-in expired. Please try again.',
    google_token: 'Google sign-in failed during verification. Please try again.',
    google_profile: 'Could not read your Google profile. Please try again.',
    google_email: 'Your Google account did not provide an email address.',
    google_failed: 'Google sign-in failed. Please try again.'
  };
  const q = new URLSearchParams(location.search);
  if (q.get('error') && googleErrors[q.get('error')]) showErr(googleErrors[q.get('error')]);

  async function post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || 'Request failed');
    return j;
  }

  const login = document.getElementById('loginForm');
  if (login) login.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await post('/api/auth/login', { email: document.getElementById('email').value, password: document.getElementById('password').value });
      location.href = '/';
    } catch (err) { showErr(err.message); }
  });

  const signup = document.getElementById('signupForm');
  if (signup) signup.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await post('/api/auth/register', {
        name: document.getElementById('name').value,
        email: document.getElementById('email').value,
        password: document.getElementById('password').value
      });
      location.href = '/';
    } catch (err) { showErr(err.message); }
  });
})();