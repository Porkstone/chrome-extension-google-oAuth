## Google OAuth Chrome Extension (launchWebAuthFlow)

This Manifest V3 extension signs users in with Google using `chrome.identity.launchWebAuthFlow` and PKCE. It allows choosing an account different from the Chrome profile. Does not use `getAuthToken`.

### Setup

1. Create an OAuth 2.0 Client in Google Cloud Console:
   - Application type: Web application
   - Authorized redirect URI: `https://<EXTENSION_ID>.chromiumapp.org/`
     - Replace `<EXTENSION_ID>` after you load the unpacked extension once (see below).
2. Copy `src/config.example.json` to `src/config.json` and fill in:
   - `googleClientId`: your client ID
   - `googleClientSecret` (optional): leave empty for public clients; can be set if your client is confidential
   - `scopes`: e.g. `["openid", "email", "profile"]`
 - Optional: set `useClientSecret: false` in `src/config.json` to force PKCE without a secret (useful for public clients). If your OAuth client requires a secret, keep it enabled and ensure it matches Google Cloud.

### Build

```bash
pnpm install
pnpm build
```

The build outputs to `dist/`.

### Load in Chrome

1. Go to `chrome://extensions` → enable Developer mode
2. Load unpacked → select the `dist/` folder
3. Click the extension icon → Sign in with Google

### Notes

- Uses Authorization Code + PKCE via `launchWebAuthFlow` to allow account chooser independent of Chrome profile.
- Stores tokens in `chrome.storage.local`. Includes refresh flow and userinfo call.
- Redirect URI must match `https://<EXTENSION_ID>.chromiumapp.org/` exactly in Google Console.


