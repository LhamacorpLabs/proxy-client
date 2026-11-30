// Shared login page (auth-ui) and the auth API behind it
const AUTH_UI_URL = 'https://login.lhamacorp.com';
const AUTH_API_URL = 'https://auth.lhamacorp.com';

class AuthService {
  constructor() {
    this.tokenCache = null;
    this.tokenExpiry = null;
    this.refreshInProgress = false;
  }

  async init() {
    // Check for stored credentials and handle migration
    const migrationResult = await browser.storage.local.get([
      'authToken', 'tokenExpiry', 'username', 'password'
    ]);

    if (migrationResult.username && migrationResult.password) {
      console.log('AuthService: Migrating from credential-based authentication');

      if (typeof browser.notifications !== 'undefined') {
        browser.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon-48.png',
          title: 'Security Update - Lhamacorp Proxy Client',
          message: 'For enhanced security, credentials are no longer stored. Please re-authenticate when needed.'
        });
      }

      await browser.storage.local.remove(['username', 'password']);
      console.log('AuthService: Stored credentials removed for security');
    }

    // The auth server is no longer configurable
    await browser.storage.local.remove('authServerUrl');

    if (migrationResult.authToken && migrationResult.tokenExpiry) {
      this.tokenCache = migrationResult.authToken;
      this.tokenExpiry = new Date(migrationResult.tokenExpiry);
    }
  }

  async getSettings() {
    const defaults = {
      proxyHost: 'localhost',
      proxyPort: 1080,
      autoConnect: false
    };

    const result = await browser.storage.local.get(Object.keys(defaults));
    return { ...defaults, ...result };
  }

  async saveSettings(settings) {
    await browser.storage.local.set(settings);
  }

  isTokenValid() {
    if (!this.tokenCache || !this.tokenExpiry) {
      return false;
    }
    return new Date() < this.tokenExpiry;
  }

  needsRefresh() {
    if (!this.tokenCache || !this.tokenExpiry) {
      return false;
    }

    const refreshTime = new Date(this.tokenExpiry.getTime() - (86400 * 1000)); // 24 hours
    return new Date() >= refreshTime;
  }

  async getToken() {
    if (!this.isTokenValid()) {
      this.tokenCache = null;
      this.tokenExpiry = null;
      await browser.storage.local.remove(['authToken', 'tokenExpiry']);
      return null;
    }

    if (this.needsRefresh() && !this.refreshInProgress) {
      try {
        this.refreshInProgress = true;
        await this.refreshToken();
      } catch (error) {
        console.log('AuthService: Token refresh failed, manual authentication required');
        this.tokenCache = null;
        this.tokenExpiry = null;
        await browser.storage.local.remove(['authToken', 'tokenExpiry']);
        return null;
      } finally {
        this.refreshInProgress = false;
      }
    }

    return this.tokenCache;
  }

  async refreshToken() {
    if (!this.tokenCache) {
      throw new Error('No token available for refresh');
    }

    const response = await fetch(`${AUTH_API_URL}/api/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.tokenCache}`
      }
    });

    if (!response.ok) {
      throw new Error(`Token refresh failed: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();

    if (!data.token) {
      throw new Error('No token received from refresh endpoint');
    }

    await this.storeToken(data.token, data.expirationDate);

    console.log('AuthService: Token refreshed successfully');
    return data.token;
  }

  /**
   * Sign in through the shared login page (auth-ui). Firefox opens it in a
   * popup window and, once auth-ui redirects back to this extension's
   * redirect URL, hands us the URL whose fragment carries the session:
   * #token=<jwt>&username=<name>&expires=<iso-date>&roles=<a,b>
   */
  async loginWithAuthUI(page = 'login') {
    const redirectUrl = browser.identity.getRedirectURL();
    const loginUrl = `${AUTH_UI_URL}/${page === 'register' ? 'register' : 'login'}?redirect=${encodeURIComponent(redirectUrl)}`;

    const responseUrl = await browser.identity.launchWebAuthFlow({
      url: loginUrl,
      interactive: true
    });

    const params = new URLSearchParams(new URL(responseUrl).hash.slice(1));
    const token = params.get('token');

    if (!token) {
      throw new Error('No token received from login page');
    }

    await this.storeToken(token, params.get('expires'));
    return token;
  }

  async storeToken(token, expirationDate) {
    let expiryTime = expirationDate ? new Date(expirationDate) : null;
    if (!expiryTime || isNaN(expiryTime.getTime())) {
      const tokenPayload = this.parseJWT(token);
      if (!tokenPayload || !tokenPayload.exp) {
        throw new Error('Could not determine token expiry');
      }
      expiryTime = new Date(tokenPayload.exp * 1000);
    }

    this.tokenCache = token;
    this.tokenExpiry = expiryTime;

    await browser.storage.local.set({
      authToken: token,
      tokenExpiry: expiryTime.toISOString()
    });
  }

  parseJWT(token) {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const jsonPayload = decodeURIComponent(atob(base64).split('').map(c =>
        '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
      ).join(''));

      return JSON.parse(jsonPayload);
    } catch (error) {
      console.error('AuthService: Error parsing JWT:', error);
      return null;
    }
  }

  async logout() {
    this.tokenCache = null;
    this.tokenExpiry = null;

    await browser.storage.local.remove(['authToken', 'tokenExpiry']);
  }

  getStatus() {
    return {
      isAuthenticated: this.isTokenValid(),
      tokenExpiry: this.tokenExpiry
    };
  }
}

const authService = new AuthService();

if (typeof browser !== 'undefined') {
  authService.init().catch(console.error);
}
