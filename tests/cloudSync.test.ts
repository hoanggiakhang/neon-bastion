import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOUD_FILE_NAME,
  CUSTOM_CLIENT_ID_KEY,
  GoogleDriveSyncManager,
} from '../src/cloudSync';
import { GameEngine } from '../src/engine/GameEngine';
import { getTranslationKeys, t } from '../src/i18n';
import {
  SAVE_KEY,
  computeSaveProgressScore,
  createDefaultSave,
  decideSyncAction,
  getLastSyncedAt,
  hasMeaningfulProgress,
  loadSave,
  resetSave,
  sanitizeSave,
  saveGame,
} from '../src/save';
import type { SaveData } from '../src/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeProgressedSave(overrides: Partial<SaveData> = {}): SaveData {
  const base = createDefaultSave();
  return {
    ...base,
    updatedAt: 1_700_000_000_000,
    coins: 500,
    unlockedTier: 2,
    selectedTier: 2,
    bestWaveByTier: { 1: 30, 2: 12 },
    totalKills: 450,
    totalRuns: 5,
    workshopLevels: {
      ...base.workshopLevels,
      ws_damage: 4,
      ws_maxHp: 3,
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installMockGis(token = 'mock-access-token', expiresIn = 3600): {
  revoke: ReturnType<typeof vi.fn>;
  requestAccessToken: ReturnType<typeof vi.fn>;
} {
  const revoke = vi.fn();
  const requestAccessToken = vi.fn();
  const oauth2 = {
    initTokenClient: vi.fn((config: { callback: (resp: Record<string, unknown>) => void }) => {
      return {
        requestAccessToken: () => {
          requestAccessToken();
          config.callback({
            access_token: token,
            expires_in: expiresIn,
          });
        },
      };
    }),
    revoke,
  };

  vi.stubGlobal('window', {
    google: {
      accounts: {
        oauth2,
      },
    },
  });

  return { revoke, requestAccessToken };
}

describe('save.ts cloud helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults updatedAt to 0 on new saves', () => {
    const save = createDefaultSave();
    expect(save.updatedAt).toBe(0);
  });

  it('keeps backward compatibility with legacy saves missing updatedAt', () => {
    const legacy = {
      version: 1,
      coins: 123,
      unlockedTier: 2,
      selectedTier: 1,
      bestWaveByTier: { 1: 25 },
      totalKills: 99,
      totalRuns: 2,
      workshopLevels: { ws_damage: 1 },
      settings: { lang: 'en', sound: false, haptics: true },
    };

    const sanitized = sanitizeSave(legacy);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.updatedAt).toBe(0);
    expect(sanitized!.coins).toBe(123);
    expect(sanitized!.settings.lang).toBe('en');

    const badTs = sanitizeSave({ ...legacy, updatedAt: -500 });
    expect(badTs!.updatedAt).toBe(0);

    const nanTs = sanitizeSave({ ...legacy, updatedAt: Number.NaN });
    expect(nanTs!.updatedAt).toBe(0);
  });

  it('preserves cloud timestamp when saveGame is called with touchTimestamp: false', () => {
    const cloudTs = 1_710_123_456_789;
    const remote = makeProgressedSave({ updatedAt: cloudTs });

    saveGame(remote, { touchTimestamp: false });
    expect(remote.updatedAt).toBe(cloudTs);
    expect(loadSave().updatedAt).toBe(cloudTs);

    const raw = JSON.parse(localStorage.getItem(SAVE_KEY)!) as SaveData;
    expect(raw.updatedAt).toBe(cloudTs);

    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_720_000_000_000);
    saveGame(remote);
    expect(remote.updatedAt).toBe(1_720_000_000_000);
    expect(loadSave().updatedAt).toBe(1_720_000_000_000);
    nowSpy.mockRestore();
  });

  it('computes progress scores monotonically and detects meaningful progress', () => {
    const empty = createDefaultSave();
    expect(hasMeaningfulProgress(empty)).toBe(false);

    const withCoins = createDefaultSave();
    withCoins.coins = 10;
    expect(hasMeaningfulProgress(withCoins)).toBe(true);

    const withWorkshop = createDefaultSave();
    withWorkshop.workshopLevels.ws_damage = 1;
    expect(hasMeaningfulProgress(withWorkshop)).toBe(true);

    const withWave = createDefaultSave();
    withWave.bestWaveByTier = { 1: 3 };
    expect(hasMeaningfulProgress(withWave)).toBe(true);

    const low = makeProgressedSave({ unlockedTier: 1, bestWaveByTier: { 1: 10 }, coins: 100 });
    const high = makeProgressedSave({ unlockedTier: 2, bestWaveByTier: { 1: 30, 2: 5 }, coins: 100 });
    expect(computeSaveProgressScore(high)).toBeGreaterThan(computeSaveProgressScore(low));
  });
});

describe('decideSyncAction', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploads when remote is null', () => {
    const local = makeProgressedSave();
    expect(decideSyncAction(local, null, null)).toEqual({ action: 'upload' });
  });

  it('downloads when local is empty and remote has progress', () => {
    const local = createDefaultSave();
    const remote = makeProgressedSave();
    expect(decideSyncAction(local, remote, null)).toEqual({ action: 'download' });
  });

  it('uploads when local has progress and remote is empty', () => {
    const local = makeProgressedSave();
    const remote = createDefaultSave();
    expect(decideSyncAction(local, remote, null)).toEqual({ action: 'upload' });
  });

  it('noops when both saves are empty or identical', () => {
    expect(decideSyncAction(createDefaultSave(), createDefaultSave(), null)).toEqual({
      action: 'noop',
    });

    const local = makeProgressedSave({ updatedAt: 1_700_000_000_000 });
    const remote = makeProgressedSave({ updatedAt: 1_700_000_000_800 });
    expect(decideSyncAction(local, remote, 1_700_000_000_000)).toEqual({ action: 'noop' });
  });

  it('flags conflict when newer save has meaningfully less progress', () => {
    const olderRich = makeProgressedSave({
      updatedAt: 1_700_000_000_000,
      unlockedTier: 3,
      bestWaveByTier: { 1: 35, 2: 30, 3: 15 },
      coins: 5000,
    });
    const newerPoor = makeProgressedSave({
      updatedAt: 1_700_000_060_000,
      unlockedTier: 1,
      bestWaveByTier: { 1: 5 },
      coins: 25,
    });

    expect(decideSyncAction(newerPoor, olderRich, 1_699_999_000_000)).toEqual({
      action: 'conflict',
      reason: 'newer_has_less_progress',
    });
    expect(decideSyncAction(olderRich, newerPoor, 1_699_999_000_000)).toEqual({
      action: 'conflict',
      reason: 'newer_has_less_progress',
    });
  });

  it('flags conflict when both sides progressed independently', () => {
    const syncPoint = 1_700_000_000_000;
    const local = makeProgressedSave({
      updatedAt: syncPoint + 10_000,
      coins: 600,
    });
    const remote = makeProgressedSave({
      updatedAt: syncPoint + 20_000,
      coins: 750,
    });

    expect(decideSyncAction(local, remote, syncPoint)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
  });

  it('flags conflict for divergent legacy saves without timestamps', () => {
    const local = makeProgressedSave({ updatedAt: 0, coins: 100 });
    const remote = makeProgressedSave({ updatedAt: 0, coins: 200 });
    expect(decideSyncAction(local, remote, null)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
  });

  it('downloads or uploads cleanly when only one side progressed since last sync', () => {
    const syncPoint = 1_700_000_000_000;
    const olderLocal = makeProgressedSave({
      updatedAt: syncPoint - 5_000,
      coins: 500,
      bestWaveByTier: { 1: 30, 2: 12 },
    });
    const newerRemote = makeProgressedSave({
      updatedAt: syncPoint + 60_000,
      coins: 900,
      bestWaveByTier: { 1: 30, 2: 18 },
    });

    expect(decideSyncAction(olderLocal, newerRemote, syncPoint)).toEqual({ action: 'download' });
    expect(decideSyncAction(newerRemote, olderLocal, syncPoint)).toEqual({ action: 'upload' });
  });

  it('noops when saves have identical content despite large updatedAt skew', () => {
    const local = makeProgressedSave({ updatedAt: 1_700_000_000_000 });
    const remote = makeProgressedSave({ updatedAt: 1_700_000_120_000 });
    expect(decideSyncAction(local, remote, 1_700_000_000_000)).toEqual({ action: 'noop' });
    expect(decideSyncAction(remote, local, 1_700_000_000_000)).toEqual({ action: 'noop' });
  });

  it('syncs settings-only changes even within 1500ms of last sync', () => {
    const remote = makeProgressedSave({
      updatedAt: 1_700_000_000_000,
      settings: { lang: 'vi', sound: true, haptics: true },
    });
    const local = makeProgressedSave({
      updatedAt: 1_700_000_000_400,
      settings: { lang: 'en', sound: false, haptics: true },
    });
    expect(decideSyncAction(local, remote, 1_700_000_000_000)).toEqual({ action: 'upload' });
  });

  it('flags conflict when one side is a legacy save (updatedAt: 0) with differing progress', () => {
    const legacyLocal = makeProgressedSave({
      updatedAt: 0,
      bestWaveByTier: { 1: 30, 2: 15 },
      coins: 550,
    });
    const timestampedRemote = makeProgressedSave({
      updatedAt: 1_700_000_000_000,
      bestWaveByTier: { 1: 30, 2: 10 },
      coins: 300,
    });
    expect(decideSyncAction(legacyLocal, timestampedRemote, null)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
    expect(decideSyncAction(timestampedRemote, legacyLocal, null)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
  });

  it('flags conflict when local save is reset on an already-synced device', () => {
    const resetLocal = resetSave();
    const remote = makeProgressedSave({ updatedAt: 1_700_000_000_000 });
    // Fresh device (no prior sync) downloads cleanly
    expect(decideSyncAction(resetLocal, remote, null)).toEqual({ action: 'download' });
    // Already-synced device asks user via conflict modal
    expect(decideSyncAction(resetLocal, remote, 1_700_000_000_000)).toEqual({
      action: 'conflict',
      reason: 'newer_has_less_progress',
    });
  });
});

describe('GoogleDriveSyncManager', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('flips from unconfigured to signed_out when custom client ID is configured', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    try {
      const manager = new GoogleDriveSyncManager({ fetchImpl: vi.fn() as typeof fetch });
      expect(manager.getState().status).toBe('unconfigured');

      manager.setCustomClientId('12345.apps.googleusercontent.com');
      expect(localStorage.getItem(CUSTOM_CLIENT_ID_KEY)).toBe('12345.apps.googleusercontent.com');
      expect(manager.getState().status).toBe('signed_out');

      manager.setCustomClientId('   ');
      expect(manager.getState().status).toBe('unconfigured');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('signs in, fetches userinfo, and uploads a new save via multipart POST to appDataFolder', async () => {
    installMockGis('token-abc', 3600);
    const localSave = makeProgressedSave({ updatedAt: 1_700_000_000_000 });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer token-abc');
        return jsonResponse({
          email: 'pilot@neonbastion.test',
          name: 'Neon Pilot',
          picture: 'https://example.com/avatar.png',
        });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return jsonResponse({ files: [] });
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        expect(init?.method).toBe('POST');
        const body = String(init?.body ?? '');
        expect(body).toContain(CLOUD_FILE_NAME);
        expect(body).toContain('appDataFolder');
        expect(body).toContain('"coins":500');
        return jsonResponse({ id: 'file-new-1' });
      }
      return jsonResponse({ error: 'unexpected' }, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-1.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await manager.signIn(localSave);
    expect(result).toBeNull();
    expect(manager.isSignedIn()).toBe(true);
    expect(manager.getState().status).toBe('synced');
    expect(manager.getState().account?.email).toBe('pilot@neonbastion.test');
    expect(getLastSyncedAt('pilot@neonbastion.test')).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('downloads newer remote save, preserves timestamp, and invokes onRemoteSaveApplied', async () => {
    installMockGis('token-down', 3600);
    const baseSave = makeProgressedSave({ updatedAt: 1_700_000_000_000, coins: 400 });
    const remoteTs = 1_700_005_000_000;
    const remoteSave = makeProgressedSave({
      updatedAt: remoteTs,
      coins: 1200,
      unlockedTier: 3,
      selectedTier: 3,
      bestWaveByTier: { 1: 30, 2: 26, 3: 8 },
    });

    const onRemoteSaveApplied = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'player@test.com', name: 'Player' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return jsonResponse({ files: [{ id: 'drive-file-42' }] });
      }
      if (url.includes('/drive/v3/files/drive-file-42?alt=media')) {
        return jsonResponse(remoteSave);
      }
      return jsonResponse({}, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-2.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onRemoteSaveApplied,
    });

    const applied = await manager.signIn(baseSave);
    expect(applied).not.toBeNull();
    expect(applied!.coins).toBe(1200);
    expect(applied!.updatedAt).toBe(remoteTs);
    expect(onRemoteSaveApplied).toHaveBeenCalledTimes(1);
    expect(onRemoteSaveApplied.mock.calls[0][0].updatedAt).toBe(remoteTs);
    expect(loadSave().updatedAt).toBe(remoteTs);
    expect(loadSave().coins).toBe(1200);
    expect(manager.getState().status).toBe('synced');
  });

  it('detects conflict and resolves both local (PATCH) and remote choices cleanly', async () => {
    installMockGis('token-conflict', 3600);
    const syncPoint = 1_700_000_000_000;
    const localSave = makeProgressedSave({
      updatedAt: syncPoint + 50_000,
      unlockedTier: 1,
      bestWaveByTier: { 1: 6 },
      coins: 100,
    });
    const remoteSave = makeProgressedSave({
      updatedAt: syncPoint + 10_000,
      unlockedTier: 3,
      bestWaveByTier: { 1: 30, 2: 28, 3: 10 },
      coins: 4500,
    });

    const patchedBodies: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'conflict@test.com', name: 'Conflict Tester' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return jsonResponse({ files: [{ id: 'existing-file-99' }] });
      }
      if (url.includes('/drive/v3/files/existing-file-99?alt=media')) {
        return jsonResponse(remoteSave);
      }
      if (url.includes('/upload/drive/v3/files/existing-file-99?uploadType=multipart')) {
        expect(init?.method).toBe('PATCH');
        patchedBodies.push(String(init?.body ?? ''));
        return jsonResponse({ id: 'existing-file-99' });
      }
      return jsonResponse({}, 500);
    });

    const onRemoteSaveApplied = vi.fn();
    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-3.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
      onRemoteSaveApplied,
    });

    // Sign in triggers conflict detection
    await manager.signIn(localSave);
    expect(manager.getState().status).toBe('conflict');
    expect(manager.getState().conflict?.reason).toBe('newer_has_less_progress');

    // Resolve choosing local -> PATCHes existing fileId
    const resolvedLocal = await manager.resolveConflict('local');
    expect(resolvedLocal).not.toBeNull();
    expect(patchedBodies).toHaveLength(1);
    expect(patchedBodies[0]).toContain('"coins":100');
    expect(manager.getState().status).toBe('synced');
    expect(manager.getState().conflict).toBeNull();

    // Trigger conflict again and resolve choosing remote
    await manager.syncNow(localSave);
    expect(manager.getState().status).toBe('conflict');

    const resolvedRemote = await manager.resolveConflict('remote');
    expect(resolvedRemote).not.toBeNull();
    expect(resolvedRemote!.coins).toBe(4500);
    expect(resolvedRemote!.updatedAt).toBe(remoteSave.updatedAt);
    expect(loadSave().coins).toBe(4500);
    expect(loadSave().updatedAt).toBe(remoteSave.updatedAt);
    expect(onRemoteSaveApplied).toHaveBeenCalledTimes(1);
    expect(manager.getState().status).toBe('synced');
    expect(manager.getState().conflict).toBeNull();
  });

  it('clears access token and transitions to signed_out on HTTP 401', async () => {
    installMockGis('token-expiring', 3600);
    let failWith401 = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'expire@test.com', name: 'Expire Tester' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        if (failWith401) {
          return jsonResponse({ error: { message: 'Invalid Credentials' } }, 401);
        }
        return jsonResponse({ files: [] });
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        return jsonResponse({ id: 'file-expire-1' });
      }
      return jsonResponse({}, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-4.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const local = makeProgressedSave();
    await manager.signIn(local);
    expect(manager.isSignedIn()).toBe(true);
    expect(manager.getState().status).toBe('synced');

    failWith401 = true;
    await manager.syncNow(local);

    expect(manager.isSignedIn()).toBe(false);
    expect(manager.getState().status).toBe('signed_out');
    expect(manager.getState().errorMessage).toBeTruthy();
    expect(manager.getState().conflict).toBeNull();
  });

  it('never persists OAuth access tokens in localStorage across full lifecycle', async () => {
    const secretToken = 'ya29.super-secret-oauth-token-value';
    installMockGis(secretToken, 3600);
    const local = makeProgressedSave();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'secure@test.com', name: 'Secure Pilot' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return jsonResponse({ files: [] });
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        return jsonResponse({ id: 'file-sec-1' });
      }
      return jsonResponse({}, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-sec.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await manager.signIn(local);
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      const val = localStorage.getItem(key) ?? '';
      expect(val).not.toContain(secretToken);
      expect(key.toLowerCase()).not.toContain('token');
    }

    manager.signOut();
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      expect(localStorage.getItem(key) ?? '').not.toContain(secretToken);
    }
  });

  it('handles client-side token expiry cleanly in scheduleAutoSync without spamming errors or losing local data', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      installMockGis('token-short', 60);

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('oauth2/v3/userinfo')) {
          return jsonResponse({ email: 'short@test.com', name: 'Short Token' });
        }
        if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
          return jsonResponse({ files: [] });
        }
        if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
          return jsonResponse({ id: 'file-short-1' });
        }
        return jsonResponse({}, 500);
      });

      const manager = new GoogleDriveSyncManager({
        clientId: 'client-id-5.apps.googleusercontent.com',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      const local = makeProgressedSave({ coins: 777 });
      saveGame(local);
      await manager.signIn(local);
      expect(manager.getState().status).toBe('synced');

      // Advance past token expiry (60s)
      vi.advanceTimersByTime(65_000);

      const listener = vi.fn();
      manager.subscribe(listener);

      // First scheduleAutoSync transitions cleanly once to signed_out
      manager.scheduleAutoSync(() => local, 500);
      expect(manager.getState().status).toBe('signed_out');
      expect(manager.isSignedIn()).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);

      // Subsequent scheduleAutoSync calls are silent no-ops (no listener/error spam)
      manager.scheduleAutoSync(() => local, 500);
      manager.scheduleAutoSync(() => local, 500);
      vi.advanceTimersByTime(2000);
      expect(listener).toHaveBeenCalledTimes(1);

      // Local save remains completely intact
      expect(loadSave().coins).toBe(777);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not set session-expired error when syncNow is called while never signed in', async () => {
    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-6.apps.googleusercontent.com',
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    await manager.syncNow(makeProgressedSave());
    expect(manager.getState().status).toBe('signed_out');
    expect(manager.getState().errorMessage).toBeNull();
  });

  it('ignores in-flight sync completion after signOut so stale remote data cannot overwrite local state', async () => {
    installMockGis('token-race', 3600);
    let resolveList!: (res: Response) => void;
    let listCallCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'race@test.com', name: 'Race Tester' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        listCallCount += 1;
        if (listCallCount === 1) {
          return jsonResponse({ files: [] });
        }
        return await new Promise<Response>((resolve) => {
          resolveList = resolve;
        });
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        return jsonResponse({ id: 'file-race-1' });
      }
      return jsonResponse({}, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-7.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const local = makeProgressedSave();
    await manager.signIn(local);

    const pendingSync = manager.syncNow(local);
    await Promise.resolve();
    manager.signOut();
    expect(manager.getState().status).toBe('signed_out');

    // Finish the orphaned Drive request after signOut
    resolveList(jsonResponse({ files: [] }));
    await pendingSync;

    expect(manager.getState().status).toBe('signed_out');
    expect(manager.getState().account).toBeNull();
  });

  it('falls back to POST if PATCH fails with 404 on a stale cached fileId during resolveConflict', async () => {
    installMockGis('token-404', 3600);
    const localSave = makeProgressedSave({
      updatedAt: 1_700_000_050_000,
      unlockedTier: 1,
      bestWaveByTier: { 1: 4 },
      coins: 50,
    });
    const remoteSave = makeProgressedSave({
      updatedAt: 1_700_000_010_000,
      unlockedTier: 3,
      bestWaveByTier: { 1: 30, 2: 20, 3: 5 },
      coins: 3000,
    });

    const uploadMethods: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'stale@test.com', name: 'Stale Cache' });
      }
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return jsonResponse({ files: [{ id: 'stale-file-id' }] });
      }
      if (url.includes('/drive/v3/files/stale-file-id?alt=media')) {
        return jsonResponse(remoteSave);
      }
      if (url.includes('/upload/drive/v3/files/stale-file-id?uploadType=multipart')) {
        uploadMethods.push(init?.method ?? '');
        return jsonResponse({ error: { message: 'File not found' } }, 404);
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart')) {
        uploadMethods.push(init?.method ?? '');
        return jsonResponse({ id: 'recreated-file-id' });
      }
      return jsonResponse({}, 500);
    });

    const manager = new GoogleDriveSyncManager({
      clientId: 'client-id-8.apps.googleusercontent.com',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await manager.signIn(localSave);
    expect(manager.getState().status).toBe('conflict');

    const resolved = await manager.resolveConflict('local');
    expect(resolved).not.toBeNull();
    expect(uploadMethods).toEqual(['PATCH', 'POST']);
    expect(manager.getState().status).toBe('synced');
    expect(manager.getState().conflict).toBeNull();
    expect(getLastSyncedAt('stale@test.com')).toBeGreaterThan(0);
  });
});

describe('Mid-battle sync safety & i18n parity', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves active battle state while committing run rewards to synced save after mid-battle remote apply', () => {
    const initialSave = makeProgressedSave({ coins: 100, totalRuns: 2, totalKills: 50 });
    const remoteSave = makeProgressedSave({
      updatedAt: 1_700_005_000_000,
      coins: 2000,
      unlockedTier: 3,
      totalRuns: 10,
      totalKills: 900,
      workshopLevels: {
        ...initialSave.workshopLevels,
        ws_damage: 10,
        ws_maxHp: 10,
      },
    });

    const onGameOver = vi.fn();
    const engine = new GameEngine(undefined, { onGameOver });
    engine.startRun(1, initialSave);
    const startMaxHp = engine.maxHp;
    const startDamage = engine.fortressStats.damage;
    engine.kills = 15;

    // Simulate mid-battle remote save downloaded and re-bound
    engine.setActiveSave(remoteSave);

    // Active run stats must NOT be mutated inconsistently mid-battle
    expect(engine.maxHp).toBe(startMaxHp);
    expect(engine.fortressStats.damage).toBe(startDamage);

    // Trigger natural fortress death so GameEngine commits internally via this.activeSave
    engine.hp = 1;
    engine.enemies.push({
      id: 9999,
      type: 'basic',
      x: 10,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 9999,
      maxHp: 9999,
      shield: 0,
      maxShield: 0,
      speed: 100,
      damage: 500,
      cashReward: 1,
      coinReward: 0,
      attackCooldown: 0,
      slowTimer: 0,
      slowFactor: 0,
      stunTimer: 0,
      knockbackResist: 1,
      color: '#ff4d6d',
      hitFlash: 0,
    });
    engine.update(0.05);

    expect(onGameOver).toHaveBeenCalledTimes(1);
    expect(initialSave.totalRuns).toBe(2); // Old pre-sync save untouched
    const persisted = loadSave();
    expect(persisted.coins).toBeGreaterThanOrEqual(2000);
    expect(persisted.unlockedTier).toBe(3);
    expect(persisted.totalRuns).toBe(11);
    expect(persisted.totalKills).toBe(915);
    expect(persisted.workshopLevels.ws_damage).toBe(10);
  });

  it('maintains exact vi/en translation key and placeholder parity for all keys including cloud.*', () => {
    const viKeys = getTranslationKeys('vi');
    const enKeys = getTranslationKeys('en');
    expect(viKeys).toEqual(enKeys);

    const cloudKeys = viKeys.filter((k) => k.startsWith('cloud.'));
    expect(cloudKeys.length).toBeGreaterThanOrEqual(30);

    const placeholderRegex = /\{[a-zA-Z0-9_]+\}/g;
    for (const key of viKeys) {
      const viPlaceholders = (t('vi', key).match(placeholderRegex) ?? []).sort();
      const enPlaceholders = (t('en', key).match(placeholderRegex) ?? []).sort();
      expect(viPlaceholders, `Placeholder mismatch for key "${key}"`).toEqual(enPlaceholders);
    }
  });
});
