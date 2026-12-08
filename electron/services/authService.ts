import { shell } from 'electron';
import crypto from 'node:crypto';
import http from 'node:http';
import type { GoogleAccount } from '../../shared/types';
import type { CryptoService } from './cryptoService';
import type { DatabaseService } from './databaseService';
import type { LoggerService } from './loggerService';
import type { SettingsService } from './settingsService';

export interface StoredOAuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expiry: string;
  expiry_date: number;
  scope?: string;
}

interface TokenEndpointResponse {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GoogleUserInfoResponse {
  id?: string;
  email?: string;
  name?: string;
  picture?: string;
}

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

// Minimal scopes required for full Google Drive VFS mounting and account display
const REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

function buildRemoteName(email: string): string {
  const hash = crypto.createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 8);
  const local = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 16);
  return `gdrive_${local || 'account'}_${hash}`;
}

function renderCallbackHtml(success: boolean, title: string, detail: string): string {
  const accent = success ? '#2563eb' : '#dc2626';
  const badgeBg = success ? '#eff6ff' : '#fef2f2';
  const safeTitle = title.replace(/[<>&"]/g, '');
  const safeDetail = detail.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CloudDrive Authentication</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: "Segoe UI", -apple-system, sans-serif;
      background: #f6f9fc;
      color: #0f172a;
    }
    .card {
      max-width: 440px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.07);
      text-align: center;
    }
    .badge {
      display: inline-block;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: ${badgeBg};
      color: ${accent};
      margin-bottom: 14px;
    }
    h1 { font-size: 20px; margin: 0 0 10px; }
    p { font-size: 14px; color: #475569; line-height: 1.5; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${success ? 'Authorization Complete' : 'Authorization Failed'}</div>
    <h1>${safeTitle}</h1>
    <p>${safeDetail}</p>
  </div>
</body>
</html>`;
}

export class AuthService {
  private readonly db: DatabaseService;
  private readonly crypto: CryptoService;
  private readonly settings: SettingsService;
  private readonly logger: LoggerService;
  private loginInFlight: Promise<GoogleAccount> | null = null;

  constructor(
    db: DatabaseService,
    cryptoService: CryptoService,
    settings: SettingsService,
    logger: LoggerService
  ) {
    this.db = db;
    this.crypto = cryptoService;
    this.settings = settings;
    this.logger = logger;
  }

  public listAccounts(): GoogleAccount[] {
    return this.db.listAccounts();
  }

  public async connectGoogleAccount(): Promise<GoogleAccount> {
    if (this.loginInFlight) {
      return this.loginInFlight;
    }
    this.loginInFlight = this.runDesktopOAuthFlow().finally(() => {
      this.loginInFlight = null;
    });
    return this.loginInFlight;
  }

  private async runDesktopOAuthFlow(): Promise<GoogleAccount> {
    const creds = this.settings.getResolvedOAuthCredentials();
    if (!creds) {
      throw new Error(
        'Google OAuth 2.0 credentials are not configured. Configure Client ID & Client Secret in Settings or .env before connecting an account.'
      );
    }

    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const expectedState = crypto.randomBytes(24).toString('hex');

    const { code, redirectUri } = await this.waitForLoopbackCallback(
      creds.clientId,
      codeChallenge,
      expectedState
    );

    const tokenPayload = await this.exchangeCodeForTokens({
      code,
      codeVerifier,
      redirectUri,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
    });

    const userInfo = await this.fetchGoogleUserInfo(tokenPayload.access_token);
    if (!userInfo.email) {
      throw new Error('Google user profile response did not include an email address.');
    }

    const existing = this.db.findAccountByEmail(userInfo.email);
    const refreshToken =
      tokenPayload.refresh_token ||
      (existing ? this.decryptTokens(existing.encryptedTokens).refresh_token : '');

    if (!refreshToken) {
      throw new Error(
        'Google did not issue a refresh token. Please revoke existing CloudDrive access in your Google Account permissions and reconnect.'
      );
    }

    const storedTokens: StoredOAuthTokens = {
      ...tokenPayload,
      refresh_token: refreshToken,
    };

    const encryptedTokens = this.crypto.encrypt(JSON.stringify(storedTokens));
    const accountId = existing?.account.id ?? (userInfo.id || crypto.randomUUID());
    const remoteName = existing?.account.remoteName ?? buildRemoteName(userInfo.email);

    const saved = this.db.upsertAccount({
      id: accountId,
      email: userInfo.email,
      displayName: userInfo.name || userInfo.email,
      photoUrl: userInfo.picture ?? null,
      remoteName,
      encryptedTokens,
      status: 'connected',
      lastError: null,
      connectedAt: existing?.account.connectedAt,
    });

    this.logger.info('auth', 'Connected Google account', {
      accountId: saved.id,
      email: saved.email,
      remoteName: saved.remoteName,
    });

    return saved;
  }

  private waitForLoopbackCallback(
    clientId: string,
    codeChallenge: string,
    expectedState: string
  ): Promise<{ code: string; redirectUri: string }> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let server: http.Server | null = null;
      let timeoutHandle: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        if (server) {
          server.close();
          server = null;
        }
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const errorParam = reqUrl.searchParams.get('error');
        const stateParam = reqUrl.searchParams.get('state');
        const codeParam = reqUrl.searchParams.get('code');

        if (errorParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              false,
              'Google Sign-In Cancelled',
              `Google returned error: ${errorParam}. You may close this tab.`
            )
          );
          fail(new Error(`Google authorization failed: ${errorParam}`));
          return;
        }

        if (!stateParam || stateParam !== expectedState || !codeParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            renderCallbackHtml(
              false,
              'Invalid OAuth Callback',
              'Missing authorization code or state mismatch. Please retry from CloudDrive.'
            )
          );
          fail(new Error('Invalid OAuth callback state or missing authorization code.'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderCallbackHtml(
            true,
            'Google Account Connected',
            'You can close this browser tab and return to CloudDrive.'
          )
        );

        if (!settled) {
          settled = true;
          const address = server?.address();
          const port = typeof address === 'object' && address ? address.port : 0;
          cleanup();
          resolve({
            code: codeParam,
            redirectUri: `http://127.0.0.1:${port}/callback`,
          });
        }
      });

      server.on('error', (err) => {
        fail(new Error(`Failed to start local OAuth callback server: ${err.message}`));
      });

      server.listen(0, '127.0.0.1', () => {
        const address = server?.address();
        if (!address || typeof address === 'string') {
          fail(new Error('Failed to bind local OAuth callback port.'));
          return;
        }

        const redirectUri = `http://127.0.0.1:${address.port}/callback`;
        const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
        authUrl.searchParams.set('client_id', clientId);
        authUrl.searchParams.set('redirect_uri', redirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set('scope', REQUIRED_SCOPES);
        authUrl.searchParams.set('state', expectedState);
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('access_type', 'offline');
        authUrl.searchParams.set('prompt', 'consent select_account');

        this.logger.info('auth', 'Opening system browser for Google OAuth sign-in');
        shell.openExternal(authUrl.toString()).catch((err: unknown) => {
          fail(
            new Error(
              `Unable to open system browser for Google OAuth: ${
                err instanceof Error ? err.message : String(err)
              }`
            )
          );
        });

        timeoutHandle = setTimeout(() => {
          fail(new Error('Google sign-in timed out after 3 minutes. Please try again.'));
        }, 180_000);
      });
    });
  }

  private async exchangeCodeForTokens(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
  }): Promise<StoredOAuthTokens> {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    });
    if (params.clientSecret) {
      body.set('client_secret', params.clientSecret);
    }

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const data = (await res.json()) as TokenEndpointResponse;
    if (!res.ok || !data.access_token) {
      const msg = data.error_description || data.error || `HTTP ${res.status}`;
      throw new Error(`OAuth token exchange failed: ${msg}`);
    }

    const expiresInSec = data.expires_in ?? 3600;
    const expiryDate = Date.now() + expiresInSec * 1000;
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || '',
      token_type: data.token_type || 'Bearer',
      expiry: new Date(expiryDate).toISOString(),
      expiry_date: expiryDate,
      scope: data.scope,
    };
  }

  private async fetchGoogleUserInfo(accessToken: string): Promise<GoogleUserInfoResponse> {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google user info (HTTP ${res.status}).`);
    }
    return (await res.json()) as GoogleUserInfoResponse;
  }

  private decryptTokens(encryptedTokens: string): StoredOAuthTokens {
    const json = this.crypto.decrypt(encryptedTokens);
    return JSON.parse(json) as StoredOAuthTokens;
  }

  public async getValidTokens(accountId: string, forceRefresh = false): Promise<StoredOAuthTokens> {
    const row = this.db.getAccountWithTokens(accountId);
    if (!row) {
      throw new Error('Google account was not found.');
    }

    const tokens = this.decryptTokens(row.encryptedTokens);
    const bufferMs = 120_000;
    if (!forceRefresh && tokens.access_token && Date.now() < tokens.expiry_date - bufferMs) {
      return tokens;
    }

    return this.refreshAccountTokens(accountId, tokens);
  }

  public async refreshAccountTokens(
    accountId: string,
    existingTokens?: StoredOAuthTokens
  ): Promise<StoredOAuthTokens> {
    const row = this.db.getAccountWithTokens(accountId);
    if (!row) {
      throw new Error('Google account was not found.');
    }

    const current = existingTokens ?? this.decryptTokens(row.encryptedTokens);
    if (!current.refresh_token) {
      this.db.updateAccountTokensAndStatus(
        accountId,
        null,
        'token_expired',
        'Missing refresh token. Please reconnect your Google account.'
      );
      throw new Error('Missing refresh token. Please reconnect your Google account.');
    }

    const creds = this.settings.getResolvedOAuthCredentials();
    if (!creds) {
      this.db.updateAccountTokensAndStatus(
        accountId,
        null,
        'error',
        'Google OAuth client credentials are not configured.'
      );
      throw new Error('Google OAuth client credentials are not configured.');
    }

    const body = new URLSearchParams({
      refresh_token: current.refresh_token,
      client_id: creds.clientId,
      grant_type: 'refresh_token',
    });
    if (creds.clientSecret) {
      body.set('client_secret', creds.clientSecret);
    }

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const data = (await res.json()) as TokenEndpointResponse;
    if (!res.ok || !data.access_token) {
      const errorCode = data.error || `HTTP_${res.status}`;
      const desc = data.error_description || errorCode;
      const nextStatus = errorCode === 'invalid_grant' ? 'revoked' : 'token_expired';
      this.db.updateAccountTokensAndStatus(accountId, null, nextStatus, desc);
      this.logger.warn('auth', 'Failed to refresh Google OAuth token', {
        accountId,
        error: errorCode,
      });
      throw new Error(`Authentication expired (${desc}). Please reconnect your Google account.`);
    }

    const expiresInSec = data.expires_in ?? 3600;
    const expiryDate = Date.now() + expiresInSec * 1000;
    const updatedTokens: StoredOAuthTokens = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || current.refresh_token,
      token_type: data.token_type || current.token_type || 'Bearer',
      expiry: new Date(expiryDate).toISOString(),
      expiry_date: expiryDate,
      scope: data.scope || current.scope,
    };

    const encrypted = this.crypto.encrypt(JSON.stringify(updatedTokens));
    this.db.updateAccountTokensAndStatus(accountId, encrypted, 'connected', null);
    this.logger.info('auth', 'Refreshed Google OAuth access token', { accountId });
    return updatedTokens;
  }

  public async disconnectAccount(accountId: string): Promise<void> {
    const row = this.db.getAccountWithTokens(accountId);
    if (!row) return;

    try {
      const tokens = this.decryptTokens(row.encryptedTokens);
      const tokenToRevoke = tokens.refresh_token || tokens.access_token;
      if (tokenToRevoke) {
        await fetch(GOOGLE_REVOKE_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: tokenToRevoke }).toString(),
        });
      }
    } catch {
      // Best-effort revocation; local deletion still proceeds
    }

    this.db.deleteAccount(accountId);
    this.logger.info('auth', 'Disconnected Google account', {
      accountId,
      email: row.account.email,
    });
  }
}
