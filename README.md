# Lhamacorp Proxy Client - Firefox Extension

> Automatic JWT authentication for Lhamacorp SOCKS5 proxy servers

A Firefox extension that provides seamless JWT token management for SOCKS5 proxy connections, eliminating the need for manual credential updates when tokens expire.

## Features

- **Sign in with your Lhamacorp account**: through login.lhamacorp.com; the extension never sees your password
- **Stays signed in**: refresh tokens renew the session in the background, even after the access token expired
- **One-click connect**: connect, disconnect and switch servers from the toolbar popup
- **Fails safe**: if the session ends, the proxy turns off and you're notified; while a session can't be renewed, requests fail instead of going out unproxied
- **No WebRTC IP leaks**: while connected, WebRTC can't bypass the proxy and reveal your real IP
- **Status at a glance**: the toolbar icon shows whether you're connected, and its tooltip shows the server's country
- **Light and dark theme**

## Installation

### For Development

1. **Clone the repository**:
   ```bash
   git clone <repository-url>
   cd proxy-client
   ```

2. **Load the extension in Firefox**:
   - Open Firefox and navigate to `about:debugging`
   - Click "This Firefox"
   - Click "Load Temporary Add-on"
   - Select the `manifest.json` file from the project directory

3. **Configure the extension**:
   - The options page will open automatically on first install
   - Configure your authentication settings and proxy details

### For Production

The extension will be available through the Firefox Add-ons store once published.

## Configuration

### Required Settings

1. **Sign in**: Click **Sign in** in the popup or settings page. This opens
   the shared Lhamacorp login page (`https://login.lhamacorp.com`, the
   [auth-ui](https://github.com/dbohry/auth-ui) app) in a popup window via
   `browser.identity.launchWebAuthFlow`. After you sign in there, the JWT is
   handed back to the extension; your password never passes through it.

2. **Connect**: Pick a server in the popup and press **Connect**. Picking
   another server while connected switches to it right away. The proxy
   stays on across browser restarts until you disconnect.

### Server Communication

- **Login Page**: `https://login.lhamacorp.com/login?redirect=<browser.identity.getRedirectURL()>` - returns `#token=...&username=...&expires=...` to the extension. The redirect host (`<sha1 of the gecko id>.extensions.allizom.org`) must be on auth-ui's allowlist, so the gecko ID in `manifest.json` must not change.
- **Sessions** ([API docs](https://auth.lhamacorp.com/docs.html)) on `https://auth.lhamacorp.com`:
  - `POST /api/token` - after sign-in, upgrades the access token to a refreshable session
  - `POST /api/token/refresh` - trades the single-use refresh token for a new access token and refresh token, also after the access token expired. Run within an hour of expiry and checked every 15 minutes
  - `POST /api/token/revoke` - ends the session on sign-out
- **Server List**: `GET /api/servers` - Fetch available proxy servers (authenticated)
- **Token Format**: Standard JWT with expiration claims

## Development

### Project Structure

```
proxy-client/
├── manifest.json              # Extension manifest
├── README.md                  # This documentation
├── CLAUDE.md                  # Project context documentation
├── src/
│   ├── background/
│   │   └── proxy-auth.js      # Background script for proxy handling
│   ├── popup/
│   │   ├── popup.html         # Extension popup interface
│   │   ├── popup.js           # Popup logic and UI handling
│   │   └── popup.css          # Popup styling
│   ├── options/
│   │   ├── options.html       # Settings page interface
│   │   ├── options.js         # Options page logic
│   │   └── options.css        # Options page styling
│   ├── styles/
│   │   └── base.css           # Shared theme tokens and components
│   └── utils/
│       ├── auth.js            # Authentication service
│       ├── theme.js           # Light/dark theme toggle
│       └── ui.js              # Shared UI helpers
└── icons/                     # Extension icons (16px to 128px)
```

## Security Considerations

- **Secure Storage**: JWT tokens stored using Firefox's encrypted storage API
- **HTTPS Only**: Authentication server communication over HTTPS
- **Short-lived tokens**: access tokens are renewed with rotating, single-use refresh tokens, which are revoked on sign-out
- **WebRTC leak protection**: while connected, WebRTC may only use connections that go through the proxy (`webRTCIPHandlingPolicy: disable_non_proxied_udp`), so websites can't learn your real IP through it. The browser default is restored on disconnect
- **Local Bypass**: Local requests and requests to the auth API bypass the proxy (the auth API renews the session the proxy needs)

## Permissions Used

The extension requires these permissions:

- `proxy`: Route requests through the SOCKS5 server
- `identity`: Open the login page and receive the token back
- `storage`: Store the session and selected server
- `notifications`: Tell you when you sign in or your session expires
- `privacy`: Stop WebRTC from revealing your real IP while connected
- `<all_urls>`: Proxy all web traffic when enabled