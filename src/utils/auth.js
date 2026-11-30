// Shared login page (auth-ui) and the auth API behind it
const AUTH_UI_URL = 'https://login.lhamacorp.com';
const AUTH_API_URL = 'https://auth.lhamacorp.com';

// Renew the access token this long before it expires
const RENEW_BEFORE_MS = 60 * 60 * 1000;

const SESSION_KEYS = ['authToken', 'tokenExpiry', 'refreshToken', 'refreshExpiry'];

class SessionError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * Keeps the user signed in with the auth API's refresh tokens
 * (https://auth.lhamacorp.com/docs.html): sign-in gives an access token,
 * POST /api/token adds a refresh token, and POST /api/token/refresh trades
 * it for a new pair, even after the access token expired. Refresh tokens
 * are single use, so every refresh goes through one shared promise.
 */
class AuthService {
  constructor() {
    this.token = null;
    this.tokenExpiry = null;
    this.refreshToken = null;
    this.refreshExpiry = null;
    this.refreshPromise = null;
    this.startPromise = null;
    // Set by the background script; called when the session can't be renewed
    this.onSessionLost = null;
  }

  async init() {
    const stored = await browser.storage.local.get([...SESSION_KEYS, 'username', 'password']);

    // Versions before 1.0 stored credentials
    if (stored.username && stored.password) {
      await browser.storage.local.remove(['username', 'password']);
    }
    // The auth server is no longer configurable
    await browser.storage.local.remove('authServerUrl');

    this.token = stored.authToken || null;
    this.tokenExpiry = stored.tokenExpiry ? new Date(stored.tokenExpiry) : null;
    this.refreshToken = stored.refreshToken || null;
    this.refreshExpiry = stored.refreshExpiry ? new Date(stored.refreshExpiry) : null;
  }

  isTokenValid() {
    return !!this.token && !!this.tokenExpiry && new Date() < this.tokenExpiry;
  }

  canRefresh() {
    return !!this.refreshToken && (!this.refreshExpiry || new Date() < this.refreshExpiry);
  }

  /** Signed in: a usable access token, or a refresh token to get one. */
  hasSession() {
    return this.isTokenValid() || this.canRefresh();
  }

  expiresSoon() {
    return !this.tokenExpiry || this.tokenExpiry.getTime() - Date.now() < RENEW_BEFORE_MS;
  }

  /**
   * A valid access token, renewed first if it is about to expire, or null.
   * Ends the session (and calls onSessionLost) if it can't be renewed.
   */
  async getToken() {
    if (this.isTokenValid() && !this.expiresSoon()) {
      return this.token;
    }

    if (this.canRefresh()) {
      try {
        await this.refreshSession();
        return this.token;
      } catch (error) {
        if (error instanceof SessionError) {
          // Refresh token rejected: the user has to sign in again
          await this.endSession();
          return null;
        }
        // Network trouble: keep the session and try again later
        console.warn('AuthService: Session refresh failed, will retry:', error.message);
        return this.isTokenValid() ? this.token : null;
      }
    }

    if (this.isTokenValid()) {
      // Signed in without a refresh token (starting one failed at sign-in): try again
      this.startRefreshableSession().catch(() => {});
      return this.token;
    }

    if (this.token || this.refreshToken) {
      await this.endSession();
    }
    return null;
  }

  refreshSession() {
    if (!this.refreshPromise) {
      this.refreshPromise = this.requestRefresh().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  async requestRefresh() {
    const response = await fetch(`${AUTH_API_URL}/api/token/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: this.refreshToken })
    });

    if (response.status === 400 || response.status === 401) {
      throw new SessionError('Session expired', response.status);
    }
    if (!response.ok) {
      throw new Error(`Session refresh failed: ${response.status}`);
    }

    const data = await response.json();
    if (!data.token) {
      throw new Error('No token received from refresh endpoint');
    }

    await this.storeSession(data);
    console.log('AuthService: Session refreshed');
  }

  /** Upgrade the current access token to a refreshable session (POST /api/token). */
  startRefreshableSession() {
    if (!this.startPromise) {
      this.startPromise = this.requestRefreshToken().finally(() => {
        this.startPromise = null;
      });
    }
    return this.startPromise;
  }

  async requestRefreshToken() {
    const response = await fetch(`${AUTH_API_URL}/api/token`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${this.token}` }
    });

    if (!response.ok) {
      throw new Error(`Could not start a refreshable session: ${response.status}`);
    }

    const data = await response.json();
    await this.storeSession({ ...data, token: data.token || this.token });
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

    // A new sign-in replaces any previous session
    await this.clearSession();
    await this.storeSession({ token, expirationDate: params.get('expires') });

    try {
      await this.startRefreshableSession();
    } catch (error) {
      // Still signed in; getToken() retries before the access token expires
      console.warn('AuthService:', error.message);
    }

    return token;
  }

  async storeSession({ token, expirationDate, refreshToken, refreshExpirationDate }) {
    let expiry = expirationDate ? new Date(expirationDate) : null;
    if (!expiry || isNaN(expiry.getTime())) {
      const payload = this.parseJWT(token);
      if (!payload || !payload.exp) {
        throw new Error('Could not determine token expiry');
      }
      expiry = new Date(payload.exp * 1000);
    }

    this.token = token;
    this.tokenExpiry = expiry;

    // Refresh tokens rotate: a response without one means the old one is used up
    if (refreshToken !== undefined || this.refreshPromise) {
      this.refreshToken = refreshToken || null;
      this.refreshExpiry = refreshExpirationDate ? new Date(refreshExpirationDate) : null;
    }

    await browser.storage.local.set({
      authToken: this.token,
      tokenExpiry: this.tokenExpiry.toISOString(),
      refreshToken: this.refreshToken,
      refreshExpiry: this.refreshExpiry ? this.refreshExpiry.toISOString() : null
    });
  }

  async clearSession() {
    this.token = null;
    this.tokenExpiry = null;
    this.refreshToken = null;
    this.refreshExpiry = null;
    await browser.storage.local.remove(SESSION_KEYS);
  }

  async endSession() {
    await this.clearSession();
    if (this.onSessionLost) {
      await this.onSessionLost();
    }
  }

  /** Sign out: end the session on the server too (POST /api/token/revoke). */
  async logout() {
    const refreshToken = this.refreshToken;
    await this.clearSession();

    if (refreshToken) {
      try {
        await fetch(`${AUTH_API_URL}/api/token/revoke`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken })
        });
      } catch (error) {
        console.warn('AuthService: Could not revoke session:', error.message);
      }
    }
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

  getStatus() {
    return {
      isAuthenticated: this.hasSession(),
      tokenExpiry: this.tokenExpiry,
      // When the user will have to sign in again if nothing renews the session
      sessionExpiry: this.refreshToken ? this.refreshExpiry : this.tokenExpiry
    };
  }
}

const authService = new AuthService();
