import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IN_RUN_UPGRADES,
  PERK_MAP,
  SKILL_DEFS,
  SKILL_ORDER,
  TIER_DEFS,
  TIER_UNLOCK_WAVE,
  TURRET_DEFS,
  TURRET_SLOT_COUNT,
  WORKSHOP_UPGRADES,
} from '../src/data/config';
import { GameEngine } from '../src/engine/GameEngine';
import { t } from '../src/i18n';
import {
  createDefaultSave,
  decideSyncAction,
  hasMeaningfulProgress,
  loadSave,
  purchaseWorkshopUpgrade,
  sanitizeActiveRun,
  sanitizeSave,
  saveGame,
  settleActiveRunSnapshot,
} from '../src/save';
import type {
  ActiveRunSnapshot,
  InRunUpgradeKey,
  SaveData,
  SavedSkillState,
  SavedTurretSlot,
  SkillType,
  WorkshopUpgradeKey,
} from '../src/types';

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

function makeEmptyUpgradeLevels(): Record<InRunUpgradeKey, number> {
  const levels = {} as Record<InRunUpgradeKey, number>;
  for (const def of IN_RUN_UPGRADES) {
    levels[def.key] = 0;
  }
  return levels;
}

function makeEmptyWorkshopLevels(): Record<WorkshopUpgradeKey, number> {
  const levels = {} as Record<WorkshopUpgradeKey, number>;
  for (const def of WORKSHOP_UPGRADES) {
    levels[def.key] = 0;
  }
  return levels;
}

function makeEmptySlots(): SavedTurretSlot[] {
  return Array.from({ length: TURRET_SLOT_COUNT }, () => ({
    turretType: null,
    level: 0,
    totalInvested: 0,
  }));
}

function makeDefaultSkills(): Record<SkillType, SavedSkillState> {
  const skills = {} as Record<SkillType, SavedSkillState>;
  for (const type of SKILL_ORDER) {
    skills[type] = { cooldownRemaining: 0, activeRemaining: 0 };
  }
  return skills;
}

function makeValidSnapshot(overrides: Partial<ActiveRunSnapshot> = {}): ActiveRunSnapshot {
  const slots = makeEmptySlots();
  slots[0] = { turretType: 'pulse', level: 2, totalInvested: 120 };
  slots[3] = { turretType: 'tesla', level: 1, totalInvested: 95 };

  const upgradeLevels = makeEmptyUpgradeLevels();
  upgradeLevels.damage = 5;
  upgradeLevels.orbs = 1;
  upgradeLevels.maxHp = 4;

  const workshopSnapshot = makeEmptyWorkshopLevels();
  workshopSnapshot.ws_damage = 2;
  workshopSnapshot.ws_maxHp = 1;
  workshopSnapshot.ws_orbs = 1;

  const skills = makeDefaultSkills();
  skills.emp = { cooldownRemaining: 4.5, activeRemaining: 0 };
  skills.overdrive = { cooldownRemaining: 10, activeRemaining: 2.5 };

  return {
    tier: 1,
    wave: 8,
    runTime: 125.4,
    gameSpeed: 2,
    hp: 210,
    cash: 340,
    totalCashEarned: 1280,
    coinsEarned: 42,
    rawCoinsEarned: 42.7,
    kills: 96,
    bossKills: 0,
    upgradeLevels,
    workshopSnapshot,
    perkStacks: { overcharge: 1, orbital_array: 1 },
    awaitingPerkChoice: false,
    perkChoiceIds: [],
    slots,
    skills,
    tierUnlockNotified: false,
    unlockedTierDuringRun: false,
    savedAt: 1_700_000_123_456,
    ...overrides,
  };
}

describe('sanitizeActiveRun', () => {
  it('round-trips a valid snapshot cleanly', () => {
    const snap = makeValidSnapshot();
    const result = sanitizeActiveRun(snap);
    expect(result).toEqual(snap);
  });

  it('returns null for corrupt or invalid inputs', () => {
    expect(sanitizeActiveRun(null)).toBeNull();
    expect(sanitizeActiveRun(undefined)).toBeNull();
    expect(sanitizeActiveRun('bad')).toBeNull();
    expect(sanitizeActiveRun(42)).toBeNull();
    expect(sanitizeActiveRun([])).toBeNull();

    const base = makeValidSnapshot();
    expect(sanitizeActiveRun({ ...base, tier: 0 })).toBeNull();
    expect(sanitizeActiveRun({ ...base, tier: 99 })).toBeNull();
    expect(sanitizeActiveRun({ ...base, wave: 0 })).toBeNull();
    expect(sanitizeActiveRun({ ...base, hp: -5 })).toBeNull();
    expect(sanitizeActiveRun({ ...base, cash: Number.NaN })).toBeNull();
    expect(sanitizeActiveRun({ ...base, savedAt: -1 })).toBeNull();
    expect(sanitizeActiveRun({ ...base, upgradeLevels: null })).toBeNull();
    expect(sanitizeActiveRun({ ...base, workshopSnapshot: [] })).toBeNull();
    expect(sanitizeActiveRun({ ...base, perkChoiceIds: 'not-an-array' })).toBeNull();
    expect(sanitizeActiveRun({ ...base, slots: makeEmptySlots().slice(0, 2) })).toBeNull();
    expect(sanitizeActiveRun({ ...base, skills: null })).toBeNull();

    const badTurretSlots = makeEmptySlots();
    badTurretSlots[0] = {
      turretType: 'plasma_cannon' as unknown as SavedTurretSlot['turretType'],
      level: 1,
      totalInvested: 50,
    };
    expect(sanitizeActiveRun({ ...base, slots: badTurretSlots })).toBeNull();
  });

  it('clamps out-of-range levels, wave, skills, speed, and slot values', () => {
    const damageDef = IN_RUN_UPGRADES.find((d) => d.key === 'damage')!;
    const wsDamageDef = WORKSHOP_UPGRADES.find((d) => d.key === 'ws_damage')!;
    const pulseMaxLv = TURRET_DEFS.pulse.levels.length;

    const slots = makeEmptySlots();
    slots[0] = { turretType: 'pulse', level: 999, totalInvested: -10 };
    slots[1] = { turretType: 'cryo', level: 0, totalInvested: 50 };

    const upgradeLevels = makeEmptyUpgradeLevels();
    upgradeLevels.damage = 9999;

    const workshopSnapshot = makeEmptyWorkshopLevels();
    workshopSnapshot.ws_damage = 9999;

    const skills = makeDefaultSkills();
    skills.emp = { cooldownRemaining: 9999, activeRemaining: 9999 };

    const raw = {
      ...makeValidSnapshot({
        wave: 250_000,
        gameSpeed: 99 as unknown as ActiveRunSnapshot['gameSpeed'],
        coinsEarned: 50,
        rawCoinsEarned: 10,
        upgradeLevels,
        workshopSnapshot,
        perkStacks: { overcharge: 999, nonexistent: 5 } as unknown as ActiveRunSnapshot['perkStacks'],
        slots,
        skills,
      }),
    };

    const sanitized = sanitizeActiveRun(raw);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.wave).toBe(100_000);
    expect(sanitized!.gameSpeed).toBe(1);
    expect(sanitized!.rawCoinsEarned).toBe(50);
    expect(sanitized!.upgradeLevels.damage).toBe(damageDef.maxLevel);
    expect(sanitized!.workshopSnapshot.ws_damage).toBe(wsDamageDef.maxLevel);
    expect(sanitized!.perkStacks.overcharge).toBe(PERK_MAP.overcharge.maxStacks);
    expect(sanitized!.slots[0].level).toBe(pulseMaxLv);
    expect(sanitized!.slots[0].totalInvested).toBe(TURRET_DEFS.pulse.levels[0].cost);
    expect(sanitized!.slots[1]).toEqual({ turretType: null, level: 0, totalInvested: 0 });
    expect(sanitized!.skills.emp.cooldownRemaining).toBe(SKILL_DEFS.emp.cooldown);
    expect(sanitized!.skills.emp.activeRemaining).toBe(SKILL_DEFS.emp.duration);
  });

  it('clears awaitingPerkChoice when perkChoiceIds are all invalid', () => {
    const snap = makeValidSnapshot({
      awaitingPerkChoice: true,
      perkChoiceIds: ['fake_perk_1', 'fake_perk_2'] as unknown as ActiveRunSnapshot['perkChoiceIds'],
    });
    const sanitized = sanitizeActiveRun(snap);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.awaitingPerkChoice).toBe(false);
    expect(sanitized!.perkChoiceIds).toEqual([]);
  });
});

describe('save.ts activeRun helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves legacy saves missing activeRun by defaulting to null', () => {
    const legacy = createDefaultSave() as unknown as Record<string, unknown>;
    delete legacy.activeRun;
    legacy.coins = 250;
    const sanitized = sanitizeSave(legacy);
    expect(sanitized).not.toBeNull();
    expect(sanitized!.coins).toBe(250);
    expect(sanitized!.activeRun).toBeNull();
  });

  it('hasMeaningfulProgress returns true when activeRun is present on an otherwise fresh save', () => {
    const fresh = createDefaultSave();
    expect(hasMeaningfulProgress(fresh)).toBe(false);

    const withRun: SaveData = {
      ...fresh,
      activeRun: makeValidSnapshot({ wave: 1, coinsEarned: 0, rawCoinsEarned: 0 }),
    };
    expect(hasMeaningfulProgress(withRun)).toBe(true);
  });

  it('decideSyncAction syncs fast-forward activeRun diffs and flags independent divergence as conflict', () => {
    const syncAtA = 1_700_000_001_000;
    const baseA: SaveData = {
      ...createDefaultSave(),
      updatedAt: syncAtA,
      coins: 200,
      totalRuns: 2,
      activeRun: makeValidSnapshot({ wave: 8, savedAt: syncAtA }),
    };
    const baseB: SaveData = {
      ...createDefaultSave(),
      updatedAt: 1_700_000_005_000,
      coins: 200,
      totalRuns: 2,
      activeRun: makeValidSnapshot({ wave: 12, savedAt: 1_700_000_005_000 }),
    };
    const baseNoRun: SaveData = {
      ...createDefaultSave(),
      updatedAt: 1_700_000_005_000,
      coins: 200,
      totalRuns: 2,
      activeRun: null,
    };

    // Only B changed since syncAtA -> clean fast-forward download/upload
    expect(decideSyncAction(baseA, baseB, syncAtA)).toEqual({ action: 'download' });
    expect(decideSyncAction(baseB, baseA, syncAtA)).toEqual({ action: 'upload' });
    expect(decideSyncAction(baseA, { ...baseA }, syncAtA)).toEqual({ action: 'noop' });

    // Both sides changed independently after an earlier sync point -> conflict
    const earlierSync = 1_700_000_000_000;
    expect(decideSyncAction(baseA, baseB, earlierSync)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
    expect(decideSyncAction(baseA, baseNoRun, earlierSync)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });

    // No prior sync baseline within 10 minutes with diverging activeRun -> conflict
    expect(decideSyncAction(baseA, baseB, null)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
    expect(decideSyncAction(baseA, baseNoRun, null)).toEqual({
      action: 'conflict',
      reason: 'both_progressed',
    });
  });

  it('settleActiveRunSnapshot respects already-unlocked tiers, never regresses unlockedTier, and guards max/early waves', () => {
    // 1) Already unlocked Tier 2 earlier: wave >= 25 with unlockedTierDuringRun=false -> no false unlock banner
    const saveAlreadyT2 = createDefaultSave();
    saveAlreadyT2.unlockedTier = 2;
    const snapAlreadyT2 = makeValidSnapshot({
      tier: 1,
      wave: TIER_UNLOCK_WAVE,
      unlockedTierDuringRun: false,
    });
    const res1 = settleActiveRunSnapshot(saveAlreadyT2, snapAlreadyT2);
    expect(saveAlreadyT2.unlockedTier).toBe(2);
    expect(res1.unlockedNextTier).toBe(false);

    // 2) Unlocked Tier 2 during this run (beginWave already bumped save.unlockedTier to 2)
    const saveDuringRun = createDefaultSave();
    saveDuringRun.unlockedTier = 2;
    const snapDuringRun = makeValidSnapshot({
      tier: 1,
      wave: TIER_UNLOCK_WAVE,
      unlockedTierDuringRun: true,
    });
    const res2 = settleActiveRunSnapshot(saveDuringRun, snapDuringRun);
    expect(saveDuringRun.unlockedTier).toBe(2);
    expect(res2.unlockedNextTier).toBe(true);

    // 3) Already unlocked Tier 3: never regresses unlockedTier, unlockedNextTier is false
    const saveT3 = createDefaultSave();
    saveT3.unlockedTier = 3;
    const snapT1WithFlag = makeValidSnapshot({
      tier: 1,
      wave: TIER_UNLOCK_WAVE + 5,
      unlockedTierDuringRun: true,
    });
    const res3 = settleActiveRunSnapshot(saveT3, snapT1WithFlag);
    expect(saveT3.unlockedTier).toBe(3);
    expect(res3.unlockedNextTier).toBe(false);

    // 4) Max tier never reports unlockedNextTier
    const saveMax = createDefaultSave();
    saveMax.unlockedTier = TIER_DEFS.length;
    const snapMax = makeValidSnapshot({
      tier: TIER_DEFS.length,
      wave: TIER_UNLOCK_WAVE,
      unlockedTierDuringRun: true,
    });
    const res4 = settleActiveRunSnapshot(saveMax, snapMax);
    expect(saveMax.unlockedTier).toBe(TIER_DEFS.length);
    expect(res4.unlockedNextTier).toBe(false);

    // 5) Below TIER_UNLOCK_WAVE cannot unlock next tier even with tampered flag
    const saveEarly = createDefaultSave();
    saveEarly.unlockedTier = 1;
    const snapEarly = makeValidSnapshot({
      tier: 1,
      wave: TIER_UNLOCK_WAVE - 5,
      unlockedTierDuringRun: true,
    });
    const res5 = settleActiveRunSnapshot(saveEarly, snapEarly);
    expect(saveEarly.unlockedTier).toBe(1);
    expect(res5.unlockedNextTier).toBe(false);
  });

  it('buying a Workshop upgrade while activeRun exists does not alter workshopSnapshot or get overwritten on settle/finish', () => {
    const save = createDefaultSave();
    save.coins = 500;
    save.workshopLevels.ws_damage = 1;
    const snap = makeValidSnapshot({
      coinsEarned: 40,
      rawCoinsEarned: 40,
    });
    snap.workshopSnapshot.ws_damage = 1;
    save.activeRun = snap;
    saveGame(save);

    expect(purchaseWorkshopUpgrade(save, 'ws_damage')).toBe(true);
    expect(save.workshopLevels.ws_damage).toBe(2);
    expect(save.activeRun!.workshopSnapshot.ws_damage).toBe(1);

    // Settling preserves the newly purchased Workshop upgrade
    settleActiveRunSnapshot(save, save.activeRun!);
    expect(save.workshopLevels.ws_damage).toBe(2);
    expect(loadSave().workshopLevels.ws_damage).toBe(2);

    // Also verify resume -> finishRun preserves a newly bought Workshop upgrade
    const save2 = createDefaultSave();
    save2.coins = 500;
    save2.workshopLevels.ws_damage = 1;
    save2.activeRun = makeValidSnapshot({ coinsEarned: 35, rawCoinsEarned: 35 });
    save2.activeRun.workshopSnapshot.ws_damage = 1;
    expect(purchaseWorkshopUpgrade(save2, 'ws_damage')).toBe(true);
    expect(save2.workshopLevels.ws_damage).toBe(2);

    const engine = new GameEngine();
    engine.resumeRun(save2.activeRun!, save2);
    engine.finishRun(save2);
    expect(save2.workshopLevels.ws_damage).toBe(2);
    expect(save2.activeRun).toBeNull();
  });

  it('localizes cloud activeRun labels in both VI and EN', () => {
    expect(t('vi', 'cloud.activeRunLabel')).toBe('Trận dở');
    expect(t('vi', 'cloud.activeRunNone')).toBe('Không có');
    expect(t('vi', 'cloud.activeRunValue', { tier: 2, wave: 12 })).toBe('T2 • W12');
    expect(t('en', 'cloud.activeRunLabel')).toBe('Saved Run');
    expect(t('en', 'cloud.activeRunNone')).toBe('None');
    expect(t('en', 'cloud.activeRunValue', { tier: 2, wave: 12 })).toBe('T2 • W12');
  });

  it('settleActiveRunSnapshot commits rewards, records best wave, unlocks next tier, clears activeRun, and persists', () => {
    const save = createDefaultSave();
    save.coins = 100;
    save.totalKills = 20;
    save.totalRuns = 1;
    save.unlockedTier = 1;

    const snap = makeValidSnapshot({
      tier: 1,
      wave: TIER_UNLOCK_WAVE,
      kills: 150,
      bossKills: 2,
      coinsEarned: 88,
      rawCoinsEarned: 88.9,
      totalCashEarned: 5400,
      runTime: 412.8,
      unlockedTierDuringRun: false,
    });
    save.activeRun = snap;

    const summary = settleActiveRunSnapshot(save, snap);

    expect(summary).toEqual({
      tier: 1,
      waveReached: TIER_UNLOCK_WAVE,
      kills: 150,
      bossKills: 2,
      cashEarned: 5400,
      coinsEarned: 88,
      durationSeconds: 412,
      isNewBest: true,
      unlockedNextTier: true,
    });
    expect(save.coins).toBe(188);
    expect(save.totalKills).toBe(170);
    expect(save.totalRuns).toBe(2);
    expect(save.bestWaveByTier[1]).toBe(TIER_UNLOCK_WAVE);
    expect(save.unlockedTier).toBe(2);
    expect(save.activeRun).toBeNull();

    const loaded = loadSave();
    expect(loaded.coins).toBe(188);
    expect(loaded.unlockedTier).toBe(2);
    expect(loaded.activeRun).toBeNull();
  });
});

describe('GameEngine mid-run checkpoint & resume', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not alter wave-start checkpoint when cash or kills mutate mid-wave', () => {
    const save = createDefaultSave();
    const checkpoints: ActiveRunSnapshot[] = [];
    const engine = new GameEngine(undefined, {
      onCheckpoint: (snap) => checkpoints.push(snap),
    });

    engine.startRun(1, save);
    expect(checkpoints).toHaveLength(1);
    const wave1Snap = engine.createCheckpoint();
    expect(wave1Snap).not.toBeNull();
    expect(wave1Snap!.wave).toBe(1);

    // Mutate cash/kills mid-wave and mutate the returned copy
    engine.cash = 99999;
    engine.kills = 777;
    wave1Snap!.cash = 12345;

    const stillWave1 = engine.createCheckpoint();
    expect(stillWave1!.cash).not.toBe(99999);
    expect(stillWave1!.cash).not.toBe(12345);
    expect(stillWave1!.kills).toBe(0);
    expect(stillWave1!.wave).toBe(1);
  });

  it('restores exact upgrades, workshopSnapshot (ignoring later upgrades), turrets, orbs, skills, and clamped HP in paused wave-start state', () => {
    const save = createDefaultSave();
    save.workshopLevels.ws_damage = 1;
    save.workshopLevels.ws_maxHp = 1;
    save.workshopLevels.ws_orbs = 0;

    const snap = makeValidSnapshot({
      wave: 7,
      hp: 999999, // intentionally above maxHp to verify clamping
      awaitingPerkChoice: false,
      perkChoiceIds: [],
    });

    // Upgrade the Workshop AFTER the snapshot was taken — resume MUST keep snapshot's ws levels!
    save.workshopLevels.ws_damage = 20;
    save.workshopLevels.ws_maxHp = 20;
    save.workshopLevels.ws_orbs = 2;

    const engine = new GameEngine();
    engine.resumeRun(snap, save);

    expect(engine.isRunning).toBe(true);
    expect(engine.isPaused).toBe(true);
    expect(engine.enemies.length).toBe(0);
    expect(engine.wave).toBe(7);
    expect(engine.tier).toBe(1);
    expect(engine.upgradeLevels.damage).toBe(5);
    expect(engine.upgradeLevels.orbs).toBe(1);
    expect(engine.slots[0].turretType).toBe('pulse');
    expect(engine.slots[0].level).toBe(2);
    expect(engine.slots[3].turretType).toBe('tesla');
    expect(engine.slots[3].level).toBe(1);
    // orb count: inRun orbs (1) + workshopSnapshot ws_orbs (1) + perk orbital_array (1) = 3
    expect(engine.fortressStats.orbs).toBe(3);
    expect(engine.orbAngles.length).toBe(3);
    expect(engine.skills.emp.cooldownRemaining).toBeCloseTo(4.5, 5);
    expect(engine.skills.overdrive.activeRemaining).toBeCloseTo(2.5, 5);
    expect(engine.hp).toBe(engine.maxHp);

    // Confirm damage matches snapshot's workshop levels (ws_damage=2), NOT save's ws_damage=20
    const dmgDef = IN_RUN_UPGRADES.find((d) => d.key === 'damage')!;
    const expectedBase = dmgDef.baseValue + 5 * dmgDef.valuePerLevel + 2 * 3;
    const expectedWithPerk = expectedBase * 1.22; // overcharge x1
    expect(engine.fortressStats.damage).toBeCloseTo(expectedWithPerk, 4);
  });

  it('restores exact 3 perkChoices on awaitingPerkChoice, triggers onPerkDraft, and advances to Wave N+1 on pick', () => {
    const save = createDefaultSave();
    const perkDraftSpy = vi.fn();
    const checkpoints: ActiveRunSnapshot[] = [];

    const engine = new GameEngine(undefined, {
      onPerkDraft: perkDraftSpy,
      onCheckpoint: (s) => checkpoints.push(s),
    });

    const snap = makeValidSnapshot({
      wave: 5,
      awaitingPerkChoice: true,
      perkChoiceIds: ['overcharge', 'rapid_cycle', 'aegis_core'],
    });

    engine.resumeRun(snap, save);

    expect(engine.awaitingPerkChoice).toBe(true);
    expect(engine.isPaused).toBe(false);
    expect(perkDraftSpy).toHaveBeenCalledTimes(1);
    expect(engine.perkChoices.map((p) => p.id)).toEqual([
      'overcharge',
      'rapid_cycle',
      'aegis_core',
    ]);

    const picked = engine.selectPerk('rapid_cycle');
    expect(picked).toBe(true);
    expect(engine.awaitingPerkChoice).toBe(false);
    expect(engine.perkStacks.rapid_cycle).toBe(1);
    expect(engine.wave).toBe(6);
    expect(checkpoints.length).toBeGreaterThanOrEqual(1);
    expect(checkpoints[checkpoints.length - 1].wave).toBe(6);
  });

  it('finishRun clears save.activeRun and createCheckpoint returns null', () => {
    const save = createDefaultSave();
    const engine = new GameEngine();
    engine.startRun(1, save);
    engine.persistCheckpoint(save);

    expect(save.activeRun).not.toBeNull();
    expect(engine.createCheckpoint()).not.toBeNull();

    engine.finishRun(save);

    expect(save.activeRun).toBeNull();
    expect(engine.createCheckpoint()).toBeNull();
    expect(loadSave().activeRun).toBeNull();
  });

  it('returnToLobbyWithoutEnding stops isRunning, clears transient entities, and prevents later checkpoint overwrites', () => {
    const save = createDefaultSave();
    const engine = new GameEngine();
    engine.startRun(1, save);
    engine.update(0.5);
    const savedSnap = engine.persistCheckpoint(save);
    saveGame(save);

    expect(engine.isRunning).toBe(true);
    expect(save.activeRun).not.toBeNull();

    engine.returnToLobbyWithoutEnding();

    expect(engine.isRunning).toBe(false);
    expect(engine.isPaused).toBe(false);
    expect(engine.enemies).toEqual([]);
    expect(engine.projectiles).toEqual([]);
    expect(engine.focusEnemyId).toBeNull();
    expect(engine.createCheckpoint()).toBeNull();
    expect(engine.persistCheckpoint(save)).toBeNull();
    expect(save.activeRun).toEqual(savedSnap);
    expect(loadSave().activeRun).toEqual(savedSnap);
  });

  it('resuming a saved run and immediately calling finishRun commits rewards once and clears activeRun permanently', () => {
    const save = createDefaultSave();
    save.coins = 100;
    save.totalKills = 10;
    save.totalRuns = 1;
    const snap = makeValidSnapshot({
      tier: 1,
      wave: 8,
      kills: 96,
      coinsEarned: 42,
      rawCoinsEarned: 42.7,
    });
    save.activeRun = snap;
    saveGame(save);

    const engine = new GameEngine();
    engine.resumeRun(snap, save);
    expect(engine.isPaused).toBe(true);
    expect(engine.focusEnemyId).toBeNull();
    expect(engine.projectiles).toEqual([]);

    const summary1 = engine.finishRun(save);
    const summary2 = engine.finishRun(save);

    expect(summary1).toEqual(summary2);
    expect(save.coins).toBe(142);
    expect(save.totalKills).toBe(106);
    expect(save.totalRuns).toBe(2);
    expect(save.activeRun).toBeNull();
    expect(engine.persistCheckpoint(save)).toBeNull();
    expect(loadSave().activeRun).toBeNull();
  });
});
