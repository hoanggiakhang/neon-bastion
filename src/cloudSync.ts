import {
  decideSyncAction,
  getLastSyncedAt,
  sanitizeSave,
  saveGame,
  setLastSyncedAt,
} from './save';
import type { CloudAccountInfo, CloudSyncState, SaveData } from './types';

export const CLOUD_FILE_NAME = 'neon_bastion_save.json';
export const DRIVE_SCOPES =
  'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';

export const CUSTOM_CLIENT_ID_KEY = 'neon_bastion_google_client_id';
const CLOUD_ACCOUNT_CACHE_KEY = 'neon_bastion_cloud_account_v1';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const GIS_LOAD_TIMEOUT_MS = 10_000;
const TOKEN_EXPIRY_BUFFER_MS = 15_000;

/* -------------------------------------------------------------------------- */
/*                      Minimal Google Identity Services API                  */
/* -------------------------------------------------------------------------- */

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
  revoke: (token: string, done?: () => void) => void;
}

interface WindowWithGoogle extends Window {
  google?: {
    accounts?: {
      oauth2?: GisOAuth2;
    };
  };
}

class UnauthorizedError extends Error {
  constructor(message = 'OAuth token expired or unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

/* -------------------------------------------------------------------------- */
/*                            Storage & Config Helpers                        */
/* -------------------------------------------------------------------------- */

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    return null;
  }
  return null;
}

function getEnvClientId(): string {
  try {
    const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
      .process?.env;
    if (procEnv && typeof procEnv.VITE_GOOGLE_CLIENT_ID === 'string') {
      return procEnv.VITE_GOOGLE_CLIENT_ID.trim();
    }
    const env = (import.meta as { env?: Record<string, string | undefined> }).env;
    const raw = env?.VITE_GOOGLE_CLIENT_ID;
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function getClientId(): string {
  const fromEnv = getEnvClientId();
  if (fromEnv) return fromEnv;
  const storage = getStorage();
  if (!storage) return '';
  try {
    return storage.getItem(CUSTOM_CLIENT_ID_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function setCustomClientId(id: string): void {
  const storage = getStorage();
  if (!storage) return;
  const trimmed = id.trim();
  try {
    if (trimmed) {
      storage.setItem(CUSTOM_CLIENT_ID_KEY, trimmed);
    } else {
      storage.removeItem(CUSTOM_CLIENT_ID_KEY);
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function loadCachedAccount(): CloudAccountInfo | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CLOUD_ACCOUNT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.email !== 'string' || !obj.email) return null;
    const account: CloudAccountInfo = {
      email: obj.email,
      name: typeof obj.name === 'string' && obj.name ? obj.name : obj.email,
    };
    if (typeof obj.picture === 'string' && obj.picture) {
      account.picture = obj.picture;
    }
    return account;
  } catch {
    return null;
  }
}

function saveCachedAccount(account: CloudAccountInfo | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (account) {
      storage.setItem(CLOUD_ACCOUNT_CACHE_KEY, JSON.stringify(account));
    } else {
      storage.removeItem(CLOUD_ACCOUNT_CACHE_KEY);
    }
  } catch {
    // Ignore restricted storage errors.
  }
}

function getGisOAuth2(): GisOAuth2 | null {
  if (typeof window === 'undefined') return null;
  return (window as WindowWithGoogle).google?.accounts?.oauth2 ?? null;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  jsonPayload: string,
  boundary: string,
): string {
  return [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    jsonPayload,
    `--${boundary}--`,
  ].join('\r\n');
}

/* -------------------------------------------------------------------------- */
/*                         GoogleDriveSyncManager                             */
/* -------------------------------------------------------------------------- */

export interface GoogleDriveSyncOptions {
  fetchImpl?: typeof fetch;
  onRemoteSaveApplied?: (save: SaveData) => void;
  clientId?: string;
}

export class GoogleDriveSyncManager {
  public state: CloudSyncState;

  private readonly listeners = new Set<(state: CloudSyncState) => void>();
  private readonly fetchImpl: typeof fetch;
  private readonly onRemoteSaveApplied?: (save: SaveData) => void;
  private clientIdOverride?: string;

  /** Access tokens are intentionally kept in memory only (never stored in localStorage). */
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private fileIdCache: string | null = null;
  private autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight: Promise<SaveData | null> | null = null;
  private sessionEpoch = 0;

  constructor(options: GoogleDriveSyncOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.onRemoteSaveApplied = options.onRemoteSaveApplied;
    this.clientIdOverride = options.clientId;

    const cachedAccount = loadCachedAccount();
    this.state = {
      status: this.isConfigured() ? 'signed_out' : 'unconfigured',
      account: cachedAccount,
      lastSyncedAt: getLastSyncedAt(cachedAccount?.email),
      errorMessage: null,
      conflict: null,
    };
  }

  public getState(): CloudSyncState {
    return { ...this.state };
  }

  public subscribe(fn: (state: CloudSyncState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private resolveClientId(): string {
    if (this.clientIdOverride !== undefined && this.clientIdOverride.trim().length > 0) {
      return this.clientIdOverride.trim();
    }
    return getClientId();
  }

  public isConfigured(): boolean {
    return this.resolveClientId().length > 0;
  }

  public setCustomClientId(clientId: string): void {
    setCustomClientId(clientId);
    this.clientIdOverride = undefined;
    if (!this.hasValidToken()) {
      this.updateState({
        status: this.isConfigured() ? 'signed_out' : 'unconfigured',
        errorMessage: null,
      });
    }
  }

  public isSignedIn(): boolean {
    return this.hasValidToken();
  }

  private hasValidToken(): boolean {
    return this.accessToken !== null && Date.now() < this.tokenExpiresAt - TOKEN_EXPIRY_BUFFER_MS;
  }

  private updateState(patch: Partial<CloudSyncState>): void {
    this.state = { ...this.state, ...patch };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  public cancelAutoSync(): void {
    this.clearAutoSyncTimer();
  }

  /** Transitions cleanly to signed_out if an in-memory access token has expired client-side. */
  public refreshAuthStatus(): void {
    if (this.accessToken !== null && !this.hasValidToken()) {
      this.handleUnauthorized();
    }
  }

  private clearAutoSyncTimer(): void {
    if (this.autoSyncTimer !== null) {
      clearTimeout(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
  }

  private handleUnauthorized(message: string | null = 'Session expired. Please sign in again.'): void {
    this.sessionEpoch += 1;
    this.clearAutoSyncTimer();
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.fileIdCache = null;
    this.syncInFlight = null;
    this.updateState({
      status: this.isConfigured() ? 'signed_out' : 'unconfigured',
      errorMessage: message,
      conflict: null,
    });
  }

  private ensureGisLoaded(): Promise<GisOAuth2> {
    const existing = getGisOAuth2();
    if (existing) return Promise.resolve(existing);

    if (typeof document === 'undefined') {
      return Promise.reject(new Error('Google Identity Services unavailable in this environment.'));
    }

    return new Promise<GisOAuth2>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        const oauth = getGisOAuth2();
        if (err || !oauth) {
          reject(err ?? new Error('Failed to load Google Identity Services.'));
        } else {
          resolve(oauth);
        }
      };

      const timeoutId = setTimeout(() => {
        finish(new Error('Timed out loading Google Identity Services.'));
      }, GIS_LOAD_TIMEOUT_MS);

      let script = document.querySelector<HTMLScriptElement>(
        'script[src*="accounts.google.com/gsi/client"]',
      );

      if (script) {
        script.addEventListener('load', () => finish(), { once: true });
        script.addEventListener(
          'error',
          () => finish(new Error('Failed to load Google Identity Services script.')),
          { once: true },
        );
        // Handle the case where the script finished loading just before listeners attached.
        if (getGisOAuth2()) {
          finish();
        }
        return;
      }

      script = document.createElement('script');
      script.src = GIS_SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.addEventListener('load', () => finish(), { once: true });
      script.addEventListener(
        'error',
        () => finish(new Error('Failed to load Google Identity Services script.')),
        { once: true },
      );
      document.head.appendChild(script);
    });
  }

  private requestAccessToken(
    oauth: GisOAuth2,
    clientId: string,
  ): Promise<{ token: string; expiresAt: number }> {
    return new Promise<{ token: string; expiresAt: number }>((resolve, reject) => {
      try {
        const client = oauth.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPES,
          callback: (resp: GisTokenResponse) => {
            if (resp.error || !resp.access_token) {
              reject(new Error(resp.error_description ?? resp.error ?? 'OAuth authorization failed.'));
              return;
            }
            const parsedExp = Number(resp.expires_in);
            const expiresInSec =
              Number.isFinite(parsedExp) && parsedExp > 0 ? parsedExp : 3600;
            resolve({
              token: resp.access_token,
              expiresAt: Date.now() + expiresInSec * 1000,
            });
          },
          error_callback: (err) => {
            reject(new Error(err.message ?? err.type ?? 'OAuth popup closed or failed.'));
          },
        });
        client.requestAccessToken({ prompt: '' });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async fetchUserInfo(token: string): Promise<CloudAccountInfo | null> {
    try {
      const res = await this.fetchImpl(USERINFO_URL, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) throw new UnauthorizedError();
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, unknown>;
      if (typeof data.email !== 'string' || !data.email) return null;
      const info: CloudAccountInfo = {
        email: data.email,
        name: typeof data.name === 'string' && data.name ? data.name : data.email,
      };
      if (typeof data.picture === 'string' && data.picture) {
        info.picture = data.picture;
      }
      return info;
    } catch (err) {
      if (err instanceof UnauthorizedError) throw err;
      return null;
    }
  }

  public async signIn(localSave: SaveData): Promise<SaveData | null> {
    const clientId = this.resolveClientId();
    if (!clientId) {
      this.updateState({ status: 'unconfigured', errorMessage: null });
      return null;
    }

    const epoch = ++this.sessionEpoch;
    this.updateState({ status: 'syncing', errorMessage: null, conflict: null });
    try {
      const oauth = await this.ensureGisLoaded();
      if (epoch !== this.sessionEpoch) return null;
      const { token, expiresAt } = await this.requestAccessToken(oauth, clientId);
      if (epoch !== this.sessionEpoch) return null;
      this.accessToken = token;
      this.tokenExpiresAt = expiresAt;
      const account = await this.fetchUserInfo(token);
      if (epoch !== this.sessionEpoch) return null;
      if (account) {
        saveCachedAccount(account);
      }
      this.fileIdCache = null;
      this.updateState({
        account: account ?? this.state.account,
        lastSyncedAt: getLastSyncedAt((account ?? this.state.account)?.email),
      });
      return await this.syncNow(localSave);
    } catch (err) {
      if (epoch !== this.sessionEpoch) return null;
      if (err instanceof UnauthorizedError) {
        this.handleUnauthorized(err.message);
        return null;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.updateState({
        status: this.hasValidToken() ? 'error' : 'signed_out',
        errorMessage: message,
      });
      return null;
    }
  }

  public signOut(): void {
    this.sessionEpoch += 1;
    this.clearAutoSyncTimer();
    const token = this.accessToken;
    if (token) {
      try {
        getGisOAuth2()?.revoke(token);
      } catch {
        // Ignore revoke errors during offline sign-out.
      }
    }
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.fileIdCache = null;
    this.syncInFlight = null;
    saveCachedAccount(null);
    this.updateState({
      status: this.isConfigured() ? 'signed_out' : 'unconfigured',
      account: null,
      lastSyncedAt: null,
      errorMessage: null,
      conflict: null,
    });
  }

  private async findRemoteFileId(token: string): Promise<string | null> {
    const query = `name='${CLOUD_FILE_NAME}' and trashed=false`;
    const url = `${DRIVE_FILES_URL}?spaces=appDataFolder&q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime)`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) throw new UnauthorizedError();
    if (!res.ok) {
      throw new Error(`Drive list failed (${res.status})`);
    }
    const payload = (await res.json()) as { files?: Array<{ id?: string }> };
    const firstId = payload.files?.[0]?.id;
    const found = typeof firstId === 'string' && firstId.length > 0 ? firstId : null;
    this.fileIdCache = found;
    return found;
  }

  private async downloadRemoteSave(token: string, fileId: string): Promise<SaveData | null | 'missing'> {
    const url = `${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) throw new UnauthorizedError();
    if (res.status === 404) {
      this.fileIdCache = null;
      return 'missing';
    }
    if (!res.ok) {
      throw new Error(`Drive download failed (${res.status})`);
    }
    const raw = (await res.json()) as unknown;
    return sanitizeSave(raw);
  }

  private async uploadRemoteSave(
    token: string,
    save: SaveData,
    existingFileId: string | null,
  ): Promise<string> {
    const boundary = `nb_sync_${Date.now().toString(36)}`;
    const metadata = existingFileId
      ? { name: CLOUD_FILE_NAME }
      : { name: CLOUD_FILE_NAME, parents: ['appDataFolder'] };
    const body = buildMultipartBody(metadata, JSON.stringify(save), boundary);

    const url = existingFileId
      ? `${DRIVE_UPLOAD_URL}/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime`
      : `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,name,modifiedTime`;

    const res = await this.fetchImpl(url, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
    if (res.status === 401) throw new UnauthorizedError();
    if (res.status === 404 && existingFileId) {
      this.fileIdCache = null;
      return this.uploadRemoteSave(token, save, null);
    }
    if (!res.ok) {
      throw new Error(`Drive upload failed (${res.status})`);
    }
    const payload = (await res.json()) as { id?: string };
    const fileId = typeof payload.id === 'string' && payload.id ? payload.id : existingFileId ?? '';
    this.fileIdCache = fileId || null;
    return fileId;
  }

  public syncNow(localSave: SaveData): Promise<SaveData | null> {
    if (this.syncInFlight) return this.syncInFlight;
    const run = this.performSync(localSave).finally(() => {
      if (this.syncInFlight === run) {
        this.syncInFlight = null;
      }
    });
    this.syncInFlight = run;
    return run;
  }

  private async performSync(localSave: SaveData): Promise<SaveData | null> {
    if (!this.isConfigured()) {
      this.updateState({ status: 'unconfigured', errorMessage: null });
      return null;
    }

    if (!this.hasValidToken() || !this.accessToken) {
      this.handleUnauthorized(this.accessToken ? 'Session expired. Please sign in again.' : null);
      return null;
    }

    const epoch = this.sessionEpoch;
    const token = this.accessToken;
    this.updateState({ status: 'syncing', errorMessage: null, conflict: null });

    try {
      let fileId = await this.findRemoteFileId(token);
      if (epoch !== this.sessionEpoch) return null;
      let remote: SaveData | null = null;

      if (fileId) {
        const downloaded = await this.downloadRemoteSave(token, fileId);
        if (epoch !== this.sessionEpoch) return null;
        if (downloaded === 'missing') {
          fileId = null;
        } else {
          remote = downloaded;
        }
      }

      const email = this.state.account?.email;
      const decision = decideSyncAction(localSave, remote, getLastSyncedAt(email));

      if (decision.action === 'upload') {
        await this.uploadRemoteSave(token, localSave, fileId);
        if (epoch !== this.sessionEpoch) return null;
        const now = Date.now();
        setLastSyncedAt(now, email);
        this.updateState({ status: 'synced', lastSyncedAt: now, errorMessage: null, conflict: null });
        return null;
      }

      if (decision.action === 'download' && remote) {
        if (epoch !== this.sessionEpoch) return null;
        saveGame(remote, { touchTimestamp: false });
        const now = Date.now();
        setLastSyncedAt(now, email);
        this.updateState({ status: 'synced', lastSyncedAt: now, errorMessage: null, conflict: null });
        this.onRemoteSaveApplied?.(remote);
        return remote;
      }

      if (decision.action === 'conflict' && remote) {
        if (epoch !== this.sessionEpoch) return null;
        this.updateState({
          status: 'conflict',
          conflict: {
            local: localSave,
            remote,
            reason: decision.reason ?? 'both_progressed',
          },
          errorMessage: null,
        });
        return null;
      }

      const now = Date.now();
      setLastSyncedAt(now, email);
      this.updateState({ status: 'synced', lastSyncedAt: now, errorMessage: null, conflict: null });
      return null;
    } catch (err) {
      if (epoch !== this.sessionEpoch) return null;
      if (err instanceof UnauthorizedError) {
        this.handleUnauthorized(err.message);
        return null;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.updateState({ status: 'error', errorMessage: message });
      return null;
    }
  }

  public scheduleAutoSync(getLocalSave: () => SaveData, delayMs = 2000): void {
    if (this.state.status === 'conflict') return;
    if (!this.hasValidToken()) {
      if (this.accessToken !== null) {
        this.handleUnauthorized();
      }
      return;
    }
    this.clearAutoSyncTimer();
    this.autoSyncTimer = setTimeout(() => {
      this.autoSyncTimer = null;
      if (this.state.status === 'conflict') return;
      if (!this.hasValidToken()) {
        if (this.accessToken !== null) {
          this.handleUnauthorized();
        }
        return;
      }
      void this.syncNow(getLocalSave());
    }, delayMs);
  }

  public async resolveConflict(choice: 'local' | 'remote'): Promise<SaveData | null> {
    const conflict = this.state.conflict;
    if (!conflict) return null;

    const email = this.state.account?.email;
    if (choice === 'remote') {
      const clonedRemote = sanitizeSave(conflict.remote) ?? conflict.remote;
      saveGame(clonedRemote, { touchTimestamp: false });
      const now = Date.now();
      setLastSyncedAt(now, email);
      this.updateState({
        status: 'synced',
        lastSyncedAt: now,
        conflict: null,
        errorMessage: null,
      });
      this.onRemoteSaveApplied?.(clonedRemote);
      return clonedRemote;
    }

    if (!this.hasValidToken() || !this.accessToken) {
      this.handleUnauthorized('Session expired. Please sign in again.');
      return null;
    }

    const epoch = this.sessionEpoch;
    const token = this.accessToken;
    this.updateState({ status: 'syncing', errorMessage: null });

    try {
      const cloned = sanitizeSave(conflict.local) ?? {
        ...conflict.local,
        bestWaveByTier: { ...conflict.local.bestWaveByTier },
        workshopLevels: { ...conflict.local.workshopLevels },
        settings: { ...conflict.local.settings },
      };
      const localCopy: SaveData = {
        ...cloned,
        updatedAt: Date.now(),
      };
      saveGame(localCopy, { touchTimestamp: false });
      const fileId = this.fileIdCache ?? (await this.findRemoteFileId(token));
      if (epoch !== this.sessionEpoch) return null;
      await this.uploadRemoteSave(token, localCopy, fileId);
      if (epoch !== this.sessionEpoch) return null;
      const now = Date.now();
      setLastSyncedAt(now, email);
      this.updateState({
        status: 'synced',
        lastSyncedAt: now,
        conflict: null,
        errorMessage: null,
      });
      return localCopy;
    } catch (err) {
      if (epoch !== this.sessionEpoch) return null;
      if (err instanceof UnauthorizedError) {
        this.handleUnauthorized(err.message);
        return null;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.updateState({ status: 'error', errorMessage: message, conflict: null });
      return null;
    }
  }
}
