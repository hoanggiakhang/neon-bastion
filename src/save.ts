import { TIER_DEFS, WORKSHOP_UPGRADE_MAP, WORKSHOP_UPGRADES } from './data/config';
import type { Language, SaveData, SyncDecision, WorkshopUpgradeKey } from './types';

export const SAVE_KEY = 'neon_bastion_save_v1';
export const CLOUD_META_KEY = 'neon_bastion_cloud_meta_v1';
const EXPORT_PREFIX = 'NB1:';
const SAVE_VERSION = 1;
const MAX_TIER = TIER_DEFS.length;

function defaultWorkshopLevels(): Record<WorkshopUpgradeKey, number> {
  const levels = {} as Record<WorkshopUpgradeKey, number>;
  for (const def of WORKSHOP_UPGRADES) {
    levels[def.key] = 0;
  }
  return levels;
}

export function createDefaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    updatedAt: 0,
    coins: 0,
    unlockedTier: 1,
    selectedTier: 1,
    bestWaveByTier: {},
    totalKills: 0,
    totalRuns: 0,
    workshopLevels: defaultWorkshopLevels(),
    settings: {
      lang: 'vi',
      sound: true,
      haptics: true,
    },
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampNonNegNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

export function sanitizeSave(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const base = createDefaultSave();

  const version = clampInt(obj.version, 1, 999, SAVE_VERSION);
  if (version !== SAVE_VERSION) return null;

  const unlockedTier = clampInt(obj.unlockedTier, 1, MAX_TIER, 1);
  const selectedTier = clampInt(obj.selectedTier, 1, unlockedTier, 1);
  const coins = Math.floor(clampNonNegNumber(obj.coins, 0));
  const totalKills = Math.floor(clampNonNegNumber(obj.totalKills, 0));
  const totalRuns = Math.floor(clampNonNegNumber(obj.totalRuns, 0));
  const updatedAt = Math.round(clampNonNegNumber(obj.updatedAt, 0));

  const bestWaveByTier: Record<number, number> = {};
  if (obj.bestWaveByTier && typeof obj.bestWaveByTier === 'object' && !Array.isArray(obj.bestWaveByTier)) {
    for (const [k, v] of Object.entries(obj.bestWaveByTier as Record<string, unknown>)) {
      const tierNum = Number(k);
      if (Number.isInteger(tierNum) && tierNum >= 1 && tierNum <= MAX_TIER) {
        const w = clampInt(v, 0, 100_000, 0);
        if (w > 0) bestWaveByTier[tierNum] = w;
      }
    }
  }

  const workshopLevels = defaultWorkshopLevels();
  if (obj.workshopLevels && typeof obj.workshopLevels === 'object' && !Array.isArray(obj.workshopLevels)) {
    const rawWs = obj.workshopLevels as Record<string, unknown>;
    for (const def of WORKSHOP_UPGRADES) {
      workshopLevels[def.key] = clampInt(rawWs[def.key], 0, def.maxLevel, 0);
    }
  }

  const rawSettings =
    obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)
      ? (obj.settings as Record<string, unknown>)
      : {};
  const lang: Language = rawSettings.lang === 'en' ? 'en' : 'vi';
  const sound = typeof rawSettings.sound === 'boolean' ? rawSettings.sound : base.settings.sound;
  const haptics = typeof rawSettings.haptics === 'boolean' ? rawSettings.haptics : base.settings.haptics;

  return {
    version: SAVE_VERSION,
    updatedAt,
    coins,
    unlockedTier,
    selectedTier,
    bestWaveByTier,
    totalKills,
    totalRuns,
    workshopLevels,
    settings: { lang, sound, haptics },
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    return null;
  }
  return null;
}

export function loadSave(): SaveData {
  const storage = getStorage();
  if (!storage) return createDefaultSave();
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return createDefaultSave();
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeSave(parsed) ?? createDefaultSave();
  } catch {
    return createDefaultSave();
  }
}

export function saveGame(data: SaveData, options?: { touchTimestamp?: boolean }): void {
  if (options?.touchTimestamp !== false) {
    data.updatedAt = Date.now();
  }
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota or restricted storage errors gracefully.
  }
}

export function resetSave(): SaveData {
  const fresh = createDefaultSave();
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(SAVE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }
  saveGame(fresh, { touchTimestamp: false });
  return fresh;
}

/* -------------------------------------------------------------------------- */
/*                          Cloud Sync Helper Logic                           */
/* -------------------------------------------------------------------------- */

interface CloudMetaStore {
  global?: number;
  byEmail?: Record<string, number>;
}

function normalizeEmail(email?: string): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function readCloudMeta(): CloudMetaStore {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(CLOUD_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as CloudMetaStore;
  } catch {
    return {};
  }
}

export function getLastSyncedAt(email?: string): number | null {
  const meta = readCloudMeta();
  const norm = normalizeEmail(email);
  if (norm && meta.byEmail && typeof meta.byEmail[norm] === 'number' && Number.isFinite(meta.byEmail[norm])) {
    return meta.byEmail[norm];
  }
  if (!norm && typeof meta.global === 'number' && Number.isFinite(meta.global)) {
    return meta.global;
  }
  return null;
}

export function setLastSyncedAt(ts: number, email?: string): void {
  const storage = getStorage();
  if (!storage || !Number.isFinite(ts) || ts < 0) return;
  const meta = readCloudMeta();
  const rounded = Math.round(ts);
  meta.global = rounded;
  const norm = normalizeEmail(email);
  if (norm) {
    if (!meta.byEmail || typeof meta.byEmail !== 'object' || Array.isArray(meta.byEmail)) {
      meta.byEmail = {};
    }
    meta.byEmail[norm] = rounded;
  }
  try {
    storage.setItem(CLOUD_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage write errors.
  }
}

export function computeSaveProgressScore(save: SaveData): number {
  let bestWaveSum = 0;
  for (const val of Object.values(save.bestWaveByTier)) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      bestWaveSum += val;
    }
  }
  let workshopSum = 0;
  for (const def of WORKSHOP_UPGRADES) {
    const lv = save.workshopLevels[def.key] ?? 0;
    if (Number.isFinite(lv) && lv > 0) {
      workshopSum += lv;
    }
  }
  return (
    save.unlockedTier * 10000 +
    bestWaveSum * 100 +
    workshopSum * 50 +
    save.totalRuns * 10 +
    Math.min(save.totalKills, 100000) * 0.1 +
    Math.min(save.coins, 1000000) * 0.01
  );
}

export function hasMeaningfulProgress(save: SaveData): boolean {
  if (save.coins > 0 || save.unlockedTier > 1 || save.totalRuns > 0 || save.totalKills > 0) {
    return true;
  }
  for (const def of WORKSHOP_UPGRADES) {
    if ((save.workshopLevels[def.key] ?? 0) > 0) return true;
  }
  for (const val of Object.values(save.bestWaveByTier)) {
    if (typeof val === 'number' && val > 0) return true;
  }
  return false;
}

function coreProgressMatches(a: SaveData, b: SaveData): boolean {
  if (
    a.coins !== b.coins ||
    a.unlockedTier !== b.unlockedTier ||
    a.totalRuns !== b.totalRuns ||
    a.totalKills !== b.totalKills
  ) {
    return false;
  }
  for (const def of WORKSHOP_UPGRADES) {
    if ((a.workshopLevels[def.key] ?? 0) !== (b.workshopLevels[def.key] ?? 0)) {
      return false;
    }
  }
  const tierKeys = new Set([...Object.keys(a.bestWaveByTier), ...Object.keys(b.bestWaveByTier)]);
  for (const k of tierKeys) {
    const tier = Number(k);
    if ((a.bestWaveByTier[tier] ?? 0) !== (b.bestWaveByTier[tier] ?? 0)) {
      return false;
    }
  }
  return true;
}

function savesContentMatches(a: SaveData, b: SaveData): boolean {
  return (
    coreProgressMatches(a, b) &&
    a.selectedTier === b.selectedTier &&
    a.settings.lang === b.settings.lang &&
    a.settings.sound === b.settings.sound &&
    a.settings.haptics === b.settings.haptics
  );
}

export function decideSyncAction(
  local: SaveData,
  remote: SaveData | null,
  lastSyncedAt?: number | null,
): SyncDecision {
  if (!remote) return { action: 'upload' };

  const knownLastSync = lastSyncedAt === undefined ? getLastSyncedAt() : lastSyncedAt;
  const localHasProgress = hasMeaningfulProgress(local);
  const remoteHasProgress = hasMeaningfulProgress(remote);

  if (!localHasProgress && remoteHasProgress) {
    // If this device previously synced this account and local is now empty (e.g. local reset),
    // ask the user whether to restore Cloud or intentionally overwrite Cloud with the reset save.
    if (knownLastSync !== null && knownLastSync > 0) {
      return { action: 'conflict', reason: 'newer_has_less_progress' };
    }
    return { action: 'download' };
  }
  if (localHasProgress && !remoteHasProgress) return { action: 'upload' };
  if (!localHasProgress && !remoteHasProgress) {
    if (savesContentMatches(local, remote)) return { action: 'noop' };
    if (local.updatedAt === remote.updatedAt) return { action: 'noop' };
    return remote.updatedAt > local.updatedAt ? { action: 'download' } : { action: 'upload' };
  }

  // Identical full save content never needs an upload or download even if updatedAt differs.
  if (savesContentMatches(local, remote)) {
    return { action: 'noop' };
  }

  const progressMatches = coreProgressMatches(local, remote);
  const localScore = computeSaveProgressScore(local);
  const remoteScore = computeSaveProgressScore(remote);

  if (!progressMatches) {
    // Any legacy save lacking a timestamp (updatedAt === 0) cannot be safely ordered against a
    // divergent progressed save without risking silent data loss.
    if (local.updatedAt === 0 || remote.updatedAt === 0) {
      return { action: 'conflict', reason: 'both_progressed' };
    }

    // Guard against a newer save with meaningfully less progress (e.g. accidental reset or stale device overwrite).
    if (local.updatedAt !== remote.updatedAt) {
      const newerIsLocal = local.updatedAt > remote.updatedAt;
      const newerScore = newerIsLocal ? localScore : remoteScore;
      const olderScore = newerIsLocal ? remoteScore : localScore;
      if (newerScore < olderScore * 0.85 && olderScore - newerScore >= 100) {
        return { action: 'conflict', reason: 'newer_has_less_progress' };
      }
    }

    // Both sides changed since the last known sync point.
    if (
      knownLastSync !== null &&
      knownLastSync > 0 &&
      local.updatedAt > knownLastSync &&
      remote.updatedAt > knownLastSync
    ) {
      return { action: 'conflict', reason: 'both_progressed' };
    }

    // Without a prior sync baseline, two meaningfully divergent saves updated within 10 minutes warrant user choice.
    if (
      (knownLastSync === null || knownLastSync <= 0) &&
      Math.abs(local.updatedAt - remote.updatedAt) <= 10 * 60 * 1000 &&
      Math.abs(localScore - remoteScore) >= 100
    ) {
      return { action: 'conflict', reason: 'both_progressed' };
    }
  }

  return remote.updatedAt > local.updatedAt ? { action: 'download' } : { action: 'upload' };
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function exportSaveString(data: SaveData): string {
  const sanitized = sanitizeSave(data) ?? createDefaultSave();
  const json = JSON.stringify(sanitized);
  return `${EXPORT_PREFIX}${utf8ToBase64(json)}`;
}

export function importSaveString(code: string): SaveData | null {
  if (typeof code !== 'string') return null;
  const trimmed = code.trim();
  if (!trimmed.startsWith(EXPORT_PREFIX)) return null;
  const payload = trimmed.slice(EXPORT_PREFIX.length);
  if (!payload) return null;
  try {
    const json = base64ToUtf8(payload);
    const parsed = JSON.parse(json) as unknown;
    return sanitizeSave(parsed);
  } catch {
    return null;
  }
}

export function getWorkshopCost(key: WorkshopUpgradeKey, level: number): number {
  const def = WORKSHOP_UPGRADE_MAP[key];
  if (!def || level >= def.maxLevel) return Infinity;
  const safeLv = Math.max(0, Math.floor(level));
  return Math.round(def.baseCost * Math.pow(def.costGrowth, safeLv));
}

export function purchaseWorkshopUpgrade(save: SaveData, key: WorkshopUpgradeKey): boolean {
  const def = WORKSHOP_UPGRADE_MAP[key];
  if (!def) return false;
  const current = save.workshopLevels[key] ?? 0;
  if (current >= def.maxLevel) return false;
  const cost = getWorkshopCost(key, current);
  if (!Number.isFinite(cost) || save.coins < cost) return false;
  save.coins -= cost;
  save.workshopLevels[key] = current + 1;
  saveGame(save);
  return true;
}
