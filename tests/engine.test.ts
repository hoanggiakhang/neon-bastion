import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_WAVE_INTERVAL,
  ENEMY_DEFS,
  IN_RUN_UPGRADE_MAP,
  PERK_DEFS,
  PERK_WAVE_INTERVAL,
  TIER_UNLOCK_WAVE,
  TURRET_DEFS,
  WORKSHOP_UPGRADE_MAP,
} from '../src/data/config';
import { GameEngine } from '../src/engine/GameEngine';
import { getTranslationKeys, t } from '../src/i18n';
import {
  createDefaultSave,
  exportSaveString,
  getWorkshopCost,
  importSaveString,
  loadSave,
  purchaseWorkshopUpgrade,
  sanitizeSave,
} from '../src/save';
import type { EnemyEntity, EnemyType, SaveData } from '../src/types';

interface EngineInternals {
  spawnQueue: EnemyType[];
  wavePauseTimer: number;
  rawCoinsEarned: number;
  fireCooldown: number;
  spawnEnemy: (type: EnemyType, x?: number, y?: number) => EnemyEntity;
  damageEnemy: (enemy: EnemyEntity, rawDamage: number) => number;
  applyFortressDamage: (rawDamage: number, attacker: EnemyEntity | null) => void;
  beginWave: (waveNum: number) => void;
  onWaveCleared: () => void;
}

function internals(engine: GameEngine): EngineInternals {
  return engine as unknown as EngineInternals;
}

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

describe('save.ts', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  it('creates a valid default save', () => {
    const save = createDefaultSave();
    expect(save.version).toBe(1);
    expect(save.coins).toBe(0);
    expect(save.unlockedTier).toBe(1);
    expect(save.selectedTier).toBe(1);
    expect(save.settings.lang).toBe('vi');
    expect(save.settings.sound).toBe(true);
    expect(save.settings.haptics).toBe(true);
    expect(save.workshopLevels.ws_damage).toBe(0);
  });

  it('sanitizes corrupted or out-of-range save data', () => {
    expect(sanitizeSave(null)).toBeNull();
    expect(sanitizeSave('invalid')).toBeNull();
    expect(sanitizeSave([])).toBeNull();
    expect(sanitizeSave({ version: 99 })).toBeNull();

    const sanitized = sanitizeSave({
      version: 1,
      coins: -500,
      unlockedTier: 999,
      selectedTier: 500,
      totalKills: Number.NaN,
      totalRuns: 4.9,
      bestWaveByTier: { 1: 18, 2: -5, 99: 40 },
      workshopLevels: {
        ws_damage: 999,
        ws_armor: -3,
        ws_orbs: 10,
      },
      settings: {
        lang: 'fr',
        sound: 'yes',
        haptics: false,
      },
    });

    expect(sanitized).not.toBeNull();
    expect(sanitized!.coins).toBe(0);
    expect(sanitized!.unlockedTier).toBe(5);
    expect(sanitized!.selectedTier).toBe(5);
    expect(sanitized!.totalKills).toBe(0);
    expect(sanitized!.totalRuns).toBe(4);
    expect(sanitized!.bestWaveByTier).toEqual({ 1: 18 });
    expect(sanitized!.workshopLevels.ws_damage).toBe(WORKSHOP_UPGRADE_MAP.ws_damage.maxLevel);
    expect(sanitized!.workshopLevels.ws_armor).toBe(0);
    expect(sanitized!.workshopLevels.ws_orbs).toBe(WORKSHOP_UPGRADE_MAP.ws_orbs.maxLevel);
    expect(sanitized!.settings.lang).toBe('vi');
    expect(sanitized!.settings.sound).toBe(true);
    expect(sanitized!.settings.haptics).toBe(false);
  });

  it('computes workshop cost and deducts coins on purchase', () => {
    const save = createDefaultSave();
    const costLv0 = getWorkshopCost('ws_damage', 0);
    expect(costLv0).toBe(WORKSHOP_UPGRADE_MAP.ws_damage.baseCost);

    // Cannot buy without coins
    expect(purchaseWorkshopUpgrade(save, 'ws_damage')).toBe(false);
    expect(save.workshopLevels.ws_damage).toBe(0);

    // Buy level 1
    save.coins = costLv0 + 5;
    expect(purchaseWorkshopUpgrade(save, 'ws_damage')).toBe(true);
    expect(save.workshopLevels.ws_damage).toBe(1);
    expect(save.coins).toBe(5);

    const costLv1 = getWorkshopCost('ws_damage', 1);
    expect(costLv1).toBeGreaterThan(costLv0);

    // Maxed returns Infinity
    expect(getWorkshopCost('ws_damage', WORKSHOP_UPGRADE_MAP.ws_damage.maxLevel)).toBe(Infinity);
    save.workshopLevels.ws_damage = WORKSHOP_UPGRADE_MAP.ws_damage.maxLevel;
    save.coins = 1_000_000;
    expect(purchaseWorkshopUpgrade(save, 'ws_damage')).toBe(false);
  });

  it('roundtrips exportSaveString and importSaveString and rejects invalid strings', () => {
    const save = createDefaultSave();
    save.coins = 1234;
    save.unlockedTier = 3;
    save.selectedTier = 2;
    save.bestWaveByTier = { 1: 30, 2: 27 };
    save.workshopLevels.ws_damage = 4;
    save.settings.lang = 'en';

    const code = exportSaveString(save);
    expect(code.startsWith('NB1:')).toBe(true);

    const imported = importSaveString(code);
    expect(imported).toEqual(save);

    expect(importSaveString('')).toBeNull();
    expect(importSaveString('INVALID:abc')).toBeNull();
    expect(importSaveString('NB1:not_valid_base64!!!')).toBeNull();
    expect(importSaveString('NB1:' + btoa('{"version":999}'))).toBeNull();
  });
});

describe('GameEngine economy & upgrades', () => {
  let save: SaveData;
  let engine: GameEngine;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    save = createDefaultSave();
    engine = new GameEngine();
    engine.startRun(1, save);
  });

  it('quotes upgrade costs accurately for x1, x5, and max', () => {
    const def = IN_RUN_UPGRADE_MAP.damage;
    const expectedFirst = Math.round(def.baseCost * Math.pow(def.costGrowth, 0));
    const expectedFive = Array.from({ length: 5 }, (_, i) =>
      Math.round(def.baseCost * Math.pow(def.costGrowth, i)),
    ).reduce((a, b) => a + b, 0);

    engine.cash = expectedFive - 1;
    const q1 = engine.getUpgradeQuote('damage', 1);
    expect(q1.count).toBe(1);
    expect(q1.cost).toBe(expectedFirst);
    expect(q1.canAfford).toBe(true);

    const q5 = engine.getUpgradeQuote('damage', 5);
    expect(q5.count).toBe(5);
    expect(q5.cost).toBe(expectedFive);
    expect(q5.canAfford).toBe(false);

    const qMax = engine.getUpgradeQuote('damage', 'max');
    expect(qMax.count).toBe(4);
    expect(qMax.canAfford).toBe(true);
    expect(qMax.cost).toBeLessThanOrEqual(engine.cash);
  });

  it('increases both maxHp and current hp when upgrading maxHp', () => {
    engine.cash = 1000;
    const prevMax = engine.maxHp;
    const prevHp = engine.hp;
    const gainedExpected = IN_RUN_UPGRADE_MAP.maxHp.valuePerLevel;

    expect(engine.buyUpgrade('maxHp', 1)).toBe(true);
    expect(engine.maxHp).toBe(prevMax + gainedExpected);
    expect(engine.hp).toBe(prevHp + gainedExpected);
  });

  it('updates orbAngles when buying orbs', () => {
    engine.cash = 10_000;
    expect(engine.orbAngles.length).toBe(0);
    expect(engine.buyUpgrade('orbs', 1)).toBe(true);
    expect(engine.orbAngles.length).toBe(1);
    expect(engine.buyUpgrade('orbs', 1)).toBe(true);
    expect(engine.orbAngles.length).toBe(2);
  });
});

describe('GameEngine satellite turrets', () => {
  let save: SaveData;
  let engine: GameEngine;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    save = createDefaultSave();
    engine = new GameEngine();
    engine.startRun(1, save);
  });

  it('builds, upgrades up to level 5, and sells for 70% refund', () => {
    engine.cash = 5000;
    const def = TURRET_DEFS.pulse;
    let totalInvested = def.levels[0].cost;

    expect(engine.buildTurret(0, 'pulse')).toBe(true);
    expect(engine.slots[0].turretType).toBe('pulse');
    expect(engine.slots[0].level).toBe(1);

    // Upgrade levels 2..5
    for (let targetLv = 2; targetLv <= 5; targetLv += 1) {
      const nextCost = def.levels[targetLv - 1].cost;
      expect(engine.getTurretUpgradeCost(0)).toBe(nextCost);
      expect(engine.upgradeTurret(0)).toBe(true);
      totalInvested += nextCost;
      expect(engine.slots[0].level).toBe(targetLv);
    }

    // Cannot upgrade beyond Lv 5
    expect(engine.getTurretUpgradeCost(0)).toBeNull();
    expect(engine.upgradeTurret(0)).toBe(false);
    expect(engine.slots[0].totalInvested).toBe(totalInvested);

    const expectedRefund = Math.round(totalInvested * 0.7);
    const cashBeforeSell = engine.cash;
    expect(engine.getTurretSellValue(0)).toBe(expectedRefund);
    expect(engine.sellTurret(0)).toBe(true);
    expect(engine.cash).toBe(cashBeforeSell + expectedRefund);
    expect(engine.slots[0].turretType).toBeNull();
    expect(engine.slots[0].level).toBe(0);
    expect(engine.slots[0].totalInvested).toBe(0);
  });
});

describe('GameEngine active skills', () => {
  let save: SaveData;
  let engine: GameEngine;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    save = createDefaultSave();
    engine = new GameEngine();
    engine.startRun(1, save);
  });

  it('EMP puts skill on cooldown, stuns enemies, and shreds enemy shields', () => {
    const shielded = internals(engine).spawnEnemy('shielded', 180, 0);
    const initialShield = shielded.shield;
    expect(initialShield).toBeGreaterThan(0);

    expect(engine.activateSkill('emp')).toBe(true);
    expect(engine.skills.emp.cooldownRemaining).toBe(engine.skills.emp.maxCooldown);
    expect(shielded.stunTimer).toBeGreaterThanOrEqual(3);
    // EMP removes 50% maxShield directly AND deals fortress damage to shield afterwards
    expect(shielded.shield).toBeLessThan(initialShield * 0.5);

    // Cannot re-trigger while on cooldown
    expect(engine.activateSkill('emp')).toBe(false);
  });

  it('Overdrive doubles effective fire rate while active', () => {
    const runShots = (useOverdrive: boolean): number => {
      const e = new GameEngine();
      e.startRun(1, createDefaultSave());
      internals(e).spawnQueue = [];
      const dummy = internals(e).spawnEnemy('boss', 120, 0);
      dummy.hp = 1_000_000;
      dummy.maxHp = 1_000_000;
      dummy.speed = 0;
      dummy.attackCooldown = 999;
      internals(e).fireCooldown = 0;

      if (useOverdrive) {
        expect(e.activateSkill('overdrive')).toBe(true);
      }

      let shotsFired = 0;
      const seenIds = new Set<number>();
      for (let i = 0; i < 60; i += 1) {
        e.update(1 / 60);
        for (const p of e.projectiles) {
          if (!p.fromEnemy && !seenIds.has(p.id)) {
            seenIds.add(p.id);
            shotsFired += 1;
          }
        }
      }
      return shotsFired;
    };

    const normalShots = runShots(false);
    const overdriveShots = runShots(true);
    expect(overdriveShots).toBeGreaterThan(normalShots);
    expect(overdriveShots).toBeGreaterThanOrEqual(Math.floor(normalShots * 1.7));
  });
});

describe('GameEngine combat, waves & progression', () => {
  let save: SaveData;
  let engine: GameEngine;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    save = createDefaultSave();
    engine = new GameEngine();
    engine.startRun(1, save);
  });

  it('spawns mini_shard enemies when a splitter dies', () => {
    engine.enemies = [];
    const splitter = internals(engine).spawnEnemy('splitter', 150, 0);
    internals(engine).damageEnemy(splitter, splitter.hp + 100);

    const shards = engine.enemies.filter((e) => e.type === 'mini_shard');
    expect(shards.length).toBe(ENEMY_DEFS.splitter.splitCount);
  });

  it('triggers perk draft with 3 choices after Wave 5 and resumes after selection', () => {
    engine.wave = PERK_WAVE_INTERVAL;
    engine.enemies = [];
    internals(engine).spawnQueue = [];
    internals(engine).wavePauseTimer = 0;
    internals(engine).onWaveCleared();

    expect(engine.awaitingPerkChoice).toBe(true);
    expect(engine.perkChoices.length).toBe(3);

    const picked = engine.perkChoices[0].id;
    expect(engine.selectPerk(picked)).toBe(true);
    expect(engine.perkStacks[picked]).toBe(1);
    expect(engine.awaitingPerkChoice).toBe(false);
    expect(engine.perkChoices.length).toBe(0);
    expect(engine.wave).toBe(PERK_WAVE_INTERVAL + 1);
  });

  it('queues a boss on Wave 10', () => {
    engine.wave = BOSS_WAVE_INTERVAL;
    internals(engine).beginWave(BOSS_WAVE_INTERVAL);
    expect(internals(engine).spawnQueue.includes('boss')).toBe(true);
    expect(engine.bossAlertTimer).toBeGreaterThan(0);
  });

  it('unlocks next tier at Wave 25 and finishRun is idempotent', () => {
    engine.wave = TIER_UNLOCK_WAVE;
    engine.kills = 42;
    internals(engine).rawCoinsEarned = 120.7;

    const first = engine.finishRun(save);
    expect(first.unlockedNextTier).toBe(true);
    expect(save.unlockedTier).toBe(2);
    expect(save.coins).toBe(120);
    expect(save.totalKills).toBe(42);
    expect(save.totalRuns).toBe(1);
    expect(save.bestWaveByTier[1]).toBe(TIER_UNLOCK_WAVE);

    // Calling finishRun again must NOT double-add coins, kills, or runs
    const second = engine.finishRun(save);
    expect(second).toEqual(first);
    expect(save.coins).toBe(120);
    expect(save.totalKills).toBe(42);
    expect(save.totalRuns).toBe(1);
  });

  it('persists Tier 2 unlock immediately on reaching Wave 25 and preserves unlockedNextTier in finishRun', () => {
    const unlockedCalls: number[] = [];
    engine.onTierUnlocked = (tier) => unlockedCalls.push(tier);

    engine.wave = TIER_UNLOCK_WAVE;
    internals(engine).beginWave(TIER_UNLOCK_WAVE);

    expect(unlockedCalls).toEqual([2]);
    expect(save.unlockedTier).toBe(2);
    expect(loadSave().unlockedTier).toBe(2);

    const summary = engine.finishRun(save);
    expect(summary.unlockedNextTier).toBe(true);
    expect(save.unlockedTier).toBe(2);
  });

  it('never softlocks when all 15 perks reach maxStacks and grants fallback bonus', () => {
    for (const perk of PERK_DEFS) {
      engine.perkStacks[perk.id] = perk.maxStacks;
    }
    expect(engine.hasAvailablePerks()).toBe(false);

    const cashBefore = engine.cash;
    const coinsBefore = internals(engine).rawCoinsEarned;
    engine.wave = PERK_WAVE_INTERVAL * 20; // Wave 100
    engine.enemies = [];
    internals(engine).spawnQueue = [];
    internals(engine).wavePauseTimer = 0;

    internals(engine).onWaveCleared();

    expect(engine.awaitingPerkChoice).toBe(false);
    expect(engine.perkChoices.length).toBe(0);
    expect(engine.cash).toBeGreaterThan(cashBefore);
    expect(internals(engine).rawCoinsEarned).toBeGreaterThan(coinsBefore);

    // Advancing time cleanly starts wave 101
    for (let i = 0; i < 45; i += 1) {
      engine.update(1 / 60);
    }
    expect(engine.wave).toBe(PERK_WAVE_INTERVAL * 20 + 1);
  });

  it('scales maxHp and heals gained HP delta when selecting aegis_core and reflects Workshop stats in quotes', () => {
    save.coins = 500;
    expect(purchaseWorkshopUpgrade(save, 'ws_maxHp')).toBe(true);
    expect(purchaseWorkshopUpgrade(save, 'ws_maxHp')).toBe(true);
    engine.startRun(1, save);

    const expectedBaseMaxHp = IN_RUN_UPGRADE_MAP.maxHp.baseValue + 2 * WORKSHOP_UPGRADE_MAP.ws_maxHp.valuePerLevel;
    expect(engine.maxHp).toBe(expectedBaseMaxHp);
    expect(engine.hp).toBe(expectedBaseMaxHp);
    expect(engine.getUpgradeQuote('maxHp', 1).currentVal).toBe(expectedBaseMaxHp);

    // Take some damage first so we verify exact delta healing (not full reset)
    engine.hp = expectedBaseMaxHp - 40;
    const hpBeforePerk = engine.hp;

    engine.awaitingPerkChoice = true;
    engine.perkChoices = [PERK_DEFS.find((p) => p.id === 'aegis_core')!];
    expect(engine.selectPerk('aegis_core')).toBe(true);

    const expectedNewMaxHp = Math.round(expectedBaseMaxHp * 1.3);
    const gained = expectedNewMaxHp - expectedBaseMaxHp;
    expect(engine.maxHp).toBe(expectedNewMaxHp);
    expect(engine.hp).toBe(hpBeforePerk + gained);
    expect(engine.getUpgradeQuote('maxHp', 1).currentVal).toBe(expectedNewMaxHp);
  });

  it('does not resurrect fortress via nano_leech when dying to a melee hit with thorns/nova', () => {
    engine.cash = 5000;
    expect(engine.buyUpgrade('thorns', 5)).toBe(true);
    engine.perkStacks.nano_leech = 3;
    engine.perkStacks.thorns_nova = 1;
    // Recompute fortressStats via another upgrade
    expect(engine.buyUpgrade('damage', 1)).toBe(true);

    const attacker = internals(engine).spawnEnemy('tank', 45, 0);
    engine.hp = 5;

    internals(engine).applyFortressDamage(200, attacker);

    expect(engine.hp).toBe(0);
    expect(engine.isGameOver).toBe(true);
    expect(engine.isRunning).toBe(false);
  });

  it('preserves bounce ricochet when plasma_blast perk is active', () => {
    engine.cash = 5000;
    expect(engine.buyUpgrade('bounce', 1)).toBe(true);
    engine.perkStacks.plasma_blast = 1;
    engine.enemies = [];
    internals(engine).spawnQueue = [];

    const first = internals(engine).spawnEnemy('tank', 90, 0);
    first.hp = 1000;
    first.maxHp = 1000;
    first.speed = 0;

    const second = internals(engine).spawnEnemy('tank', 175, 0);
    second.hp = 1000;
    second.maxHp = 1000;
    second.speed = 0;

    internals(engine).fireCooldown = 0;
    // Step forward until the projectile hits first and bounces to second
    for (let i = 0; i < 45; i += 1) {
      engine.update(1 / 60);
    }

    expect(first.hp).toBeLessThan(1000);
    expect(second.hp).toBeLessThan(1000);
  });
});

describe('i18n.ts bilingual completeness', () => {
  it('has identical non-empty keys in VI and EN dictionaries', () => {
    const viKeys = getTranslationKeys('vi');
    const enKeys = getTranslationKeys('en');
    expect(viKeys).toEqual(enKeys);

    for (const key of viKeys) {
      expect(t('vi', key).trim().length).toBeGreaterThan(0);
      expect(t('en', key).trim().length).toBeGreaterThan(0);
    }
  });
});
