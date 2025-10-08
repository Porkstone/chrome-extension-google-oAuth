// Background service worker for Google OAuth using chrome.identity.launchWebAuthFlow
// Implements Authorization Code + PKCE, token storage, refresh, and userinfo fetch

const GOOGLE_AUTH_BASE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";

// Debug logging (can be toggled by config.json { "debug": false })
let debugEnabled = true;
function dlog(...args) {
  if (debugEnabled)
    console.log("[oauth]", ...args);
}

/**
 * Load extension configuration from config.json. Falls back to config.example.json if missing.
 * Expected shape:
 * {
 *   "googleClientId": string,
 *   "googleClientSecret"?: string,
 *   "scopes": string[]
 * }
 */
async function loadConfig() {
  const configUrls = [
    chrome.runtime.getURL("config.json"),
    chrome.runtime.getURL("config.example.json")
  ];

  for (const url of configUrls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        /** @type {{ googleClientId: string; googleClientSecret?: string; scopes: string[] }} */
        const data = await res.json();
        if (typeof data.debug === "boolean")
          debugEnabled = data.debug;
        if (!data.googleClientId)
          throw new Error("googleClientId missing in config");
        if (!Array.isArray(data.scopes) || data.scopes.length === 0)
          throw new Error("scopes missing in config");
        dlog("Loaded config", {
          clientId: `${String(data.googleClientId).slice(0, 8)}...`,
          scopes: data.scopes,
          redirectUri: getRedirectUri()
        });
        return data;
      }
    } catch (err) {
      // try next
    }
  }

  throw new Error("Unable to load config.json or config.example.json");
}

function getRedirectUri() {
  return `https://${chrome.runtime.id}.chromiumapp.org/`;
}

// --- PKCE helpers ---
function base64UrlEncode(buffer) {
  const uint8Array = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < uint8Array.byteLength; i++)
    binary += String.fromCharCode(uint8Array[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function generateRandomString(length) {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  const chars = Array.from(array).map(b => (b % 62));
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (const idx of chars)
    out += alphabet[idx];
  return out;
}

function generateCodeVerifier() {
  // RFC 7636 recommends length between 43 and 128
  return generateRandomString(64);
}

async function generateCodeChallenge(codeVerifier) {
  const enc = new TextEncoder();
  const data = enc.encode(codeVerifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(digest);
}

function buildAuthUrl(params) {
  const query = new URLSearchParams({
    client_id: params.clientId,
    response_type: "code",
    redirect_uri: params.redirectUri,
    scope: params.scopes.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    //prompt: "consent",
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256"
  });
  if (params.loginHint)
    query.set("login_hint", params.loginHint);
  const url = `${GOOGLE_AUTH_BASE}?${query.toString()}`;
  dlog("Auth URL built", {
    clientId: `${params.clientId.slice(0, 8)}...`,
    redirectUri: params.redirectUri,
    scopes: params.scopes,
   // prompt: "consent"
  });
  return url;
}

async function launchAuthFlow(authUrl) {
  dlog("Launching web auth flow", { url: authUrl.split("code_challenge")[0] + "code_challenge=***" });
  return await new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true }, redirectUrl => {
      if (chrome.runtime.lastError) {
        dlog("launchWebAuthFlow error", chrome.runtime.lastError.message);
        return reject(new Error(chrome.runtime.lastError.message));
      }
      if (!redirectUrl) {
        dlog("No redirectUrl returned");
        return reject(new Error("No redirect URL returned"));
      }
      dlog("Received redirectUrl", redirectUrl);
      resolve(redirectUrl);
    });
  });
}

async function exchangeCodeForTokens({ code, redirectUri, clientId, clientSecret, codeVerifier, attemptedWithoutSecret = false }) {
  dlog("Exchanging code for tokens", {
    clientId: `${clientId.slice(0, 8)}...`,
    redirectUri,
    hasClientSecret: Boolean(clientSecret),
    codePreview: `${String(code).slice(0, 6)}...`
  });
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: codeVerifier
  });
  if (clientSecret)
    body.set("client_secret", clientSecret);

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!res.ok) {
    const errText = await res.text();
    dlog("Token exchange HTTP error", { status: res.status, body: errText });
    if (!attemptedWithoutSecret && clientSecret && /invalid_client/.test(errText)) {
      dlog("Retrying token exchange without client_secret to diagnose invalid_client...");
      return await exchangeCodeForTokens({ code, redirectUri, clientId, clientSecret: undefined, codeVerifier, attemptedWithoutSecret: true });
    }
    throw new Error(`Token exchange failed: ${res.status} ${errText}`);
  }
  return await res.json();
}

// Refresh flow removed by request: when expired, prompt re-auth instead

async function getUserInfo(accessToken) {
  dlog("Fetching userinfo");
  const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) {
    const errText = await res.text();
    dlog("userinfo HTTP error", { status: res.status, body: errText });
    throw new Error(`userinfo failed: ${res.status} ${errText}`);
  }
  return await res.json();
}

async function saveTokens(tokens) {
  await chrome.storage.local.set({ oauthTokens: tokens });
}

async function loadTokens() {
  const data = await chrome.storage.local.get(["oauthTokens"]);
  return data.oauthTokens || null;
}

async function clearTokens() {
  await chrome.storage.local.remove(["oauthTokens"]);
}

function isExpired(tokens) {
  if (!tokens || !tokens.expiryTs)
    return true;
  const now = Math.floor(Date.now() / 1000);
  return now >= (tokens.expiryTs - 60); // refresh 60s early
}

async function signIn({ loginHint }) {
  const config = await loadConfig();
  const redirectUri = getRedirectUri();
  const apiRedirectUri = chrome.identity.getRedirectURL();
  dlog("chrome.identity.getRedirectURL()", apiRedirectUri);
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);

  const authUrl = buildAuthUrl({
    clientId: config.googleClientId,
    redirectUri,
    scopes: config.scopes,
    codeChallenge,
    loginHint
  });

  const redirectUrl = await launchAuthFlow(authUrl);
  const url = new URL(redirectUrl);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (error)
    throw new Error(`Auth error: ${error}`);
  if (!code)
    throw new Error("No code returned in redirect");

  const tokenResponse = await exchangeCodeForTokens({
    code,
    redirectUri,
    clientId: config.googleClientId,
    clientSecret: (config.useClientSecret === false) ? undefined : config.googleClientSecret,
    codeVerifier
  });

  const now = Math.floor(Date.now() / 1000);
  const tokens = {
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token || null,
    id_token: tokenResponse.id_token || null,
    scope: tokenResponse.scope || config.scopes.join(" "),
    token_type: tokenResponse.token_type || "Bearer",
    expires_in: tokenResponse.expires_in,
    expiryTs: now + (tokenResponse.expires_in || 0)
  };
  await saveTokens(tokens);
  return tokens;
}

async function getValidAccessToken() {
  const config = await loadConfig();
  let tokens = await loadTokens();
  if (!tokens)
    throw new Error("Not signed in");

  if (!isExpired(tokens)) {
    dlog("Access token valid; using cached token");
    return tokens.access_token;
  }

  // Token expired: require user to sign in again
  throw new Error("Access token expired; please sign in again");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    dlog("Message received", message?.type);
    if (message?.type === "auth/signIn") {
      const tokens = await signIn({ loginHint: message?.loginHint || undefined });
      const accessToken = tokens.access_token;
      const profile = await getUserInfo(accessToken);
      sendResponse({ ok: true, tokens, profile });
      return;
    }

    if (message?.type === "auth/getProfile") {
      const accessToken = await getValidAccessToken();
      const profile = await getUserInfo(accessToken);
      sendResponse({ ok: true, profile });
      return;
    }

    if (message?.type === "auth/signOut") {
      await clearTokens();
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === "auth/status") {
      const tokens = await loadTokens();
      sendResponse({ ok: true, signedIn: !!tokens });
      return;
    }

    sendResponse({ ok: false, error: "Unknown message" });
  })().catch(err => {
    sendResponse({ ok: false, error: String(err?.message || err) });
  });
  return true; // keep message channel open for async
});


