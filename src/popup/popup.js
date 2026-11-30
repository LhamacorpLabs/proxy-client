let currentStatus = null;
let servers = [];
let busy = false;

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('login-btn').addEventListener('click', () => startLogin(false));
  document.getElementById('register-btn').addEventListener('click', () => startLogin(true));
  document.getElementById('power-btn').addEventListener('click', handlePower);
  document.getElementById('server-select').addEventListener('change', handleServerChange);
  document.getElementById('open-options-btn').addEventListener('click', () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
  document.getElementById('message-close').addEventListener('click', hideMessage);

  await refresh();
});

async function refresh() {
  try {
    currentStatus = await sendMessage({ action: 'getStatus' });
  } catch (error) {
    showMessage('Could not reach the extension background', 'error');
    return;
  }

  render();

  if (currentStatus.isAuthenticated) {
    await loadServers();
    await updateIp();
  }
}

function render() {
  const signedIn = currentStatus.isAuthenticated;
  const connected = signedIn && currentStatus.proxyConfigured;

  document.getElementById('view-signed-out').hidden = signedIn;
  document.getElementById('view-signed-in').hidden = !signedIn;
  document.getElementById('popup-footer').hidden = !signedIn;

  if (!signedIn) return;

  const username = currentStatus.username || 'user';
  document.getElementById('username').textContent = username;
  document.getElementById('user-initial').textContent = username.charAt(0);

  const power = document.getElementById('power-btn');
  power.classList.toggle('on', connected);
  document.getElementById('power-label').textContent = connected ? 'Disconnect' : 'Connect';
  power.disabled = busy;

  const title = document.getElementById('conn-title');
  title.textContent = connected ? 'Connected' : 'Not connected';
  title.classList.toggle('on', connected);

  document.getElementById('server-select').disabled = busy || servers.length === 0;
}

async function loadServers() {
  const select = document.getElementById('server-select');
  try {
    servers = await fetchServers();
    populateServerSelect(select, servers, currentStatus.proxyHost, currentStatus.proxyPort);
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
  const sub = document.getElementById('conn-sub');
  const connected = currentStatus.proxyConfigured;
  sub.textContent = 'Checking IP…';

  try {
    const ip = await fetchPublicIp();
    if (connected) {
      const server = selectedServer();
      const country = server ? formatCountry(server.country) : '';
      sub.textContent = country ? `${country} · IP ${ip}` : `IP ${ip}`;
    } else {
      sub.textContent = `Your IP ${ip} is visible`;
    }
  } catch (error) {
    sub.textContent = 'Could not check IP';
  }
}

async function handlePower() {
  if (busy) return;
  busy = true;
  render();

  try {
    if (currentStatus.proxyConfigured) {
      await sendMessage({ action: 'setProxy', enabled: false });
    } else {
      const server = selectedServer();
      if (!server) throw new Error('Choose a server first');

      const selected = await sendMessage({ action: 'selectServer', host: server.host, port: server.port, country: server.country });
      if (!selected?.success) throw new Error(selected?.error || 'Server selection failed');

      const result = await sendMessage({ action: 'setProxy', enabled: true });
      if (!result?.success) throw new Error(result?.error || 'Failed to connect');
    }
  } catch (error) {
    showMessage(error.message || 'Something went wrong', 'error');
  } finally {
    busy = false;
    await refresh();
  }
}

async function handleServerChange() {
  if (busy) return;
  const server = selectedServer();
  if (!server) return;

  busy = true;
  render();

  try {
    // Remember the choice; when connected, traffic moves to the new server right away.
    const result = await sendMessage({ action: 'selectServer', host: server.host, port: server.port, country: server.country });
    if (!result?.success) throw new Error(result?.error || 'Server selection failed');
    if (currentStatus.proxyConfigured) {
      showMessage(`Switched to ${serverLabel(server)}`, 'success');
    }
  } catch (error) {
    showMessage(error.message || 'Failed to switch server', 'error');
  } finally {
    busy = false;
    await refresh();
  }
}

function startLogin(register) {
  // The background script runs the login flow; the popup closes as soon as
  // the login window takes focus, and a notification confirms the result.
  browser.runtime.sendMessage({ action: 'login', register });
  window.close();
}
