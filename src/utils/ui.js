async function sendMessage(message, timeoutMs = 30000) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Request timeout - no response from background script')), timeoutMs)
  );
  return Promise.race([browser.runtime.sendMessage(message), timeout]);
}

let messageTimer = null;

function showMessage(text, type = 'info') {
  const container = document.getElementById('message-container');
  const messageText = document.getElementById('message-text');
  if (!container || !messageText) return;

  messageText.textContent = text;
  container.className = `toast ${type}`;
  container.hidden = false;

  clearTimeout(messageTimer);
  if (type !== 'error') {
    messageTimer = setTimeout(hideMessage, 3000);
  }
}

function hideMessage() {
  const container = document.getElementById('message-container');
  if (container) container.hidden = true;
}

function setupTheme() {
  window.themeManager.setupToggleButton();
}

// "UNITED_STATES" -> "United States"
function formatCountry(country) {
  if (!country) return '';
  return country
    .toLowerCase()
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// "Germany · de1" (first label of the host name)
function serverLabel(server) {
  const alias = server.host === 'localhost' ? 'localhost' : server.host.split('.')[0];
  return `${formatCountry(server.country) || 'Server'} · ${alias}`;
}

/**
 * Fill a <select> with servers and select the one matching host/port,
 * or the first one. Returns the selected server or null.
 */
function populateServerSelect(select, servers, host, port) {
  select.innerHTML = '';

  if (servers.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'No servers available';
    select.appendChild(option);
    return null;
  }

  let selectedIndex = servers.findIndex(s => s.host === host && s.port === parseInt(port));
  if (selectedIndex < 0) selectedIndex = 0;

  servers.forEach((server, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = serverLabel(server);
    option.selected = index === selectedIndex;
    select.appendChild(option);
  });

  return servers[selectedIndex];
}

async function fetchServers() {
  const result = await sendMessage({ action: 'getServers' });
  if (!result || !result.success || !Array.isArray(result.servers)) {
    throw new Error(result?.error || 'Failed to load servers');
  }
  return result.servers.filter(s => s && s.host && s.port);
}

async function fetchPublicIp() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch('https://api.ipify.org?format=text', {
      cache: 'no-cache',
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.text()).trim();
  } finally {
    clearTimeout(timeoutId);
  }
}

function formatRelativeTime(date) {
  const diff = date - new Date();
  if (diff < 0) return 'expired';

  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `in ${days} day${days !== 1 ? 's' : ''}`;
  if (hours > 0) return `in ${hours} hour${hours !== 1 ? 's' : ''}`;
  if (minutes > 0) return `in ${minutes} min`;
  return 'soon';
}
