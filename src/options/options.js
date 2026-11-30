let currentStatus = null;
let busy = false;

document.addEventListener('DOMContentLoaded', async () => {
  setupTheme();
  document.getElementById('extension-version').textContent = browser.runtime.getManifest().version;

  document.getElementById('login-btn').addEventListener('click', () => handleLogin(false));
  document.getElementById('register-btn').addEventListener('click', () => handleLogin(true));
  document.getElementById('logout-btn').addEventListener('click', handleLogout);
  document.getElementById('reset-btn').addEventListener('click', handleReset);
  document.getElementById('message-close').addEventListener('click', hideMessage);

  document.getElementById('help-link').addEventListener('click', (e) => {
    e.preventDefault();
    showMessage('Help documentation coming soon!', 'info');
  });

  document.getElementById('privacy-link').addEventListener('click', (e) => {
    e.preventDefault();
    showMessage('This extension stores data locally in your browser only.', 'info');
  });

  await refreshStatus();
});

async function refreshStatus() {
  try {
    currentStatus = await sendMessage({ action: 'getStatus' });
  } catch (error) {
    console.error('Options: Failed to refresh status:', error);
    return;
  }
  render();
}

function render() {
  const signedIn = currentStatus.isAuthenticated;

  document.getElementById('signed-out').hidden = signedIn;
  document.getElementById('signed-in').hidden = !signedIn;
  document.getElementById('reset-card').hidden = !signedIn;
  document.querySelectorAll('.btn, .inline-link').forEach(btn => { btn.disabled = busy; });

  if (!signedIn) return;

  const username = currentStatus.username || 'user';
  document.getElementById('username').textContent = username;
  document.getElementById('user-initial').textContent = username.charAt(0);

  const until = currentStatus.sessionExpiry ? new Date(currentStatus.sessionExpiry) : null;
  document.getElementById('session-info').textContent = until
    ? `Signed in · stays signed in until ${until.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
    : 'Signed in';
}

async function withBusy(fn) {
  if (busy) return;
  busy = true;
  render();
  try {
    await fn();
  } catch (error) {
    showMessage(error.message || 'Something went wrong', 'error');
  } finally {
    busy = false;
    await refreshStatus();
  }
}

function handleLogin(register) {
  // Allow time for the user to type their credentials in the login window
  withBusy(async () => {
    const result = await sendMessage({ action: 'login', register }, 10 * 60 * 1000);
    if (!result.success) throw new Error(`Sign in failed: ${result.error}`);
    showMessage('Signed in successfully', 'success');
  });
}

function handleLogout() {
  withBusy(async () => {
    await sendMessage({ action: 'logout' });
    showMessage('Signed out', 'success');
  });
}

function handleReset() {
  if (!confirm('This will sign you out, disconnect the proxy and clear all saved settings. Continue?')) {
    return;
  }

  withBusy(async () => {
    await sendMessage({ action: 'logout' });
    await browser.storage.local.clear();
    showMessage('Extension reset', 'success');
  });
}

setInterval(() => {
  if (document.visibilityState === 'visible' && !busy) {
    refreshStatus();
  }
}, 30000);
