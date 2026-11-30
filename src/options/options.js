let currentStatus = null;
let servers = [];
let serversLoaded = false;
let busy = false;

document.addEventListener('DOMContentLoaded', async () => {
  setupTheme();
  document.getElementById('extension-version').textContent = browser.runtime.getManifest().version;

  document.getElementById('login-btn').addEventListener('click', () => handleLogin(false));
  document.getElementById('register-btn').addEventListener('click', () => handleLogin(true));
  document.getElementById('logout-btn').addEventListener('click', handleLogout);
  document.getElementById('server-select').addEventListener('change', handleServerChange);
  document.getElementById('route-switch').addEventListener('click', handleRouteToggle);
  document.getElementById('test-connection-btn').addEventListener('click', handleTestConnection);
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

  if (currentStatus.isAuthenticated) {
    if (!serversLoaded) await loadServers();
    updateIp();
  } else {
    serversLoaded = false;
  }
}

function render() {
  const signedIn = currentStatus.isAuthenticated;
  const connected = signedIn && currentStatus.proxyConfigured;

  document.getElementById('signed-out').hidden = signedIn;
  document.getElementById('signed-in').hidden = !signedIn;
  document.getElementById('reset-card').hidden = !signedIn;
  document.getElementById('connection-locked').hidden = signedIn;
  document.getElementById('connection-body').hidden = !signedIn;

  const pill = document.getElementById('conn-pill');
  pill.textContent = connected ? 'Connected' : 'Off';
  pill.classList.toggle('on', connected);

  if (!signedIn) return;

  const username = currentStatus.username || 'user';
  document.getElementById('username').textContent = username;
  document.getElementById('user-initial').textContent = username.charAt(0);

  const routeSwitch = document.getElementById('route-switch');
  routeSwitch.setAttribute('aria-checked', String(connected));
  routeSwitch.disabled = busy || servers.length === 0;

  document.getElementById('server-select').disabled = busy || servers.length === 0;

  document.getElementById('session-value').textContent = currentStatus.tokenExpiry
    ? formatRelativeTime(new Date(currentStatus.tokenExpiry))
    : '–';
}

async function loadServers() {
  const select = document.getElementById('server-select');
  try {
    servers = await fetchServers();
    populateServerSelect(select, servers, currentStatus.proxyHost, currentStatus.proxyPort);
    serversLoaded = true;
  } catch (error) {
    servers = [];
    select.innerHTML = '<option value="">Failed to load servers</option>';
  }
  render();
}

function selectedServer() {
  const value = document.getElementById('server-select').value;
  return value === '' ? null : servers[parseInt(value)] || null;
}

async function updateIp() {
  const ipValue = document.getElementById('ip-value');
  ipValue.textContent = 'Checking…';
  try {
    ipValue.textContent = await fetchPublicIp();
  } catch (error) {
    ipValue.textContent = 'Could not check';
  }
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

async function saveSelectedServer() {
  const server = selectedServer();
  if (!server) throw new Error('Choose a server first');
  const result = await sendMessage({ action: 'selectServer', host: server.host, port: server.port });
  if (!result?.success) throw new Error(result?.error || 'Server selection failed');
  return server;
}

function handleServerChange() {
  // Remember the choice; when connected, traffic moves to the new server right away.
  withBusy(async () => {
    const server = await saveSelectedServer();
    if (currentStatus.proxyConfigured) {
      showMessage(`Switched to ${serverLabel(server)}`, 'success');
    }
  });
}

function handleRouteToggle() {
  withBusy(async () => {
    const enable = !currentStatus.proxyConfigured;
    if (enable) await saveSelectedServer();
    const result = await sendMessage({ action: 'setProxy', enabled: enable });
    if (!result?.success) throw new Error(result?.error || (enable ? 'Failed to connect' : 'Failed to disconnect'));
  });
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

function handleTestConnection() {
  withBusy(async () => {
    const result = await sendMessage({ action: 'testConnection' });
    if (!result.success) throw new Error(`Connection test failed: ${result.error}`);
    showMessage(result.message || 'Connection test successful', 'success');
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
