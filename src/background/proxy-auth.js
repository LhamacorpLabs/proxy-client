let isInitialized = false;
let currentSettings = null;
let proxyEnabled = false;
let cachedUsername = null;

let iconCache = {};

async function generateIconWithDot(dotColor) {
  const cacheKey = dotColor || 'none';
  if (iconCache[cacheKey]) {
    return iconCache[cacheKey];
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const sizes = [16, 32, 48];
      const iconData = {};

      sizes.forEach(size => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');

        ctx.drawImage(img, 0, 0, size, size);

        if (dotColor) {
          const dotSize = Math.round(size * 0.25);
          const dotX = size - dotSize;
          const dotY = 0;

          ctx.fillStyle = dotColor;
          ctx.beginPath();
          ctx.arc(dotX + dotSize/2, dotY + dotSize/2, dotSize/2, 0, 2 * Math.PI);
          ctx.fill();

          ctx.shadowColor = dotColor;
          ctx.shadowBlur = 3;
          ctx.globalAlpha = 0.8;
          ctx.fill();
          ctx.globalAlpha = 1.0;
          ctx.shadowBlur = 0;
        }

        iconData[size] = ctx.getImageData(0, 0, size, size);
      });

      iconCache[cacheKey] = iconData;
      resolve(iconData);
    };

    img.src = '/icons/icon-48.png';
  });
}

async function updateStatusIcon() {
  try {
    const status = authService.getStatus();
    const isAuthenticated = status.isAuthenticated;
    const isConnected = proxyEnabled && isAuthenticated;

    let dotColor = null;
    let title;

    if (isConnected) {
      dotColor = '#27ae60';
      const country = formatCountry(currentSettings && currentSettings.proxyCountry);
      title = country ? `Lhamacorp Proxy - Connected: ${country}` : 'Lhamacorp Proxy - Connected';
    } else if (isAuthenticated) {
      dotColor = '#f39c12';
      title = 'Lhamacorp Proxy - Not connected';
    } else {
      title = 'Lhamacorp Proxy - Not signed in';
    }

    const iconData = await generateIconWithDot(dotColor);
    browser.browserAction.setIcon({ imageData: iconData });
    browser.browserAction.setTitle({ title });
    browser.browserAction.setBadgeText({ text: '' });
  } catch (error) {
    console.error('ProxyAuth: Failed to update status icon:', error);
    browser.browserAction.setIcon({ path: '/icons/icon-48.png' });
    browser.browserAction.setTitle({ title: 'Lhamacorp Proxy' });
  }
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

// How often to check whether the session needs renewing
const SESSION_CHECK_MS = 15 * 60 * 1000;

async function keepSessionFresh() {
  try {
    await authService.getToken();
    await updateStatusIcon();
  } catch (error) {
    console.error('ProxyAuth: Session check failed:', error);
  }
}

// The session could not be renewed: stop proxying and ask the user to sign in again
async function handleSessionLost() {
  const wasConnected = proxyEnabled;
  cachedUsername = null;

  await browser.storage.local.set({ autoConnect: false });
  if (currentSettings) currentSettings.autoConnect = false;
  await clearProxy();

  browser.notifications.create({
    type: 'basic',
    iconUrl: 'icons/icon-48.png',
    title: 'Lhamacorp Proxy - Signed out',
    message: wasConnected
      ? 'Your session expired, so the proxy was turned off. Sign in again to reconnect.'
      : 'Your session expired. Sign in again to use the proxy.'
  });
}

async function initialize() {
  if (isInitialized) return;

  try {
    await authService.init();
    authService.onSessionLost = handleSessionLost;

    currentSettings = await getSettings();
    proxyEnabled = currentSettings.autoConnect && authService.hasSession();
    await applyWebRTCPolicy();

    updateCachedUsername();

    setupProxyRequestHandler();
    browser.storage.onChanged.addListener(handleSettingsChange);

    isInitialized = true;

    await keepSessionFresh();
    setInterval(keepSessionFresh, SESSION_CHECK_MS);
  } catch (error) {
    console.error('ProxyAuth: Initialization failed:', error);
  }
}

async function getSettings() {
  const defaults = {
    proxyHost: 'localhost',
    proxyPort: 1080,
    proxyCountry: null,
    autoConnect: false
  };

  const result = await browser.storage.local.get(Object.keys(defaults));
  return { ...defaults, ...result };
}

function updateCachedUsername() {
  try {
    const token = authService.token;
    if (token) {
      const payload = authService.parseJWT(token);
      if (payload && payload.sub) {
        cachedUsername = payload.sub;
        return;
      }
    }
  } catch (error) {}
  cachedUsername = 'user';
}

function setupProxyRequestHandler() {
  browser.proxy.onRequest.addListener(handleProxyRequest, { urls: ['<all_urls>'] });
  browser.proxy.onError.addListener((error) => {
    console.error('ProxyAuth: Proxy error:', error.message);
  });
}

async function handleProxyRequest(requestInfo) {
  if (!proxyEnabled) {
    return { type: 'direct' };
  }

  try {
    const url = new URL(requestInfo.url);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
      return { type: 'direct' };
    }
    // The auth API renews the session that proxied requests need, so it
    // must never wait on the proxy itself.
    if (url.origin === AUTH_API_URL) {
      return { type: 'direct' };
    }
  } catch (e) {}

  let token = null;
  try {
    token = await authService.getToken();
  } catch (error) {}

  if (!token) {
    if (proxyEnabled && authService.hasSession()) {
      // Signed in but the session can't be renewed right now (e.g. auth API
      // unreachable). Fail closed instead of leaking traffic: the proxy
      // rejects a request without a token.
      return {
        type: 'socks',
        host: currentSettings.proxyHost,
        port: parseInt(currentSettings.proxyPort),
        username: cachedUsername || 'user',
        password: '',
        proxyDNS: true
      };
    }
    // Signed out: handleSessionLost() has turned the proxy off
    return { type: 'direct' };
  }

  return {
    type: 'socks',
    host: currentSettings.proxyHost,
    port: parseInt(currentSettings.proxyPort),
    username: cachedUsername || 'user',
    password: token,
    proxyDNS: true
  };
}

// WebRTC sends UDP straight to peers and STUN servers, outside the proxy, which
// lets any website learn the user's real IP. While connected, only allow WebRTC
// traffic that can go through the proxy; restore the browser default otherwise.
async function applyWebRTCPolicy() {
  const policy = browser.privacy && browser.privacy.network && browser.privacy.network.webRTCIPHandlingPolicy;
  if (!policy) return;
  try {
    if (proxyEnabled) {
      const ok = await policy.set({ value: 'disable_non_proxied_udp' });
      if (ok === false) {
        console.warn('ProxyAuth: Another extension controls WebRTC IP handling; WebRTC may reveal your IP');
      }
    } else {
      await policy.clear({});
    }
  } catch (error) {
    console.error('ProxyAuth: Failed to update WebRTC IP handling:', error);
  }
}

async function configureProxy() {
  if (!currentSettings.proxyHost || !currentSettings.proxyPort) {
    console.error('ProxyAuth: Invalid proxy configuration');
    return;
  }
  if (!authService.hasSession()) {
    return;
  }

  proxyEnabled = true;
  await applyWebRTCPolicy();
  await updateStatusIcon();
}

async function clearProxy() {
  proxyEnabled = false;
  await applyWebRTCPolicy();
  await updateStatusIcon();
}

async function fetchAvailableServers() {
  const token = await authService.getToken();
  if (!token) {
    throw new Error('Authentication required to fetch servers');
  }

  const response = await fetch('https://proxy-manager.lhamacorp.com/api/servers', {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch servers: ${response.status} ${response.statusText}`);
  }

  const servers = await response.json();
  return servers.filter(server => server.isActive);
}

async function handleSettingsChange(changes, area) {
  if (area !== 'local') return;

  currentSettings = await getSettings();

  if ('autoConnect' in changes) {
    if (changes.autoConnect.newValue) {
      await configureProxy();
    } else {
      await clearProxy();
    }
  }

  if (('proxyHost' in changes || 'proxyPort' in changes) && currentSettings.autoConnect) {
    await configureProxy();
  }

  if ('authToken' in changes) {
    updateCachedUsername();
    await updateStatusIcon();
  }
}

browser.runtime.onMessage.addListener(async (message) => {
  switch (message.action) {
    case 'getStatus':
      // Renews the session first if it is about to expire
      await authService.getToken();
      const status = authService.getStatus();
      status.proxyConfigured = proxyEnabled;
      status.username = status.isAuthenticated ? cachedUsername : null;
      status.proxyHost = currentSettings.proxyHost;
      status.proxyPort = currentSettings.proxyPort;
      status.proxyCountry = currentSettings.proxyCountry;
      return Promise.resolve(status);

    case 'login':
      try {
        await authService.loginWithAuthUI(message.register ? 'register' : 'login');
        updateCachedUsername();
        await updateStatusIcon();
        browser.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon-48.png',
          title: 'Lhamacorp Proxy Client',
          message: `Signed in as ${cachedUsername}`
        });
        return Promise.resolve({ success: true });
      } catch (error) {
        await updateStatusIcon();
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'logout':
      try {
        await authService.logout();
        cachedUsername = null;
        await browser.storage.local.set({ autoConnect: false });
        currentSettings.autoConnect = false;
        await clearProxy();
        await updateStatusIcon();
        return Promise.resolve({ success: true });
      } catch (error) {
        await updateStatusIcon();
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'setProxy':
      try {
        const enabled = !!message.enabled;
        if (enabled && !authService.hasSession()) {
          throw new Error('Sign in first');
        }
        await browser.storage.local.set({ autoConnect: enabled });
        currentSettings = await getSettings();

        if (enabled) {
          await configureProxy();
        } else {
          await clearProxy();
        }

        return Promise.resolve({ success: proxyEnabled === enabled, enabled: proxyEnabled });
      } catch (error) {
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'getServers':
      try {
        const servers = await fetchAvailableServers();
        return Promise.resolve({ success: true, servers });
      } catch (error) {
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'selectServer':
      try {
        await browser.storage.local.set({
          proxyHost: message.host,
          proxyPort: message.port,
          proxyCountry: message.country || null
        });
        currentSettings = await getSettings();
        return Promise.resolve({ success: true });
      } catch (error) {
        return Promise.resolve({ success: false, error: error.message });
      }

    default:
      return Promise.resolve({ success: false, error: 'Unknown action' });
  }
});

browser.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    browser.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon-48.png',
      title: 'Lhamacorp Proxy Client Installed',
      message: 'Click the extension icon to configure your proxy settings.'
    });

    browser.runtime.openOptionsPage();
  }
});

browser.runtime.onStartup.addListener(() => {
  initialize();
});

initialize();
