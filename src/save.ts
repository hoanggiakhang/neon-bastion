import {
  IN_RUN_UPGRADES,
  PERK_MAP,
  SKILL_DEFS,
  SKILL_ORDER,
  TIER_DEFS,
  TIER_UNLOCK_WAVE,
  TURRET_DEFS,
  TURRET_SLOT_COUNT,
  WORKSHOP_UPGRADE_MAP,
  WORKSHOP_UPGRADES,
} from './data/config';
import type {
  ActiveRunSnapshot,
  GameSpeed,
  InRunUpgradeKey,
  Language,
  PerkId,
  RunSummary,
  SaveData,
  SavedSkillState,
  SavedTurretSlot,
  SkillType,
  SyncDecision,
  TurretType,
  WorkshopUpgradeKey,
} from './types';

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
    activeRun: null,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampNonNegNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function defaultInRunLevels(): Record<InRunUpgradeKey, number> {
  const levels = {} as Record<InRunUpgradeKey, number>;
  for (const def of IN_RUN_UPGRADES) {
    levels[def.key] = 0;
  }
  return levels;
}

export function sanitizeActiveRun(raw: unknown): ActiveRunSnapshot | null {
  if (!isPlainObject(raw)) return null;

  if (typeof raw.tier !== 'number' || !Number.isFinite(raw.tier)) return null;
  const tier = Math.floor(raw.tier);
  if (tier < 1 || tier > MAX_TIER) return null;

  if (typeof raw.wave !== 'number' || !Number.isFinite(raw.wave)) return null;
  const rawWave = Math.floor(raw.wave);
  if (rawWave < 1) return null;
  const wave = Math.min(100_000, rawWave);

  if (
    !isNonNegFinite(raw.runTime) ||
    !isNonNegFinite(raw.hp) ||
    !isNonNegFinite(raw.cash) ||
    !isNonNegFinite(raw.totalCashEarned) ||
    !isNonNegFinite(raw.coinsEarned) ||
    !isNonNegFinite(raw.rawCoinsEarned) ||
    !isNonNegFinite(raw.kills) ||
    !isNonNegFinite(raw.bossKills) ||
    !isNonNegFinite(raw.savedAt)
  ) {
    return null;
  }

  const gameSpeed: GameSpeed =
    raw.gameSpeed === 1 || raw.gameSpeed === 2 || raw.gameSpeed === 3 ? raw.gameSpeed : 1;

  const coinsEarned = Math.floor(raw.coinsEarned);
  const rawCoinsEarned = Math.max(coinsEarned, raw.rawCoinsEarned);
  const kills = Math.floor(raw.kills);
  const bossKills = Math.floor(raw.bossKills);
  const savedAt = Math.round(raw.savedAt);

  if (!isPlainObject(raw.upgradeLevels)) return null;
  const upgradeLevels = defaultInRunLevels();
  for (const def of IN_RUN_UPGRADES) {
    upgradeLevels[def.key] = clampInt(raw.upgradeLevels[def.key], 0, def.maxLevel, 0);
  }

  if (!isPlainObject(raw.workshopSnapshot)) return null;
  const workshopSnapshot = defaultWorkshopLevels();
  for (const def of WORKSHOP_UPGRADES) {
    workshopSnapshot[def.key] = clampInt(raw.workshopSnapshot[def.key], 0, def.maxLevel, 0);
  }

  const perkStacks: Partial<Record<PerkId, number>> = {};
  if (raw.perkStacks !== undefined) {
    if (!isPlainObject(raw.perkStacks)) return null;
    for (const [k, v] of Object.entries(raw.perkStacks)) {
      if (Object.prototype.hasOwnProperty.call(PERK_MAP, k)) {
        const def = PERK_MAP[k];
        const stacks = clampInt(v, 0, def.maxStacks, 0);
        if (stacks > 0) perkStacks[def.id] = stacks;
      }
    }
  }

  if (!Array.isArray(raw.perkChoiceIds)) return null;
  const perkChoiceIds: PerkId[] = [];
  for (const id of raw.perkChoiceIds) {
    if (
      typeof id === 'string' &&
      Object.prototype.hasOwnProperty.call(PERK_MAP, id) &&
      !perkChoiceIds.includes(id as PerkId)
    ) {
      perkChoiceIds.push(id as PerkId);
      if (perkChoiceIds.length >= 3) break;
    }
  }
  const awaitingPerkChoice =
    typeof raw.awaitingPerkChoice === 'boolean' && raw.awaitingPerkChoice && perkChoiceIds.length > 0;

  if (!Array.isArray(raw.slots) || raw.slots.length !== TURRET_SLOT_COUNT) return null;
  const slots: SavedTurretSlot[] = [];
  for (const entry of raw.slots) {
    if (!isPlainObject(entry)) return null;
    if (entry.turretType === null) {
      slots.push({ turretType: null, level: 0, totalInvested: 0 });
      continue;
    }
    if (
      typeof entry.turretType !== 'string' ||
      !Object.prototype.hasOwnProperty.call(TURRET_DEFS, entry.turretType)
    ) {
      return null;
    }
    const turretType = entry.turretType as TurretType;
    const maxLevel = TURRET_DEFS[turretType].levels.length;
    const level = clampInt(entry.level, 0, maxLevel, 0);
    if (level === 0) {
      slots.push({ turretType: null, level: 0, totalInvested: 0 });
    } else {
      const totalInvested = Math.floor(
        clampNonNegNumber(entry.totalInvested, TURRET_DEFS[turretType].levels[0].cost),
      );
      slots.push({ turretType, level, totalInvested });
    }
  }

  if (!isPlainObject(raw.skills)) return null;
  const skills = {} as Record<SkillType, SavedSkillState>;
  for (const type of SKILL_ORDER) {
    const rawSkill = raw.skills[type];
    const def = SKILL_DEFS[type];
    if (isPlainObject(rawSkill)) {
      skills[type] = {
        cooldownRemaining: Math.min(def.cooldown, clampNonNegNumber(rawSkill.cooldownRemaining, 0)),
        activeRemaining: Math.min(def.duration, clampNonNegNumber(rawSkill.activeRemaining, 0)),
      };
    } else {
      skills[type] = { cooldownRemaining: 0, activeRemaining: 0 };
    }
  }

  const tierUnlockNotified =
    typeof raw.tierUnlockNotified === 'boolean' ? raw.tierUnlockNotified : false;
  const unlockedTierDuringRun =
    typeof raw.unlockedTierDuringRun === 'boolean' &&
    raw.unlockedTierDuringRun &&
    tier < MAX_TIER &&
    wave >= TIER_UNLOCK_WAVE;

  return {
    tier,
    wave,
    runTime: raw.runTime,
    gameSpeed,
    hp: raw.hp,
    cash: raw.cash,
    totalCashEarned: raw.totalCashEarned,
    coinsEarned,
    rawCoinsEarned,
    kills,
    bossKills,
    upgradeLevels,
    workshopSnapshot,
    perkStacks,
    awaitingPerkChoice,
    perkChoiceIds: awaitingPerkChoice ? perkChoiceIds : [],
    slots,
    skills,
    tierUnlockNotified,
    unlockedTierDuringRun,
    savedAt,
  };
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

  const activeRun = sanitizeActiveRun(obj.activeRun);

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
    activeRun,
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
  const activeRunScore = save.activeRun
    ? Math.min(save.activeRun.wave * 10 + save.activeRun.coinsEarned * 0.05, 5000)
    : 0;
  return (
    save.unlockedTier * 10000 +
    bestWaveSum * 100 +
    workshopSum * 50 +
    save.totalRuns * 10 +
    Math.min(save.totalKills, 100000) * 0.1 +
    Math.min(save.coins, 1000000) * 0.01 +
    activeRunScore
  );
}

export function hasMeaningfulProgress(save: SaveData): boolean {
  if (save.activeRun != null) return true;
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
  if (!activeRunMatches(a.activeRun ?? null, b.activeRun ?? null)) {
    return false;
  }
  return true;
}

export function activeRunMatches(
  a: ActiveRunSnapshot | null,
  b: ActiveRunSnapshot | null,
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (
    a.tier !== b.tier ||
    a.wave !== b.wave ||
    a.savedAt !== b.savedAt ||
    a.coinsEarned !== b.coinsEarned ||
    a.awaitingPerkChoice !== b.awaitingPerkChoice ||
    a.kills !== b.kills ||
    a.cash !== b.cash ||
    a.hp !== b.hp ||
    a.perkChoiceIds.length !== b.perkChoiceIds.length
  ) {
    return false;
  }
  for (let i = 0; i < a.perkChoiceIds.length; i += 1) {
    if (a.perkChoiceIds[i] !== b.perkChoiceIds[i]) return false;
  }
  return true;
}

function savesContentMatches(a: SaveData, b: SaveData): boolean {
  return (
    coreProgressMatches(a, b) &&
    a.selectedTier === b.selectedTier &&
    a.settings.lang === b.settings.lang &&
    a.settings.sound === b.settings.sound &&
    a.settings.haptics === b.settings.haptics &&
    activeRunMatches(a.activeRun ?? null, b.activeRun ?? null)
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
    const activeRunsDiverge = !activeRunMatches(local.activeRun ?? null, remote.activeRun ?? null);
    if (
      (knownLastSync === null || knownLastSync <= 0) &&
      Math.abs(local.updatedAt - remote.updatedAt) <= 10 * 60 * 1000 &&
      (Math.abs(localScore - remoteScore) >= 100 || activeRunsDiverge)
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

export function settleActiveRunSnapshot(save: SaveData, snapshot: ActiveRunSnapshot): RunSummary {
  const tier = Math.max(1, Math.min(MAX_TIER, Math.floor(snapshot.tier)));
  const waveReached = Math.max(1, Math.floor(snapshot.wave));
  const kills = Math.max(0, Math.floor(snapshot.kills));
  const bossKills = Math.max(0, Math.floor(snapshot.bossKills));
  const finalCoins = Math.floor(Math.max(0, snapshot.rawCoinsEarned, snapshot.coinsEarned));

  const prevBest = save.bestWaveByTier[tier] ?? 0;
  const isNewBest = waveReached > prevBest;
  if (isNewBest) {
    save.bestWaveByTier[tier] = waveReached;
  }

  const prevUnlocked = save.unlockedTier;
  let unlockedNextTier = false;
  if (tier < TIER_DEFS.length && waveReached >= TIER_UNLOCK_WAVE) {
    if (save.unlockedTier <= tier) {
      save.unlockedTier = tier + 1;
      unlockedNextTier = save.unlockedTier > prevUnlocked;
    } else if (snapshot.unlockedTierDuringRun && save.unlockedTier === tier + 1) {
      unlockedNextTier = true;
    }
  }

  save.coins += finalCoins;
  save.totalKills += kills;
  save.totalRuns += 1;
  save.activeRun = null;
  saveGame(save);

  return {
    tier,
    waveReached,
    kills,
    bossKills,
    cashEarned: Math.round(Math.max(0, snapshot.totalCashEarned)),
    coinsEarned: finalCoins,
    durationSeconds: Math.floor(Math.max(0, snapshot.runTime)),
    isNewBest,
    unlockedNextTier,
  };
}
