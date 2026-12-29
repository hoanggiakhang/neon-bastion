import type { AudioManager } from '../audio';
import {
  ARENA_RADIUS,
  BOSS_WAVE_INTERVAL,
  ENEMY_DEFS,
  FORTRESS_RADIUS,
  getTierDef,
  IN_RUN_UPGRADE_MAP,
  IN_RUN_UPGRADES,
  MAX_ORB_COUNT,
  ORB_ORBIT_RADIUS,
  ORB_RADIUS,
  PERK_DEFS,
  PERK_MAP,
  PERK_WAVE_INTERVAL,
  SATELLITE_ORBIT_RADIUS,
  SKILL_DEFS,
  SKILL_ORDER,
  TIER_DEFS,
  TIER_UNLOCK_WAVE,
  TURRET_DEFS,
  TURRET_SLOT_COUNT,
  WORKSHOP_UPGRADES,
} from '../data/config';
import { formatNum } from '../i18n';
import { saveGame } from '../save';
import type {
  ActiveRunSnapshot,
  BuyMultiplier,
  ComputedFortressStats,
  EnemyEntity,
  EnemyType,
  FloatingTextVisual,
  GameSpeed,
  InRunUpgradeKey,
  LaserBeamVisual,
  LightningArcVisual,
  ParticleVisual,
  PerkDef,
  PerkId,
  ProjectileEntity,
  RunSummary,
  SaveData,
  SavedSkillState,
  ShockwaveVisual,
  SkillRuntime,
  SkillType,
  TurretSlot,
  TurretType,
  WorkshopUpgradeKey,
} from '../types';

export interface UpgradeQuote {
  count: number;
  cost: number;
  canAfford: boolean;
  currentVal: number;
  nextVal: number;
  isMaxed: boolean;
  level: number;
  maxLevel: number;
}

export interface GameEngineHooks {
  onPerkDraft?: () => void;
  onGameOver?: (summary: RunSummary) => void;
  onTierUnlocked?: (newTier: number) => void;
  onWaveStart?: (wave: number, isBoss: boolean) => void;
  onCheckpoint?: (snapshot: ActiveRunSnapshot) => void;
}

const MAX_PARTICLES = 180;
const MAX_FLOATING_TEXTS = 60;
const MAX_LASERS = 24;
const MAX_LIGHTNINGS = 20;
const MAX_SHOCKWAVES = 16;
const MAX_DT = 0.05;
const SUBSTEP_DT = 1 / 60;
const BEAM_HALF_WIDTH = 16;
const SELL_REFUND_RATIO = 0.7;

export class GameEngine {
  public isRunning = false;
  public isPaused = false;
  public isGameOver = false;
  public awaitingPerkChoice = false;

  public tier = 1;
  public wave = 1;
  public waveBannerTimer = 0;
  public bossAlertTimer = 0;

  public cash = 0;
  public totalCashEarned = 0;
  public coinsEarned = 0;
  public kills = 0;
  public bossKills = 0;
  public runTime = 0;
  public gameSpeed: GameSpeed = 1;

  public hp = 120;
  public maxHp = 120;

  public fortressStats: ComputedFortressStats;
  public upgradeLevels: Record<InRunUpgradeKey, number>;
  public perkStacks: Partial<Record<PerkId, number>> = {};
  public perkChoices: PerkDef[] = [];
  public slots: TurretSlot[] = [];
  public orbAngles: number[] = [];

  public enemies: EnemyEntity[] = [];
  public projectiles: ProjectileEntity[] = [];
  public lasers: LaserBeamVisual[] = [];
  public lightnings: LightningArcVisual[] = [];
  public shockwaves: ShockwaveVisual[] = [];
  public particles: ParticleVisual[] = [];
  public floatingTexts: FloatingTextVisual[] = [];

  public skills: Record<SkillType, SkillRuntime>;
  public focusEnemyId: number | null = null;
  public beamAngle = 0;
  public fortressRotation = 0;
  public lastRunSummary: RunSummary | null = null;

  public onPerkDraft?: () => void;
  public onGameOver?: (summary: RunSummary) => void;
  public onTierUnlocked?: (newTier: number) => void;
  public onWaveStart?: (wave: number, isBoss: boolean) => void;
  public onCheckpoint?: (snapshot: ActiveRunSnapshot) => void;
  public audio?: AudioManager;

  private workshopSnapshot: Record<WorkshopUpgradeKey, number>;
  private activeSave: SaveData | null = null;
  private lastWaveCheckpoint: ActiveRunSnapshot | null = null;
  private rawCoinsEarned = 0;
  private nextEntityId = 1;
  private fireCooldown = 0;
  private beamTextCooldown = 0;
  private spawnQueue: EnemyType[] = [];
  private spawnTimer = 0;
  private spawnInterval = 1.0;
  private wavePauseTimer = 0;
  private orbHitCooldowns: Map<number, number> = new Map();
  private tierUnlockNotified = false;
  private unlockedTierDuringRun = false;
  private runCommitted = false;

  constructor(audio?: AudioManager, hooks?: GameEngineHooks) {
    this.audio = audio;
    if (hooks) {
      this.onPerkDraft = hooks.onPerkDraft;
      this.onGameOver = hooks.onGameOver;
      this.onTierUnlocked = hooks.onTierUnlocked;
      this.onWaveStart = hooks.onWaveStart;
      this.onCheckpoint = hooks.onCheckpoint;
    }

    this.upgradeLevels = this.createEmptyInRunLevels();
    this.workshopSnapshot = this.createEmptyWorkshopLevels();
    this.slots = this.createSlots();
    this.skills = this.createInitialSkills();
    this.fortressStats = this.computeFortressStats();
    this.maxHp = this.fortressStats.maxHp;
    this.hp = this.maxHp;
  }

  private createEmptyInRunLevels(): Record<InRunUpgradeKey, number> {
    const levels = {} as Record<InRunUpgradeKey, number>;
    for (const def of IN_RUN_UPGRADES) {
      levels[def.key] = 0;
    }
    return levels;
  }

  private createEmptyWorkshopLevels(): Record<WorkshopUpgradeKey, number> {
    const levels = {} as Record<WorkshopUpgradeKey, number>;
    for (const def of WORKSHOP_UPGRADES) {
      levels[def.key] = 0;
    }
    return levels;
  }

  private createSlots(): TurretSlot[] {
    const result: TurretSlot[] = [];
    for (let i = 0; i < TURRET_SLOT_COUNT; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI * 2) / TURRET_SLOT_COUNT;
      result.push({
        index: i,
        angle,
        x: Math.cos(angle) * SATELLITE_ORBIT_RADIUS,
        y: Math.sin(angle) * SATELLITE_ORBIT_RADIUS,
        turretType: null,
        level: 0,
        totalInvested: 0,
        cooldown: 0,
        targetId: null,
        lockDuration: 0,
      });
    }
    return result;
  }

  private createInitialSkills(): Record<SkillType, SkillRuntime> {
    const map = {} as Record<SkillType, SkillRuntime>;
    for (const type of SKILL_ORDER) {
      const def = SKILL_DEFS[type];
      map[type] = {
        type,
        cooldownRemaining: 0,
        maxCooldown: def.cooldown,
        activeRemaining: 0,
        duration: def.duration,
      };
    }
    return map;
  }

  private computeFortressStats(
    levelOverrides?: Partial<Record<InRunUpgradeKey, number>>,
  ): ComputedFortressStats {
    const inRunVal = (key: InRunUpgradeKey): number => {
      const def = IN_RUN_UPGRADE_MAP[key];
      const lv = levelOverrides?.[key] ?? this.upgradeLevels[key] ?? 0;
      return def.baseValue + lv * def.valuePerLevel;
    };
    const wsLv = (key: WorkshopUpgradeKey): number => this.workshopSnapshot[key] ?? 0;
    const perkLv = (id: PerkId): number => this.perkStacks[id] ?? 0;

    const overcharge = perkLv('overcharge');
    const rapidCycle = perkLv('rapid_cycle');
    const orbitalArray = perkLv('orbital_array');
    const nanoLeech = perkLv('nano_leech');
    const arcConductor = perkLv('arc_conductor');
    const cryoShatter = perkLv('cryo_shatter');
    const chronoRelay = perkLv('chrono_relay');
    const midas = perkLv('midas_protocol');
    const aegis = perkLv('aegis_core');
    const turretOverclock = perkLv('turret_overclock');
    const ricochet = perkLv('ricochet_matrix');
    const executioner = perkLv('executioner');
    const shieldBreaker = perkLv('shield_breaker');
    const thornsNova = perkLv('thorns_nova');

    const damage = (inRunVal('damage') + wsLv('ws_damage') * 3) * (1 + 0.22 * overcharge);
    const fireRate = (inRunVal('fireRate') + wsLv('ws_fireRate') * 0.08) * (1 + 0.18 * rapidCycle);
    const range = inRunVal('range');
    const critChance = Math.min(100, inRunVal('critChance') + ricochet * 10);
    const critMult = inRunVal('critMult');
    const multishot = Math.max(1, Math.floor(inRunVal('multishot')));
    const bounce = Math.max(0, Math.floor(inRunVal('bounce') + ricochet * 2));

    const maxHp = Math.round((inRunVal('maxHp') + wsLv('ws_maxHp') * 25) * (1 + 0.3 * aegis));
    const regen = inRunVal('regen') + wsLv('ws_regen') * 0.6;
    const armor = Math.min(75, inRunVal('armor') + wsLv('ws_armor') * 1.5 + aegis * 6);
    const knockback = inRunVal('knockback');
    const thorns = inRunVal('thorns');
    const orbs = Math.min(MAX_ORB_COUNT, Math.floor(inRunVal('orbs') + wsLv('ws_orbs') + orbitalArray));

    const cashBonus = (inRunVal('cashBonus') + wsLv('ws_cashBonus') * 0.08) * (1 + 0.25 * midas);
    const waveCash = Math.round(inRunVal('waveCash'));
    const coinBonus = (inRunVal('coinBonus') + wsLv('ws_coinBonus') * 0.1) * (1 + 0.2 * midas);
    const interest = inRunVal('interest');

    const skillHaste = Math.min(80, wsLv('ws_skillHaste') * 4 + chronoRelay * 15);
    const turretDamageMult = 1 + 0.25 * turretOverclock + 0.25 * arcConductor;
    const turretFireRateMult = 1 + 0.2 * turretOverclock;

    return {
      damage,
      fireRate,
      range,
      critChance,
      critMult,
      multishot,
      bounce,
      maxHp,
      regen,
      armor,
      knockback,
      thorns,
      orbs,
      cashBonus,
      waveCash,
      coinBonus,
      interest,
      skillHaste,
      turretDamageMult,
      turretFireRateMult,
      cryoShatterBonus: 0.35 * cryoShatter,
      shieldDamageMult: 1 + 0.65 * shieldBreaker,
      executionerMult: 1 + 0.45 * executioner,
      lifeLeechRatio: 0.025 * nanoLeech,
      empNovaOnHit: thornsNova > 0,
    };
  }

  private refreshSkillCooldownCaps(): void {
    const cdScale = 1 / (1 + this.fortressStats.skillHaste / 100);
    for (const type of SKILL_ORDER) {
      const baseCd = SKILL_DEFS[type].cooldown;
      const newMax = Math.max(4, baseCd * cdScale);
      const rt = this.skills[type];
      rt.maxCooldown = newMax;
      if (rt.cooldownRemaining > newMax) {
        rt.cooldownRemaining = newMax;
      }
    }
  }

  private syncOrbAngles(): void {
    const desired = this.fortressStats.orbs;
    if (this.orbAngles.length === desired) return;
    const baseAngle = this.orbAngles.length > 0 ? this.orbAngles[0] : 0;
    this.orbAngles = [];
    for (let i = 0; i < desired; i += 1) {
      this.orbAngles.push(baseAngle + (i * Math.PI * 2) / desired);
    }
  }

  public startRun(tier: number, save: SaveData): void {
    this.activeSave = save;
    this.tier = Math.max(1, Math.min(TIER_DEFS.length, Math.floor(tier)));
    this.workshopSnapshot = this.createEmptyWorkshopLevels();
    for (const def of WORKSHOP_UPGRADES) {
      this.workshopSnapshot[def.key] = save.workshopLevels[def.key] ?? 0;
    }

    this.upgradeLevels = this.createEmptyInRunLevels();
    this.perkStacks = {};
    this.perkChoices = [];
    this.slots = this.createSlots();
    this.skills = this.createInitialSkills();
    this.orbAngles = [];
    this.orbHitCooldowns.clear();

    this.enemies = [];
    this.projectiles = [];
    this.lasers = [];
    this.lightnings = [];
    this.shockwaves = [];
    this.particles = [];
    this.floatingTexts = [];

    this.fortressStats = this.computeFortressStats();
    this.refreshSkillCooldownCaps();
    this.syncOrbAngles();

    this.maxHp = this.fortressStats.maxHp;
    this.hp = this.maxHp;
    this.cash = 40 + (this.workshopSnapshot.ws_startCash ?? 0) * 35;
    this.totalCashEarned = this.cash;
    this.rawCoinsEarned = 0;
    this.coinsEarned = 0;
    this.kills = 0;
    this.bossKills = 0;
    this.runTime = 0;
    this.fireCooldown = 0;
    this.beamTextCooldown = 0;
    this.beamAngle = 0;
    this.fortressRotation = 0;
    this.focusEnemyId = null;
    this.lastRunSummary = null;
    this.tierUnlockNotified = false;
    this.unlockedTierDuringRun = false;
    this.runCommitted = false;
    this.lastWaveCheckpoint = null;

    this.wave = 1;
    this.waveBannerTimer = 0;
    this.bossAlertTimer = 0;
    this.wavePauseTimer = 0;
    this.awaitingPerkChoice = false;
    this.isPaused = false;
    this.isGameOver = false;
    this.isRunning = true;

    this.beginWave(1);
  }

  private cloneSnapshot(snapshot: ActiveRunSnapshot): ActiveRunSnapshot {
    const skills = {} as Record<SkillType, SavedSkillState>;
    for (const type of SKILL_ORDER) {
      const s = snapshot.skills[type];
      skills[type] = {
        cooldownRemaining: s?.cooldownRemaining ?? 0,
        activeRemaining: s?.activeRemaining ?? 0,
      };
    }

    return {
      ...snapshot,
      upgradeLevels: { ...snapshot.upgradeLevels },
      workshopSnapshot: { ...snapshot.workshopSnapshot },
      perkStacks: { ...snapshot.perkStacks },
      perkChoiceIds: [...snapshot.perkChoiceIds],
      slots: snapshot.slots.map((slot) => ({ ...slot })),
      skills,
    };
  }

  private captureCheckpointSnapshot(waveOverride?: number): ActiveRunSnapshot {
    const skills = {} as Record<SkillType, SavedSkillState>;
    for (const type of SKILL_ORDER) {
      const rt = this.skills[type];
      skills[type] = {
        cooldownRemaining: rt.cooldownRemaining,
        activeRemaining: rt.activeRemaining,
      };
    }

    const perkStacks: Partial<Record<PerkId, number>> = {};
    for (const [k, v] of Object.entries(this.perkStacks)) {
      if (typeof v === 'number' && v > 0) {
        perkStacks[k as PerkId] = v;
      }
    }

    return {
      tier: this.tier,
      wave: waveOverride ?? this.wave,
      runTime: this.runTime,
      gameSpeed: this.gameSpeed,
      hp: this.hp,
      cash: this.cash,
      totalCashEarned: this.totalCashEarned,
      coinsEarned: this.coinsEarned,
      rawCoinsEarned: this.rawCoinsEarned,
      kills: this.kills,
      bossKills: this.bossKills,
      upgradeLevels: { ...this.upgradeLevels },
      workshopSnapshot: { ...this.workshopSnapshot },
      perkStacks,
      awaitingPerkChoice: this.awaitingPerkChoice,
      perkChoiceIds: this.perkChoices.map((p) => p.id),
      slots: this.slots.map((slot) => ({
        turretType: slot.turretType,
        level: slot.level,
        totalInvested: slot.totalInvested,
      })),
      skills,
      tierUnlockNotified: this.tierUnlockNotified,
      unlockedTierDuringRun: this.unlockedTierDuringRun,
      savedAt: Date.now(),
    };
  }

  private recordCheckpoint(waveOverride?: number): ActiveRunSnapshot {
    const snapshot = this.captureCheckpointSnapshot(waveOverride);
    this.lastWaveCheckpoint = this.cloneSnapshot(snapshot);
    this.onCheckpoint?.(this.cloneSnapshot(snapshot));
    return snapshot;
  }

  public createCheckpoint(): ActiveRunSnapshot | null {
    if (!this.isRunning || this.isGameOver || !this.lastWaveCheckpoint) return null;
    return this.cloneSnapshot(this.lastWaveCheckpoint);
  }

  public persistCheckpoint(targetSave?: SaveData): ActiveRunSnapshot | null {
    const snapshot = this.createCheckpoint();
    if (!snapshot) return null;
    const save = targetSave ?? this.activeSave;
    if (save) {
      save.activeRun = this.cloneSnapshot(snapshot);
      saveGame(save);
    }
    return snapshot;
  }

  public resumeRun(snapshot: ActiveRunSnapshot, save: SaveData): void {
    this.activeSave = save;
    this.tier = Math.max(1, Math.min(TIER_DEFS.length, Math.floor(snapshot.tier)));
    this.wave = Math.max(1, Math.floor(snapshot.wave));
    this.runTime = snapshot.runTime;
    this.gameSpeed = snapshot.gameSpeed;
    this.cash = snapshot.cash;
    this.totalCashEarned = snapshot.totalCashEarned;
    this.rawCoinsEarned = Math.max(snapshot.coinsEarned, snapshot.rawCoinsEarned);
    this.coinsEarned = Math.floor(this.rawCoinsEarned);
    this.kills = snapshot.kills;
    this.bossKills = snapshot.bossKills;

    this.upgradeLevels = this.createEmptyInRunLevels();
    for (const def of IN_RUN_UPGRADES) {
      this.upgradeLevels[def.key] = Math.max(
        0,
        Math.min(def.maxLevel, Math.floor(snapshot.upgradeLevels[def.key] ?? 0)),
      );
    }

    this.workshopSnapshot = this.createEmptyWorkshopLevels();
    for (const def of WORKSHOP_UPGRADES) {
      this.workshopSnapshot[def.key] = Math.max(
        0,
        Math.min(def.maxLevel, Math.floor(snapshot.workshopSnapshot[def.key] ?? 0)),
      );
    }

    this.perkStacks = {};
    for (const [id, count] of Object.entries(snapshot.perkStacks)) {
      if (
        Object.prototype.hasOwnProperty.call(PERK_MAP, id) &&
        typeof count === 'number' &&
        count > 0
      ) {
        this.perkStacks[id as PerkId] = Math.min(PERK_MAP[id].maxStacks, Math.floor(count));
      }
    }

    this.tierUnlockNotified = snapshot.tierUnlockNotified;
    this.unlockedTierDuringRun = snapshot.unlockedTierDuringRun;
    this.isRunning = true;
    this.isGameOver = false;
    this.runCommitted = false;
    this.lastRunSummary = null;
    this.focusEnemyId = null;

    this.waveBannerTimer = 0;
    this.bossAlertTimer = 0;
    this.wavePauseTimer = 0;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.fireCooldown = 0;
    this.beamTextCooldown = 0;
    this.beamAngle = 0;
    this.fortressRotation = 0;

    this.enemies = [];
    this.projectiles = [];
    this.lasers = [];
    this.lightnings = [];
    this.shockwaves = [];
    this.particles = [];
    this.floatingTexts = [];
    this.orbHitCooldowns.clear();

    this.slots = this.createSlots();
    for (let i = 0; i < this.slots.length; i += 1) {
      const savedSlot = snapshot.slots[i];
      if (
        savedSlot &&
        savedSlot.turretType !== null &&
        Object.prototype.hasOwnProperty.call(TURRET_DEFS, savedSlot.turretType) &&
        savedSlot.level > 0
      ) {
        const maxLevel = TURRET_DEFS[savedSlot.turretType].levels.length;
        this.slots[i].turretType = savedSlot.turretType;
        this.slots[i].level = Math.min(maxLevel, Math.floor(savedSlot.level));
        this.slots[i].totalInvested = savedSlot.totalInvested;
        this.slots[i].cooldown = 0;
        this.slots[i].targetId = null;
        this.slots[i].lockDuration = 0;
      }
    }

    this.fortressStats = this.computeFortressStats();
    this.maxHp = this.fortressStats.maxHp;
    this.hp = Math.max(1, Math.min(this.maxHp, snapshot.hp));
    this.orbAngles = [];
    this.syncOrbAngles();

    this.skills = this.createInitialSkills();
    this.refreshSkillCooldownCaps();
    for (const type of SKILL_ORDER) {
      const savedSkill = snapshot.skills[type];
      if (savedSkill) {
        const rt = this.skills[type];
        rt.cooldownRemaining = Math.max(0, Math.min(rt.maxCooldown, savedSkill.cooldownRemaining));
        rt.activeRemaining = Math.max(0, Math.min(rt.duration, savedSkill.activeRemaining));
      }
    }

    const restoredPerks = snapshot.perkChoiceIds
      .filter((id) => Object.prototype.hasOwnProperty.call(PERK_MAP, id))
      .map((id) => PERK_MAP[id]);

    if (snapshot.awaitingPerkChoice && restoredPerks.length > 0) {
      this.perkChoices = restoredPerks;
      this.awaitingPerkChoice = true;
      this.isPaused = false;
      this.lastWaveCheckpoint = this.cloneSnapshot(snapshot);
      this.onPerkDraft?.();
    } else {
      this.awaitingPerkChoice = false;
      this.perkChoices = [];
      this.isPaused = true;
      this.beginWave(this.wave, { skipCheckpoint: true });
      this.lastWaveCheckpoint = {
        ...this.cloneSnapshot(snapshot),
        tierUnlockNotified: this.tierUnlockNotified,
        unlockedTierDuringRun: this.unlockedTierDuringRun,
      };
    }
  }

  public returnToLobbyWithoutEnding(): void {
    this.isRunning = false;
    this.isPaused = false;
    this.awaitingPerkChoice = false;
    this.focusEnemyId = null;
    this.spawnQueue = [];
    this.enemies = [];
    this.projectiles = [];
    this.lasers = [];
    this.lightnings = [];
    this.shockwaves = [];
    this.particles = [];
    this.floatingTexts = [];
    this.orbHitCooldowns.clear();
  }

  /**
   * Re-binds the target SaveData object committed at tier unlock / game over without
   * altering the active run's snapshotted workshop stats or combat state.
   */
  public setActiveSave(save: SaveData): void {
    if (this.activeSave !== null) {
      this.activeSave = save;
    }
  }

  public setGameSpeed(speed: GameSpeed): void {
    this.gameSpeed = speed;
  }

  public setPaused(paused: boolean): void {
    if (!this.isRunning || this.isGameOver) return;
    this.isPaused = paused;
  }

  private getSingleUpgradeCost(key: InRunUpgradeKey, level: number): number {
    const def = IN_RUN_UPGRADE_MAP[key];
    return Math.round(def.baseCost * Math.pow(def.costGrowth, level));
  }

  public getUpgradeQuote(key: InRunUpgradeKey, mult: BuyMultiplier): UpgradeQuote {
    const def = IN_RUN_UPGRADE_MAP[key];
    const level = this.upgradeLevels[key] ?? 0;
    const maxLevel = def.maxLevel;
    const currentVal = this.fortressStats[key];
    const valueAtLevel = (targetLv: number): number =>
      this.computeFortressStats({ [key]: targetLv })[key];

    if (level >= maxLevel) {
      return {
        count: 0,
        cost: 0,
        canAfford: false,
        currentVal,
        nextVal: currentVal,
        isMaxed: true,
        level,
        maxLevel,
      };
    }

    const remaining = maxLevel - level;

    if (mult === 1) {
      const cost = this.getSingleUpgradeCost(key, level);
      return {
        count: 1,
        cost,
        canAfford: this.cash >= cost,
        currentVal,
        nextVal: valueAtLevel(level + 1),
        isMaxed: false,
        level,
        maxLevel,
      };
    }

    if (mult === 5) {
      const count = Math.min(5, remaining);
      let cost = 0;
      for (let i = 0; i < count; i += 1) {
        cost += this.getSingleUpgradeCost(key, level + i);
      }
      return {
        count,
        cost,
        canAfford: this.cash >= cost,
        currentVal,
        nextVal: valueAtLevel(level + count),
        isMaxed: false,
        level,
        maxLevel,
      };
    }

    // mult === 'max'
    let count = 0;
    let cost = 0;
    while (count < remaining) {
      const stepCost = this.getSingleUpgradeCost(key, level + count);
      if (cost + stepCost > this.cash) break;
      cost += stepCost;
      count += 1;
    }

    if (count === 0) {
      const firstCost = this.getSingleUpgradeCost(key, level);
      return {
        count: 1,
        cost: firstCost,
        canAfford: false,
        currentVal,
        nextVal: valueAtLevel(level + 1),
        isMaxed: false,
        level,
        maxLevel,
      };
    }

    return {
      count,
      cost,
      canAfford: true,
      currentVal,
      nextVal: valueAtLevel(level + count),
      isMaxed: false,
      level,
      maxLevel,
    };
  }

  public buyUpgrade(key: InRunUpgradeKey, mult: BuyMultiplier): boolean {
    if (!this.isRunning || this.isGameOver) return false;
    const quote = this.getUpgradeQuote(key, mult);
    if (quote.isMaxed || !quote.canAfford || quote.count <= 0) return false;

    const prevMaxHp = this.fortressStats.maxHp;
    this.cash -= quote.cost;
    this.upgradeLevels[key] = (this.upgradeLevels[key] ?? 0) + quote.count;
    this.fortressStats = this.computeFortressStats();

    if (key === 'maxHp') {
      const gained = Math.max(0, this.fortressStats.maxHp - prevMaxHp);
      this.maxHp = this.fortressStats.maxHp;
      this.hp = Math.min(this.maxHp, this.hp + gained);
    } else if (key === 'orbs') {
      this.syncOrbAngles();
    }

    this.audio?.playUpgrade();
    return true;
  }

  public buildTurret(slotIndex: number, type: TurretType): boolean {
    if (!this.isRunning || this.isGameOver) return false;
    const slot = this.slots[slotIndex];
    if (!slot || slot.turretType !== null) return false;

    const def = TURRET_DEFS[type];
    const cost = def.levels[0].cost;
    if (this.cash < cost) return false;

    this.cash -= cost;
    slot.turretType = type;
    slot.level = 1;
    slot.totalInvested = cost;
    slot.cooldown = 0;
    slot.targetId = null;
    slot.lockDuration = 0;

    this.pushShockwave(slot.x, slot.y, 34, def.color, 2.5, 0.35);
    this.audio?.playUpgrade();
    return true;
  }

  public getTurretUpgradeCost(slotIndex: number): number | null {
    const slot = this.slots[slotIndex];
    if (!slot || slot.turretType === null) return null;
    const def = TURRET_DEFS[slot.turretType];
    if (slot.level >= def.levels.length) return null;
    return def.levels[slot.level].cost;
  }

  public getTurretSellValue(slotIndex: number): number {
    const slot = this.slots[slotIndex];
    if (!slot || slot.turretType === null) return 0;
    return Math.round(slot.totalInvested * SELL_REFUND_RATIO);
  }

  public upgradeTurret(slotIndex: number): boolean {
    if (!this.isRunning || this.isGameOver) return false;
    const slot = this.slots[slotIndex];
    if (!slot || slot.turretType === null) return false;

    const cost = this.getTurretUpgradeCost(slotIndex);
    if (cost === null || this.cash < cost) return false;

    this.cash -= cost;
    slot.level += 1;
    slot.totalInvested += cost;
    const def = TURRET_DEFS[slot.turretType];
    this.pushShockwave(slot.x, slot.y, 38, def.color, 2.5, 0.35);
    this.audio?.playUpgrade();
    return true;
  }

  public sellTurret(slotIndex: number): boolean {
    if (!this.isRunning || this.isGameOver) return false;
    const slot = this.slots[slotIndex];
    if (!slot || slot.turretType === null) return false;

    const refund = this.getTurretSellValue(slotIndex);
    this.cash += refund;
    this.pushFloatingText(slot.x, slot.y - 10, `+$${formatNum(refund)}`, '#52f29c', false);
    this.pushBurst(slot.x, slot.y, TURRET_DEFS[slot.turretType].color, 10, 90);

    slot.turretType = null;
    slot.level = 0;
    slot.totalInvested = 0;
    slot.cooldown = 0;
    slot.targetId = null;
    slot.lockDuration = 0;
    this.audio?.playUpgrade();
    return true;
  }

  public activateSkill(type: SkillType): boolean {
    if (!this.isRunning || this.isPaused || this.isGameOver || this.awaitingPerkChoice) return false;
    const rt = this.skills[type];
    if (!rt || rt.cooldownRemaining > 0) return false;

    rt.cooldownRemaining = rt.maxCooldown;
    rt.activeRemaining = rt.duration;
    this.audio?.playSkill(type);

    if (type === 'emp') {
      this.pushShockwave(0, 0, ARENA_RADIUS, SKILL_DEFS.emp.color, 6, 0.65);
      this.pushShockwave(0, 0, ARENA_RADIUS * 0.72, '#00e5ff', 3.5, 0.5);
      const snapshot = [...this.enemies];
      for (const enemy of snapshot) {
        if (enemy.hp <= 0) continue;
        enemy.stunTimer = Math.max(enemy.stunTimer, SKILL_DEFS.emp.duration);
        if (enemy.shield > 0) {
          enemy.shield = Math.max(0, enemy.shield - enemy.maxShield * 0.5);
        }
        const dist = Math.hypot(enemy.x, enemy.y) || 1;
        const push = 95 * (1 - enemy.knockbackResist);
        enemy.vx += (enemy.x / dist) * push;
        enemy.vy += (enemy.y / dist) * push;
        this.damageEnemy(enemy, this.fortressStats.damage * 1.4, {
          color: '#38f9d7',
          knockback: 0,
          showText: true,
        });
      }
    } else if (type === 'beam') {
      this.beamAngle = -Math.PI / 2;
      this.beamTextCooldown = 0;
      this.pushShockwave(0, 0, 95, SKILL_DEFS.beam.color, 4, 0.45);
    } else if (type === 'overdrive') {
      this.pushShockwave(0, 0, 115, SKILL_DEFS.overdrive.color, 4.5, 0.5);
    }

    return true;
  }

  public selectPerk(perkId: PerkId): boolean {
    if (!this.awaitingPerkChoice) return false;
    const def = PERK_MAP[perkId];
    if (!def) return false;
    if (!this.perkChoices.some((p) => p.id === perkId)) return false;

    const prevMaxHp = this.fortressStats.maxHp;
    this.perkStacks[perkId] = (this.perkStacks[perkId] ?? 0) + 1;
    this.fortressStats = this.computeFortressStats();
    this.refreshSkillCooldownCaps();

    if (perkId === 'aegis_core') {
      const gained = Math.max(0, this.fortressStats.maxHp - prevMaxHp);
      this.maxHp = this.fortressStats.maxHp;
      this.hp = Math.min(this.maxHp, this.hp + gained);
    } else if (perkId === 'orbital_array') {
      this.syncOrbAngles();
    }

    this.perkChoices = [];
    this.awaitingPerkChoice = false;
    this.audio?.playPerkSelect();

    this.wave += 1;
    this.beginWave(this.wave);
    return true;
  }

  public findSlotAt(wx: number, wy: number, threshold = 24): number | null {
    let bestIndex: number | null = null;
    let bestDist = threshold;
    for (const slot of this.slots) {
      const d = Math.hypot(wx - slot.x, wy - slot.y);
      if (d <= bestDist) {
        bestDist = d;
        bestIndex = slot.index;
      }
    }
    return bestIndex;
  }

  public focusEnemyAt(wx: number, wy: number, threshold = 24): number | null {
    let bestId: number | null = null;
    let bestScore = Infinity;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const d = Math.hypot(wx - enemy.x, wy - enemy.y);
      if (d <= enemy.radius + threshold && d < bestScore) {
        bestScore = d;
        bestId = enemy.id;
      }
    }
    this.focusEnemyId = bestId;
    return bestId;
  }

  public update(dt: number): void {
    if (!this.isRunning || this.isPaused || this.isGameOver || this.awaitingPerkChoice) return;
    const clamped = Math.min(MAX_DT, Math.max(0, dt));
    if (clamped <= 0) return;

    let remaining = clamped * this.gameSpeed;
    while (remaining > 0.00001) {
      const stepDt = Math.min(SUBSTEP_DT, remaining);
      this.step(stepDt);
      remaining -= stepDt;
      if (this.isGameOver || this.awaitingPerkChoice) break;
    }
  }

  private step(dt: number): void {
    this.runTime += dt;
    if (this.waveBannerTimer > 0) this.waveBannerTimer = Math.max(0, this.waveBannerTimer - dt);
    if (this.bossAlertTimer > 0) this.bossAlertTimer = Math.max(0, this.bossAlertTimer - dt);

    // Skills timers
    for (const type of SKILL_ORDER) {
      const rt = this.skills[type];
      if (rt.cooldownRemaining > 0) rt.cooldownRemaining = Math.max(0, rt.cooldownRemaining - dt);
      if (rt.activeRemaining > 0) rt.activeRemaining = Math.max(0, rt.activeRemaining - dt);
    }

    const overdriveActive = this.skills.overdrive.activeRemaining > 0;
    this.fortressRotation += dt * (overdriveActive ? 1.6 : 0.42);

    // Passive HP regen
    if (this.hp < this.maxHp && this.fortressStats.regen > 0) {
      this.hp = Math.min(this.maxHp, this.hp + this.fortressStats.regen * dt);
    }

    // Active orbital beams
    if (this.skills.beam.activeRemaining > 0) {
      this.updateOrbitalBeams(dt);
    }

    // Wave spawning or breather
    if (this.wavePauseTimer > 0) {
      this.wavePauseTimer -= dt;
      if (this.wavePauseTimer <= 0) {
        this.wave += 1;
        this.beginWave(this.wave);
      }
    } else if (this.spawnQueue.length > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const nextType = this.spawnQueue.shift()!;
        this.spawnEnemy(nextType);
        this.spawnTimer = this.spawnInterval;
      }
    }

    // Fortress primary auto-fire
    this.updateFortressFire(dt, overdriveActive);

    // Satellite turrets
    this.updateTurrets(dt);

    // Orbiting energy orbs
    this.updateOrbs(dt);

    // Projectiles
    this.updateProjectiles(dt);

    // Enemies
    this.updateEnemies(dt);

    // Remove dead enemies cleanly & clear stale focus
    this.cleanupEntities();

    // Visual decay
    this.updateVisuals(dt);

    // Check wave completion
    if (
      !this.isGameOver &&
      this.wavePauseTimer <= 0 &&
      this.spawnQueue.length === 0 &&
      this.enemies.length === 0
    ) {
      this.onWaveCleared();
    }
  }

  private beginWave(waveNum: number, options?: { skipCheckpoint?: boolean }): void {
    const isBossWave = waveNum % BOSS_WAVE_INTERVAL === 0;
    const count = Math.min(48, Math.round(6 + waveNum * 2.1));
    const unlockedPool = (Object.keys(ENEMY_DEFS) as EnemyType[]).filter(
      (type) =>
        type !== 'boss' &&
        type !== 'mini_shard' &&
        ENEMY_DEFS[type].unlockWave <= waveNum,
    );

    const queue: EnemyType[] = [];
    for (let i = 0; i < count; i += 1) {
      const picked = this.pickWeightedEnemy(unlockedPool, waveNum);
      queue.push(picked);
    }

    if (isBossWave) {
      const insertAt = Math.min(queue.length, Math.max(1, Math.floor(queue.length * 0.25)));
      queue.splice(insertAt, 0, 'boss');
      this.bossAlertTimer = 2.8;
      this.audio?.playBossAlert();
    }

    this.spawnQueue = queue;
    this.spawnInterval = Math.max(0.26, 1.1 - waveNum * 0.025);
    this.spawnTimer = 0.25;
    this.waveBannerTimer = 1.65;

    if (
      !this.tierUnlockNotified &&
      waveNum >= TIER_UNLOCK_WAVE &&
      this.tier < TIER_DEFS.length &&
      (!this.activeSave || this.activeSave.unlockedTier <= this.tier)
    ) {
      this.tierUnlockNotified = true;
      if (this.activeSave) {
        this.activeSave.unlockedTier = this.tier + 1;
        this.unlockedTierDuringRun = true;
        saveGame(this.activeSave);
      }
      this.onTierUnlocked?.(this.tier + 1);
    }

    this.onWaveStart?.(waveNum, isBossWave);

    if (!options?.skipCheckpoint && this.isRunning && !this.isGameOver && !this.awaitingPerkChoice) {
      this.recordCheckpoint(waveNum);
    }
  }

  private pickWeightedEnemy(pool: EnemyType[], waveNum: number): EnemyType {
    if (pool.length === 0) return 'basic';
    let totalWeight = 0;
    const weights: Array<{ type: EnemyType; weight: number }> = [];
    for (const type of pool) {
      let w = 10;
      if (type === 'basic') w = Math.max(8, 28 - waveNum * 0.5);
      else if (type === 'fast') w = 14;
      else if (type === 'tank') w = 9 + Math.min(8, waveNum * 0.25);
      else if (type === 'ranged') w = 8 + Math.min(6, waveNum * 0.15);
      else if (type === 'splitter') w = 9 + Math.min(6, waveNum * 0.15);
      else if (type === 'shielded') w = 8 + Math.min(7, waveNum * 0.2);
      weights.push({ type, weight: w });
      totalWeight += w;
    }
    let roll = Math.random() * totalWeight;
    for (const entry of weights) {
      roll -= entry.weight;
      if (roll <= 0) return entry.type;
    }
    return pool[0];
  }

  private spawnEnemy(type: EnemyType, overrideX?: number, overrideY?: number): EnemyEntity {
    const def = ENEMY_DEFS[type];
    const tierDef = getTierDef(this.tier);
    const hpScale = tierDef.hpMult * Math.pow(1.135, this.wave - 1);
    const dmgScale = tierDef.damageMult * Math.pow(1.075, this.wave - 1);
    const speedScale = tierDef.speedMult * (1 + Math.min(0.45, (this.wave - 1) * 0.009));
    const cashScale = tierDef.cashMult * (1 + (this.wave - 1) * 0.05);
    const coinScale = tierDef.coinMult * (1 + (this.wave - 1) * 0.06);

    const angle = Math.random() * Math.PI * 2;
    const spawnDist = ARENA_RADIUS - 4;
    const x = overrideX ?? Math.cos(angle) * spawnDist;
    const y = overrideY ?? Math.sin(angle) * spawnDist;

    const maxHp = Math.max(1, Math.round(def.baseHp * hpScale));
    const maxShield = def.shieldRatio ? Math.round(maxHp * def.shieldRatio) : 0;

    const enemy: EnemyEntity = {
      id: this.nextEntityId++,
      type,
      x,
      y,
      vx: 0,
      vy: 0,
      radius: def.radius,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      speed: def.baseSpeed * speedScale,
      damage: Math.max(1, Math.round(def.baseDamage * dmgScale)),
      cashReward: Math.max(1, Math.round(def.cashReward * cashScale)),
      coinReward: def.coinReward * coinScale,
      attackCooldown: def.attackCooldown ? def.attackCooldown * 0.65 : 0.25,
      slowTimer: 0,
      slowFactor: 0,
      stunTimer: 0,
      knockbackResist: def.knockbackResist,
      color: def.color,
      hitFlash: 0,
    };

    this.enemies.push(enemy);
    return enemy;
  }

  private onWaveCleared(): void {
    const tierDef = getTierDef(this.tier);
    const interestRaw = Math.floor(this.cash * (this.fortressStats.interest / 100));
    const interestCap = Math.round(this.fortressStats.waveCash * 12 + 400);
    const interestBonus = Math.min(interestCap, interestRaw);
    const waveReward = Math.round(this.fortressStats.waveCash * tierDef.cashMult) + interestBonus;

    this.cash += waveReward;
    this.totalCashEarned += waveReward;
    const coinBonus = Math.max(
      1,
      Math.round((1 + this.wave * 0.35) * this.fortressStats.coinBonus * tierDef.coinMult),
    );
    this.rawCoinsEarned += coinBonus;
    this.coinsEarned = Math.floor(this.rawCoinsEarned);

    this.pushFloatingText(0, -FORTRESS_RADIUS - 18, `+$${formatNum(waveReward)}`, '#52f29c', true);
    this.pushShockwave(0, 0, FORTRESS_RADIUS + 40, '#38f9d7', 2, 0.45);

    if (this.wave % PERK_WAVE_INTERVAL === 0) {
      this.openPerkDraft();
    } else {
      this.wavePauseTimer = 0.85;
    }
  }

  public hasAvailablePerks(): boolean {
    return PERK_DEFS.some((p) => (this.perkStacks[p.id] ?? 0) < p.maxStacks);
  }

  private openPerkDraft(): void {
    const available = PERK_DEFS.filter(
      (p) => (this.perkStacks[p.id] ?? 0) < p.maxStacks,
    );
    if (available.length === 0) {
      // All perks are maxed out: grant a fallback economy bonus and continue without softlocking.
      const tierDef = getTierDef(this.tier);
      const bonusCash = Math.max(50, Math.round(this.fortressStats.waveCash * 2 * tierDef.cashMult));
      const bonusCoins = Math.max(2, Math.round(5 * this.fortressStats.coinBonus * tierDef.coinMult));
      this.cash += bonusCash;
      this.totalCashEarned += bonusCash;
      this.rawCoinsEarned += bonusCoins;
      this.coinsEarned = Math.floor(this.rawCoinsEarned);
      this.pushFloatingText(0, -FORTRESS_RADIUS - 32, `+$${formatNum(bonusCash)} +◈${bonusCoins}`, '#ffd166', true);
      this.wavePauseTimer = 0.6;
      return;
    }

    const picked: PerkDef[] = [];
    const pool = [...available];
    while (picked.length < 3 && pool.length > 0) {
      const weights = pool.map((p) => (p.rarity === 'epic' ? 1 : p.rarity === 'rare' ? 2.2 : 4));
      const total = weights.reduce((a, b) => a + b, 0);
      let roll = Math.random() * total;
      let chosenIdx = 0;
      for (let i = 0; i < pool.length; i += 1) {
        roll -= weights[i];
        if (roll <= 0) {
          chosenIdx = i;
          break;
        }
      }
      picked.push(pool.splice(chosenIdx, 1)[0]);
    }

    this.perkChoices = picked;
    this.awaitingPerkChoice = true;
    this.recordCheckpoint();
    this.onPerkDraft?.();
  }

  private updateOrbitalBeams(dt: number): void {
    const sweepSpeed = (Math.PI * 2 * 1.45) / SKILL_DEFS.beam.duration;
    this.beamAngle += sweepSpeed * dt;
    this.beamTextCooldown -= dt;
    const showText = this.beamTextCooldown <= 0;
    if (showText) this.beamTextCooldown = 0.22;

    const dirX = Math.cos(this.beamAngle);
    const dirY = Math.sin(this.beamAngle);
    const dps = this.fortressStats.damage * 4.6;

    const enemiesSnapshot = [...this.enemies];
    for (const enemy of enemiesSnapshot) {
      if (enemy.hp <= 0) continue;
      // Distance to infinite line through origin along beamAngle (twin 180-deg rays cover both sides)
      const cross = Math.abs(enemy.x * dirY - enemy.y * dirX);
      if (cross <= enemy.radius + BEAM_HALF_WIDTH) {
        this.damageEnemy(enemy, dps * dt, {
          color: '#ff2ec4',
          knockback: 28 * dt,
          showText,
        });
      }
    }
  }

  private getPrioritizedTargets(originX: number, originY: number, range: number, maxCount: number): EnemyEntity[] {
    const candidates: Array<{ enemy: EnemyEntity; dist: number; isFocus: boolean }> = [];
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;
      const d = Math.hypot(enemy.x - originX, enemy.y - originY);
      if (d <= range + enemy.radius) {
        candidates.push({
          enemy,
          dist: d,
          isFocus: this.focusEnemyId !== null && enemy.id === this.focusEnemyId,
        });
      }
    }
    candidates.sort((a, b) => {
      if (a.isFocus !== b.isFocus) return a.isFocus ? -1 : 1;
      return a.dist - b.dist;
    });
    return candidates.slice(0, maxCount).map((c) => c.enemy);
  }

  private updateFortressFire(dt: number, overdriveActive: boolean): void {
    this.fireCooldown -= dt;
    if (this.fireCooldown > 0) return;

    const targets = this.getPrioritizedTargets(0, 0, this.fortressStats.range, this.fortressStats.multishot);
    if (targets.length === 0) return;

    const effectiveRate = this.fortressStats.fireRate * (overdriveActive ? 2 : 1);
    this.fireCooldown = 1 / Math.max(0.25, effectiveRate);

    const critBonus = overdriveActive ? 25 : 0;
    const plasmaStacks = this.perkStacks.plasma_blast ?? 0;
    const splashRadius = plasmaStacks > 0 ? 38 + plasmaStacks * 8 : 0;

    for (const target of targets) {
      const dx = target.x;
      const dy = target.y;
      const dist = Math.hypot(dx, dy) || 1;
      const speed = 440;
      const isCrit = Math.random() * 100 < Math.min(100, this.fortressStats.critChance + critBonus);
      const damage = this.fortressStats.damage * (isCrit ? this.fortressStats.critMult : 1);

      this.projectiles.push({
        id: this.nextEntityId++,
        x: (dx / dist) * (FORTRESS_RADIUS - 4),
        y: (dy / dist) * (FORTRESS_RADIUS - 4),
        vx: (dx / dist) * speed,
        vy: (dy / dist) * speed,
        damage,
        isCrit,
        color: isCrit ? '#ffd166' : overdriveActive ? '#ffbe0b' : '#00e5ff',
        radius: isCrit ? 5 : 4,
        splashRadius,
        slowFactor: 0,
        slowDuration: 0,
        bouncesLeft: this.fortressStats.bounce,
        hitIds: [],
        fromEnemy: false,
        homingTargetId: null,
      });
    }

    this.audio?.playShoot();
  }

  private updateTurrets(dt: number): void {
    const dmgMult = this.fortressStats.turretDamageMult;
    const rateMult = this.fortressStats.turretFireRateMult;
    const arcBonusChains = (this.perkStacks.arc_conductor ?? 0) * 2;

    for (const slot of this.slots) {
      if (!slot.turretType || slot.level <= 0) continue;
      const def = TURRET_DEFS[slot.turretType];
      const stats = def.levels[Math.min(def.levels.length - 1, slot.level - 1)];

      const target = this.getPrioritizedTargets(slot.x, slot.y, stats.range, 1)[0];
      if (!target) {
        slot.targetId = null;
        slot.lockDuration = 0;
        slot.cooldown = Math.max(0, slot.cooldown - dt * rateMult);
        continue;
      }

      if (slot.turretType === 'laser') {
        if (slot.targetId === target.id) {
          slot.lockDuration += dt;
        } else {
          slot.targetId = target.id;
          slot.lockDuration = 0;
        }
        const rampMax = stats.rampMaxMult ?? 2;
        const ramp = 1 + Math.min(1, slot.lockDuration / 2.2) * (rampMax - 1);
        const dps = stats.damage * dmgMult * ramp;
        this.damageEnemy(target, dps * dt, {
          color: def.color,
          knockback: 8 * dt,
          showText: false,
        });
        this.pushLaser(slot.x, slot.y, target.x, target.y, def.color, 2 + Math.min(2.5, ramp * 0.7), 0.08);
        this.audio?.playLaser();
        continue;
      }

      slot.targetId = target.id;
      slot.cooldown -= dt * rateMult;
      if (slot.cooldown > 0) continue;
      slot.cooldown = 1 / Math.max(0.1, stats.fireRate);

      const dx = target.x - slot.x;
      const dy = target.y - slot.y;
      const dist = Math.hypot(dx, dy) || 1;

      if (slot.turretType === 'pulse') {
        const speed = 470;
        this.projectiles.push({
          id: this.nextEntityId++,
          x: slot.x + (dx / dist) * 10,
          y: slot.y + (dy / dist) * 10,
          vx: (dx / dist) * speed,
          vy: (dy / dist) * speed,
          damage: stats.damage * dmgMult,
          isCrit: false,
          color: def.color,
          radius: 3.5,
          splashRadius: 0,
          slowFactor: 0,
          slowDuration: 0,
          bouncesLeft: 0,
          hitIds: [],
          fromEnemy: false,
          homingTargetId: null,
        });
        this.audio?.playShoot();
      } else if (slot.turretType === 'missile') {
        const speed = 260;
        this.projectiles.push({
          id: this.nextEntityId++,
          x: slot.x + (dx / dist) * 10,
          y: slot.y + (dy / dist) * 10,
          vx: (dx / dist) * speed,
          vy: (dy / dist) * speed,
          damage: stats.damage * dmgMult,
          isCrit: false,
          color: def.color,
          radius: 5.5,
          splashRadius: stats.splashRadius ?? 50,
          slowFactor: 0,
          slowDuration: 0,
          bouncesLeft: 0,
          hitIds: [],
          fromEnemy: false,
          homingTargetId: target.id,
        });
        this.audio?.playMissile();
      } else if (slot.turretType === 'cryo') {
        const speed = 330;
        this.projectiles.push({
          id: this.nextEntityId++,
          x: slot.x + (dx / dist) * 10,
          y: slot.y + (dy / dist) * 10,
          vx: (dx / dist) * speed,
          vy: (dy / dist) * speed,
          damage: stats.damage * dmgMult,
          isCrit: false,
          color: def.color,
          radius: 5,
          splashRadius: stats.splashRadius ?? 50,
          slowFactor: stats.slowFactor ?? 0.35,
          slowDuration: stats.slowDuration ?? 2.2,
          bouncesLeft: 0,
          hitIds: [],
          fromEnemy: false,
          homingTargetId: null,
        });
        this.audio?.playCryo();
      } else if (slot.turretType === 'tesla') {
        this.fireTeslaChain(
          slot.x,
          slot.y,
          target,
          stats.damage * dmgMult,
          (stats.chainCount ?? 3) + arcBonusChains,
          stats.chainRange ?? 90,
          def.color,
        );
      }
    }
  }

  private fireTeslaChain(
    originX: number,
    originY: number,
    firstTarget: EnemyEntity,
    damage: number,
    maxChains: number,
    chainRange: number,
    color: string,
  ): void {
    const visited = new Set<number>();
    const points: Array<{ x: number; y: number }> = [{ x: originX, y: originY }];
    let current: EnemyEntity | undefined = firstTarget;
    let remaining = maxChains;
    let currentDamage = damage;

    while (current && remaining > 0) {
      visited.add(current.id);
      points.push({ x: current.x, y: current.y });
      this.damageEnemy(current, currentDamage, {
        color,
        knockback: 8,
        bonusShieldMult: 1.65,
        showText: remaining === maxChains,
      });

      remaining -= 1;
      currentDamage *= 0.85;
      if (remaining <= 0) break;

      let nextEnemy: EnemyEntity | undefined;
      let bestDist = chainRange;
      for (const candidate of this.enemies) {
        if (candidate.hp <= 0 || visited.has(candidate.id)) continue;
        const d = Math.hypot(candidate.x - current.x, candidate.y - current.y);
        if (d <= bestDist) {
          bestDist = d;
          nextEnemy = candidate;
        }
      }
      current = nextEnemy;
    }

    this.pushLightning(points, color, 0.16);
    this.audio?.playTesla();
  }

  private updateOrbs(dt: number): void {
    if (this.orbAngles.length === 0) return;

    // Decay hit cooldowns
    for (const [id, cd] of this.orbHitCooldowns.entries()) {
      const next = cd - dt;
      if (next <= 0) this.orbHitCooldowns.delete(id);
      else this.orbHitCooldowns.set(id, next);
    }

    const angularSpeed = 2.35;
    const orbDamage = Math.max(12, this.fortressStats.damage * 1.2);
    const orbKb = this.fortressStats.knockback + 28;

    for (let i = 0; i < this.orbAngles.length; i += 1) {
      this.orbAngles[i] += angularSpeed * dt;
      const ox = Math.cos(this.orbAngles[i]) * ORB_ORBIT_RADIUS;
      const oy = Math.sin(this.orbAngles[i]) * ORB_ORBIT_RADIUS;

      const enemiesSnapshot = [...this.enemies];
      for (const enemy of enemiesSnapshot) {
        if (enemy.hp <= 0) continue;
        if (this.orbHitCooldowns.has(enemy.id)) continue;
        const dist = Math.hypot(enemy.x - ox, enemy.y - oy);
        if (dist <= enemy.radius + ORB_RADIUS + 2) {
          this.orbHitCooldowns.set(enemy.id, 0.42);
          this.damageEnemy(enemy, orbDamage, {
            color: '#00f5d4',
            knockback: orbKb,
            showText: true,
          });
          this.pushBurst(ox, oy, '#00f5d4', 5, 65);
        }
      }
    }
  }

  private updateProjectiles(dt: number): void {
    const alive: ProjectileEntity[] = [];

    for (const p of this.projectiles) {
      // Homing steering for missiles
      if (!p.fromEnemy && p.homingTargetId !== null) {
        const target = this.enemies.find((e) => e.id === p.homingTargetId && e.hp > 0);
        if (target) {
          const speed = Math.hypot(p.vx, p.vy) || 260;
          const dx = target.x - p.x;
          const dy = target.y - p.y;
          const d = Math.hypot(dx, dy) || 1;
          const desiredVx = (dx / d) * speed;
          const desiredVy = (dy / d) * speed;
          const blend = Math.min(1, dt * 8);
          p.vx += (desiredVx - p.vx) * blend;
          p.vy += (desiredVy - p.vy) * blend;
          const norm = Math.hypot(p.vx, p.vy) || 1;
          p.vx = (p.vx / norm) * speed;
          p.vy = (p.vy / norm) * speed;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (Math.hypot(p.x, p.y) > ARENA_RADIUS + 42) {
        continue;
      }

      if (p.fromEnemy) {
        if (Math.hypot(p.x, p.y) <= FORTRESS_RADIUS + p.radius) {
          this.applyFortressDamage(p.damage, null);
          this.pushBurst(p.x, p.y, p.color, 5, 70);
          continue;
        }
        alive.push(p);
        continue;
      }

      let consumed = false;
      for (const enemy of this.enemies) {
        if (enemy.hp <= 0 || p.hitIds.includes(enemy.id)) continue;
        const dist = Math.hypot(enemy.x - p.x, enemy.y - p.y);
        if (dist > enemy.radius + p.radius) continue;

        p.hitIds.push(enemy.id);

        if (p.splashRadius > 0) {
          const isCryo = p.slowFactor > 0;
          const isPrimaryPlasma = !isCryo && p.homingTargetId === null;
          const splashFalloff = isPrimaryPlasma
            ? Math.min(0.95, 0.35 * Math.max(1, this.perkStacks.plasma_blast ?? 1))
            : 0.6;
          this.pushShockwave(p.x, p.y, p.splashRadius, p.color, isCryo ? 2 : 3, 0.28);
          this.pushBurst(p.x, p.y, p.color, isCryo ? 7 : 10, 95);
          if (!isCryo) this.audio?.playExplosion();

          const splashTargets = [...this.enemies];
          for (const other of splashTargets) {
            if (other.hp <= 0) continue;
            const sd = Math.hypot(other.x - p.x, other.y - p.y);
            if (sd <= p.splashRadius + other.radius) {
              const falloff = other.id === enemy.id ? 1 : splashFalloff;
              this.damageEnemy(other, p.damage * falloff, {
                color: p.color,
                isCrit: p.isCrit && other.id === enemy.id,
                knockback: p.homingTargetId !== null ? 24 : this.fortressStats.knockback * 0.5,
                showText: other.id === enemy.id,
              });
              if (p.slowFactor > 0 && p.slowDuration > 0) {
                other.slowFactor = Math.max(other.slowFactor, p.slowFactor);
                other.slowTimer = Math.max(other.slowTimer, p.slowDuration);
              }
            }
          }

          if (p.bouncesLeft > 0) {
            const next = this.findNextBounceTarget(enemy.x, enemy.y, p.hitIds, 145);
            if (next) {
              p.bouncesLeft -= 1;
              const speed = Math.hypot(p.vx, p.vy) || 440;
              const dx = next.x - enemy.x;
              const dy = next.y - enemy.y;
              const d = Math.hypot(dx, dy) || 1;
              p.x = enemy.x;
              p.y = enemy.y;
              p.vx = (dx / d) * speed;
              p.vy = (dy / d) * speed;
              p.damage *= 0.88;
              consumed = false;
              break;
            }
          }

          consumed = true;
          break;
        }

        // Direct hit
        this.damageEnemy(enemy, p.damage, {
          color: p.color,
          isCrit: p.isCrit,
          knockback: this.fortressStats.knockback,
          showText: true,
        });

        // Try bounce ricochet
        if (p.bouncesLeft > 0) {
          const next = this.findNextBounceTarget(enemy.x, enemy.y, p.hitIds, 145);
          if (next) {
            p.bouncesLeft -= 1;
            const speed = Math.hypot(p.vx, p.vy) || 440;
            const dx = next.x - enemy.x;
            const dy = next.y - enemy.y;
            const d = Math.hypot(dx, dy) || 1;
            p.x = enemy.x;
            p.y = enemy.y;
            p.vx = (dx / d) * speed;
            p.vy = (dy / d) * speed;
            p.damage *= 0.88;
            consumed = false;
            break;
          }
        }

        consumed = true;
        break;
      }

      if (!consumed) alive.push(p);
    }

    this.projectiles = alive;
  }

  private findNextBounceTarget(x: number, y: number, hitIds: number[], maxRange: number): EnemyEntity | null {
    let best: EnemyEntity | null = null;
    let bestDist = maxRange;
    for (const enemy of this.enemies) {
      if (enemy.hp <= 0 || hitIds.includes(enemy.id)) continue;
      const d = Math.hypot(enemy.x - x, enemy.y - y);
      if (d <= bestDist) {
        bestDist = d;
        best = enemy;
      }
    }
    return best;
  }

  private updateEnemies(dt: number): void {
    const contactDistBase = FORTRESS_RADIUS;

    for (const enemy of this.enemies) {
      if (enemy.hp <= 0) continue;

      if (enemy.hitFlash > 0) enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
      if (enemy.slowTimer > 0) {
        enemy.slowTimer = Math.max(0, enemy.slowTimer - dt);
        if (enemy.slowTimer <= 0) enemy.slowFactor = 0;
      }
      if (enemy.stunTimer > 0) enemy.stunTimer = Math.max(0, enemy.stunTimer - dt);
      if (enemy.attackCooldown > 0) enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);

      // Apply knockback velocity & damp
      enemy.x += enemy.vx * dt;
      enemy.y += enemy.vy * dt;
      const damping = Math.exp(-6.5 * dt);
      enemy.vx *= damping;
      enemy.vy *= damping;

      const dist = Math.hypot(enemy.x, enemy.y) || 0.0001;
      const dirX = -enemy.x / dist;
      const dirY = -enemy.y / dist;

      const def = ENEMY_DEFS[enemy.type];
      const slowMult = enemy.slowTimer > 0 ? Math.max(0.25, 1 - enemy.slowFactor) : 1;
      const effectiveSpeed = enemy.stunTimer > 0 ? 0 : enemy.speed * slowMult;

      const rangedStop = def.attackRange ?? 0;

      if (enemy.type === 'ranged' || enemy.type === 'boss') {
        if (dist > rangedStop) {
          enemy.x += dirX * effectiveSpeed * dt;
          enemy.y += dirY * effectiveSpeed * dt;
        }
        if (enemy.stunTimer <= 0 && dist <= rangedStop + 25 && enemy.attackCooldown <= 0) {
          enemy.attackCooldown = def.attackCooldown ?? 2.3;
          this.fireEnemyProjectile(enemy, dirX, dirY);
        }
      } else {
        const minDist = contactDistBase + enemy.radius;
        if (dist > minDist) {
          enemy.x += dirX * effectiveSpeed * dt;
          enemy.y += dirY * effectiveSpeed * dt;
        }
      }

      // Clamp melee contact to fortress shell & deal contact damage on cooldown
      const newDist = Math.hypot(enemy.x, enemy.y) || 0.0001;
      const minDist = contactDistBase + enemy.radius;
      if (newDist < minDist) {
        enemy.x = (enemy.x / newDist) * minDist;
        enemy.y = (enemy.y / newDist) * minDist;
        if (enemy.stunTimer <= 0 && enemy.attackCooldown <= 0) {
          enemy.attackCooldown = 0.85;
          this.applyFortressDamage(enemy.damage, enemy);
        }
      }

      // Keep enemies inside outer boundary after heavy knockback
      const bound = ARENA_RADIUS + 18;
      if (newDist > bound) {
        enemy.x = (enemy.x / newDist) * bound;
        enemy.y = (enemy.y / newDist) * bound;
      }
    }
  }

  private fireEnemyProjectile(enemy: EnemyEntity, dirX: number, dirY: number): void {
    const baseAngle = Math.atan2(dirY, dirX);
    const angles = enemy.type === 'boss' ? [baseAngle - 0.22, baseAngle, baseAngle + 0.22] : [baseAngle];
    const speed = enemy.type === 'boss' ? 165 : 180;
    const dmg = enemy.type === 'boss' ? enemy.damage * 0.72 : enemy.damage;

    for (const ang of angles) {
      this.projectiles.push({
        id: this.nextEntityId++,
        x: enemy.x + Math.cos(ang) * (enemy.radius + 3),
        y: enemy.y + Math.sin(ang) * (enemy.radius + 3),
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        damage: dmg,
        isCrit: false,
        color: enemy.type === 'boss' ? '#ff006e' : '#e0aaff',
        radius: enemy.type === 'boss' ? 5.5 : 4,
        splashRadius: 0,
        slowFactor: 0,
        slowDuration: 0,
        bouncesLeft: 0,
        hitIds: [],
        fromEnemy: true,
        homingTargetId: null,
      });
    }
  }

  private applyFortressDamage(rawDamage: number, attacker: EnemyEntity | null): void {
    if (this.isGameOver) return;
    const reduced = Math.max(1, rawDamage * (1 - Math.min(75, this.fortressStats.armor) / 100));
    this.hp = Math.max(0, this.hp - reduced);
    this.pushBurst(0, 0, '#ff4d6d', 4, 80);
    this.audio?.playHit();

    if (attacker && attacker.hp > 0 && this.fortressStats.thorns > 0) {
      const reflected = rawDamage * (this.fortressStats.thorns / 100);
      this.damageEnemy(attacker, reflected, {
        color: '#ff8c2e',
        knockback: 26,
        showText: true,
      });
    }

    if (attacker && this.fortressStats.empNovaOnHit) {
      this.pushShockwave(0, 0, 108, '#38f9d7', 3, 0.35);
      const novaDmg = Math.max(8, this.fortressStats.damage * 0.9);
      const novaTargets = [...this.enemies];
      for (const e of novaTargets) {
        if (e.hp <= 0) continue;
        const d = Math.hypot(e.x, e.y);
        if (d <= 108 + e.radius) {
          e.stunTimer = Math.max(e.stunTimer, 0.75);
          this.damageEnemy(e, novaDmg, { color: '#38f9d7', knockback: 45, showText: false });
        }
      }
    }

    if (this.hp <= 0) {
      this.isGameOver = true;
      this.isRunning = false;
      this.awaitingPerkChoice = false;
      this.audio?.playGameOver();
      if (this.activeSave) {
        const summary = this.finishRun(this.activeSave);
        this.onGameOver?.(summary);
      } else {
        this.lastWaveCheckpoint = null;
        const fallbackSummary: RunSummary = {
          tier: this.tier,
          waveReached: this.wave,
          kills: this.kills,
          bossKills: this.bossKills,
          cashEarned: Math.round(this.totalCashEarned),
          coinsEarned: Math.floor(this.rawCoinsEarned),
          durationSeconds: Math.floor(this.runTime),
          isNewBest: false,
          unlockedNextTier: false,
        };
        this.lastRunSummary = fallbackSummary;
        this.onGameOver?.(fallbackSummary);
      }
    }
  }

  private damageEnemy(
    enemy: EnemyEntity,
    rawDamage: number,
    opts: {
      color?: string;
      isCrit?: boolean;
      knockback?: number;
      bonusShieldMult?: number;
      showText?: boolean;
    } = {},
  ): number {
    if (enemy.hp <= 0 || rawDamage <= 0) return 0;

    let dmg = rawDamage;
    if (enemy.slowTimer > 0 && this.fortressStats.cryoShatterBonus > 0) {
      dmg *= 1 + this.fortressStats.cryoShatterBonus;
    }
    if (enemy.hp / enemy.maxHp < 0.35 && this.fortressStats.executionerMult > 1) {
      dmg *= this.fortressStats.executionerMult;
    }

    let totalDealt = 0;
    if (enemy.shield > 0) {
      const shieldMult = this.fortressStats.shieldDamageMult * (opts.bonusShieldMult ?? 1);
      const shieldDmg = dmg * shieldMult;
      if (shieldDmg >= enemy.shield) {
        totalDealt += enemy.shield;
        const remainder = (shieldDmg - enemy.shield) / shieldMult;
        enemy.shield = 0;
        enemy.hp -= remainder;
        totalDealt += remainder;
        this.pushShockwave(enemy.x, enemy.y, enemy.radius + 14, '#3a86ff', 2, 0.22);
      } else {
        enemy.shield -= shieldDmg;
        totalDealt += shieldDmg;
      }
    } else {
      enemy.hp -= dmg;
      totalDealt += dmg;
    }

    enemy.hitFlash = 0.11;

    if (
      this.fortressStats.lifeLeechRatio > 0 &&
      totalDealt > 0 &&
      !this.isGameOver &&
      this.hp > 0 &&
      this.hp < this.maxHp
    ) {
      const heal = Math.min(this.maxHp * 0.04, totalDealt * this.fortressStats.lifeLeechRatio);
      this.hp = Math.min(this.maxHp, this.hp + heal);
    }

    const kb = opts.knockback ?? 0;
    if (kb > 0) {
      const dist = Math.hypot(enemy.x, enemy.y) || 1;
      const force = kb * (1 - enemy.knockbackResist);
      enemy.vx += (enemy.x / dist) * force;
      enemy.vy += (enemy.y / dist) * force;
    }

    if (opts.showText && totalDealt >= 1) {
      const color = opts.isCrit ? '#ffd166' : opts.color ?? '#ffffff';
      this.pushFloatingText(
        enemy.x + (Math.random() - 0.5) * 10,
        enemy.y - enemy.radius - 4,
        opts.isCrit ? `${formatNum(totalDealt)}!` : formatNum(totalDealt),
        color,
        opts.isCrit,
      );
    }

    if (enemy.hp <= 0) {
      this.killEnemy(enemy);
    }

    return totalDealt;
  }

  private killEnemy(enemy: EnemyEntity): void {
    this.kills += 1;
    if (enemy.type === 'boss') {
      this.bossKills += 1;
      this.pushShockwave(enemy.x, enemy.y, 90, '#ff006e', 5, 0.6);
      this.pushBurst(enemy.x, enemy.y, enemy.color, 26, 175);
      this.audio?.playExplosion();
    } else {
      this.pushBurst(enemy.x, enemy.y, enemy.color, 9, 105);
      this.audio?.playKill();
    }

    const cashGain = Math.max(1, Math.round(enemy.cashReward * this.fortressStats.cashBonus));
    this.cash += cashGain;
    this.totalCashEarned += cashGain;
    this.rawCoinsEarned += enemy.coinReward * this.fortressStats.coinBonus;
    this.coinsEarned = Math.floor(this.rawCoinsEarned);

    if (this.focusEnemyId === enemy.id) {
      this.focusEnemyId = null;
    }

    if (enemy.type === 'splitter') {
      const splitCount = ENEMY_DEFS.splitter.splitCount ?? 3;
      for (let i = 0; i < splitCount; i += 1) {
        const ang = (i * Math.PI * 2) / splitCount + Math.random() * 0.4;
        const shard = this.spawnEnemy(
          'mini_shard',
          enemy.x + Math.cos(ang) * 12,
          enemy.y + Math.sin(ang) * 12,
        );
        shard.vx = Math.cos(ang) * 55;
        shard.vy = Math.sin(ang) * 55;
      }
    }
  }

  private cleanupEntities(): void {
    const alive: EnemyEntity[] = [];
    const aliveIds = new Set<number>();
    for (const e of this.enemies) {
      if (e.hp > 0) {
        alive.push(e);
        aliveIds.add(e.id);
      }
    }
    this.enemies = alive;
    if (this.focusEnemyId !== null && !aliveIds.has(this.focusEnemyId)) {
      this.focusEnemyId = null;
    }
    for (const id of this.orbHitCooldowns.keys()) {
      if (!aliveIds.has(id)) this.orbHitCooldowns.delete(id);
    }
  }

  private updateVisuals(dt: number): void {
    this.lasers = this.lasers.filter((l) => {
      l.life -= dt;
      return l.life > 0;
    });

    this.lightnings = this.lightnings.filter((arc) => {
      arc.life -= dt;
      return arc.life > 0;
    });

    this.shockwaves = this.shockwaves.filter((s) => {
      s.life -= dt;
      const progress = 1 - Math.max(0, s.life / s.maxLife);
      s.radius = s.maxRadius * progress;
      return s.life > 0;
    });

    this.particles = this.particles.filter((p) => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      return p.life > 0;
    });

    this.floatingTexts = this.floatingTexts.filter((ft) => {
      ft.life -= dt;
      ft.y += ft.vy * dt;
      return ft.life > 0;
    });
  }

  private pushLaser(x1: number, y1: number, x2: number, y2: number, color: string, width: number, life: number): void {
    if (this.lasers.length >= MAX_LASERS) this.lasers.shift();
    this.lasers.push({ x1, y1, x2, y2, color, width, life, maxLife: life });
  }

  private pushLightning(points: Array<{ x: number; y: number }>, color: string, life: number): void {
    if (this.lightnings.length >= MAX_LIGHTNINGS) this.lightnings.shift();
    this.lightnings.push({ points, color, life, maxLife: life });
  }

  private pushShockwave(
    x: number,
    y: number,
    maxRadius: number,
    color: string,
    lineWidth: number,
    life: number,
  ): void {
    if (this.shockwaves.length >= MAX_SHOCKWAVES) this.shockwaves.shift();
    this.shockwaves.push({ x, y, radius: 4, maxRadius, color, lineWidth, life, maxLife: life });
  }

  private pushBurst(x: number, y: number, color: string, count: number, speed: number): void {
    for (let i = 0; i < count; i += 1) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.45 + Math.random() * 0.7);
      const life = 0.25 + Math.random() * 0.28;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        radius: 1.8 + Math.random() * 2.4,
        color,
        life,
        maxLife: life,
      });
    }
  }

  private pushFloatingText(x: number, y: number, text: string, color: string, isCrit?: boolean): void {
    if (this.floatingTexts.length >= MAX_FLOATING_TEXTS) this.floatingTexts.shift();
    const life = isCrit ? 0.85 : 0.6;
    this.floatingTexts.push({
      x,
      y,
      vy: isCrit ? -44 : -34,
      text,
      color,
      life,
      maxLife: life,
      isCrit,
    });
  }

  public finishRun(save: SaveData): RunSummary {
    if (this.runCommitted && this.lastRunSummary) {
      return this.lastRunSummary;
    }

    this.isRunning = false;
    this.isGameOver = true;
    this.awaitingPerkChoice = false;
    this.runCommitted = true;
    this.lastWaveCheckpoint = null;

    const finalCoins = Math.floor(this.rawCoinsEarned);
    this.coinsEarned = finalCoins;

    const prevBest = save.bestWaveByTier[this.tier] ?? 0;
    const isNewBest = this.wave > prevBest;
    if (isNewBest) {
      save.bestWaveByTier[this.tier] = this.wave;
    }

    const prevUnlocked = save.unlockedTier;
    let unlockedNextTier = false;
    if (this.tier < TIER_DEFS.length && this.wave >= TIER_UNLOCK_WAVE) {
      if (save.unlockedTier <= this.tier) {
        save.unlockedTier = this.tier + 1;
        unlockedNextTier = save.unlockedTier > prevUnlocked;
      } else if (this.unlockedTierDuringRun && save.unlockedTier === this.tier + 1) {
        unlockedNextTier = true;
      }
    }

    save.coins += finalCoins;
    save.totalKills += this.kills;
    save.totalRuns += 1;
    save.activeRun = null;
    saveGame(save);

    const summary: RunSummary = {
      tier: this.tier,
      waveReached: this.wave,
      kills: this.kills,
      bossKills: this.bossKills,
      cashEarned: Math.round(this.totalCashEarned),
      coinsEarned: finalCoins,
      durationSeconds: Math.floor(this.runTime),
      isNewBest,
      unlockedNextTier,
    };
    this.lastRunSummary = summary;
    return summary;
  }
}
