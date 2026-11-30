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
    let title = 'Lhamacorp Proxy Client';

    if (isConnected) {
      dotColor = '#27ae60';
      title = 'Lhamacorp Proxy Client - Connected';
    } else if (isAuthenticated && !proxyEnabled) {
      dotColor = '#f39c12';
      title = 'Lhamacorp Proxy Client - Disconnected';
    } else {
      dotColor = null;
      title = 'Lhamacorp Proxy Client - Not Configured';
    }

    const iconData = await generateIconWithDot(dotColor);
    browser.browserAction.setIcon({ imageData: iconData });
    browser.browserAction.setTitle({ title });
    browser.browserAction.setBadgeText({ text: '' });
  } catch (error) {
    console.error('ProxyAuth: Failed to update status icon:', error);
    browser.browserAction.setIcon({ path: '/icons/icon-48.png' });
    browser.browserAction.setTitle({ title: 'Lhamacorp Proxy Client' });
  }
}

async function initialize() {
  if (isInitialized) return;

  try {
    if (typeof authService !== 'undefined') {
      await authService.init();
    }

    currentSettings = await getSettings();
    proxyEnabled = currentSettings.autoConnect;

    updateCachedUsername();

    setupProxyRequestHandler();
    browser.storage.onChanged.addListener(handleSettingsChange);
    setupContextMenu();
    await updateStatusIcon();

    isInitialized = true;
  } catch (error) {
    console.error('ProxyAuth: Initialization failed:', error);
  }
}

async function getSettings() {
  const defaults = {
    proxyHost: 'localhost',
    proxyPort: 1080,
    autoConnect: false
  };

  const result = await browser.storage.local.get(Object.keys(defaults));
  return { ...defaults, ...result };
}

function updateCachedUsername() {
  try {
    const token = authService.tokenCache;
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
  } catch (e) {}

  let token;
  try {
    token = await authService.getToken();
    if (!token) {
      return { type: 'direct' };
    }
  } catch (error) {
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

async function configureProxy() {
  if (!currentSettings.proxyHost || !currentSettings.proxyPort) {
    console.error('ProxyAuth: Invalid proxy configuration');
    return;
  }

  proxyEnabled = true;
  await updateStatusIcon();
}

async function clearProxy() {
  proxyEnabled = false;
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

function setupContextMenu() {
  try {
    browser.contextMenus.create({
      id: 'proxy-toggle',
      title: 'Toggle Proxy Connection',
      contexts: ['browser_action']
    });

    browser.contextMenus.onClicked.addListener(async (info) => {
      if (info.menuItemId === 'proxy-toggle') {
        const newAutoConnect = !currentSettings.autoConnect;

        await browser.storage.local.set({ autoConnect: newAutoConnect });
        await updateStatusIcon();

        browser.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon-48.png',
          title: 'Lhamacorp Proxy Client',
          message: `Proxy ${newAutoConnect ? 'enabled' : 'disabled'}`
        });
      }
    });
  } catch (error) {
    console.error('ProxyAuth: Context menu setup failed:', error);
  }
}

browser.runtime.onMessage.addListener(async (message) => {
  switch (message.action) {
    case 'getStatus':
      const status = authService.getStatus();
      status.proxyConfigured = proxyEnabled;
      status.username = status.isAuthenticated ? cachedUsername : null;
      status.proxyHost = currentSettings.proxyHost;
      status.proxyPort = currentSettings.proxyPort;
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
          proxyPort: message.port
        });
        currentSettings = await getSettings();
        return Promise.resolve({ success: true });
      } catch (error) {
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'testConnection':
      try {
        if (!currentSettings.proxyHost || !currentSettings.proxyPort) {
          throw new Error('Proxy host and port must be configured');
        }

        const token = await authService.getToken();
        if (!token) {
          throw new Error('No valid authentication token available');
        }

        const msg = proxyEnabled
          ? `Proxy is configured and ready: ${currentSettings.proxyHost}:${currentSettings.proxyPort}`
          : `Proxy is ready but not enabled: ${currentSettings.proxyHost}:${currentSettings.proxyPort}`;

        return Promise.resolve({ success: true, message: msg });
      } catch (error) {
        return Promise.resolve({ success: false, error: error.message });
      }

    case 'disconnectProxy':
      try {
        await clearProxy();
        await browser.storage.local.set({ autoConnect: false });
        await updateStatusIcon();

        browser.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon-48.png',
          title: 'Lhamacorp Proxy Client',
          message: 'Proxy disconnected successfully'
        });

        return Promise.resolve({ success: true, message: 'Proxy disconnected and SOCKS configuration cleared' });
      } catch (error) {
        console.error('ProxyAuth: Disconnect proxy error:', error);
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
