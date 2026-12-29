/**
 * Shared TypeScript definitions for Neon Bastion.
 */

export type Language = 'vi' | 'en';
export type BuyMultiplier = 1 | 5 | 'max';
export type GameSpeed = 1 | 2 | 3;
export type UpgradeCategory = 'attack' | 'defense' | 'economy';

export type InRunUpgradeKey =
  | 'damage'
  | 'fireRate'
  | 'range'
  | 'critChance'
  | 'critMult'
  | 'multishot'
  | 'bounce'
  | 'maxHp'
  | 'regen'
  | 'armor'
  | 'knockback'
  | 'thorns'
  | 'orbs'
  | 'cashBonus'
  | 'waveCash'
  | 'coinBonus'
  | 'interest';

export type WorkshopUpgradeKey =
  | 'ws_damage'
  | 'ws_fireRate'
  | 'ws_maxHp'
  | 'ws_regen'
  | 'ws_armor'
  | 'ws_cashBonus'
  | 'ws_coinBonus'
  | 'ws_startCash'
  | 'ws_orbs'
  | 'ws_skillHaste';

export type TurretType = 'pulse' | 'laser' | 'missile' | 'cryo' | 'tesla';

export type EnemyType =
  | 'basic'
  | 'fast'
  | 'tank'
  | 'ranged'
  | 'splitter'
  | 'mini_shard'
  | 'shielded'
  | 'boss';

export type SkillType = 'emp' | 'beam' | 'overdrive';

export type PerkRarity = 'common' | 'rare' | 'epic';

export type PerkId =
  | 'overcharge'
  | 'rapid_cycle'
  | 'orbital_array'
  | 'plasma_blast'
  | 'nano_leech'
  | 'arc_conductor'
  | 'cryo_shatter'
  | 'chrono_relay'
  | 'midas_protocol'
  | 'aegis_core'
  | 'turret_overclock'
  | 'ricochet_matrix'
  | 'executioner'
  | 'shield_breaker'
  | 'thorns_nova';

/* -------------------------------------------------------------------------- */
/*                                 Definitions                                */
/* -------------------------------------------------------------------------- */

export interface LocalizedText {
  vi: string;
  en: string;
}

export interface InRunUpgradeDef {
  key: InRunUpgradeKey;
  category: UpgradeCategory;
  name: LocalizedText;
  description: LocalizedText;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  baseValue: number;
  valuePerLevel: number;
  unit: string;
  icon: string;
  accentColor: string;
}

export interface WorkshopUpgradeDef {
  key: WorkshopUpgradeKey;
  category: UpgradeCategory;
  name: LocalizedText;
  description: LocalizedText;
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  valuePerLevel: number;
  unit: string;
  icon: string;
  accentColor: string;
}

export interface TurretLevelStats {
  level: number;
  damage: number;
  fireRate: number;
  range: number;
  cost: number;
  splashRadius?: number;
  slowFactor?: number;
  slowDuration?: number;
  chainCount?: number;
  chainRange?: number;
  rampMaxMult?: number;
}

export interface TurretDef {
  type: TurretType;
  name: LocalizedText;
  description: LocalizedText;
  color: string;
  icon: string;
  buildCost: number;
  levels: TurretLevelStats[];
}

export interface EnemyDef {
  type: EnemyType;
  name: LocalizedText;
  baseHp: number;
  baseSpeed: number;
  baseDamage: number;
  radius: number;
  cashReward: number;
  coinReward: number;
  shieldRatio?: number;
  attackRange?: number;
  attackCooldown?: number;
  knockbackResist: number;
  color: string;
  splitCount?: number;
  unlockWave: number;
}

export interface PerkDef {
  id: PerkId;
  rarity: PerkRarity;
  name: LocalizedText;
  description: LocalizedText;
  icon: string;
  color: string;
  maxStacks: number;
}

export interface SkillDef {
  type: SkillType;
  name: LocalizedText;
  description: LocalizedText;
  cooldown: number;
  duration: number;
  color: string;
  icon: string;
}

export interface TierDef {
  tier: number;
  name: LocalizedText;
  description: LocalizedText;
  hpMult: number;
  damageMult: number;
  speedMult: number;
  cashMult: number;
  coinMult: number;
  unlockWave: number;
  accentColor: string;
}

/* -------------------------------------------------------------------------- */
/*                                Runtime State                               */
/* -------------------------------------------------------------------------- */

export interface TurretSlot {
  /** Slot index around the fortress (0..5). */
  index: number;
  /** Angular position around the fortress in radians. */
  angle: number;
  /** World X coordinate. */
  x: number;
  /** World Y coordinate. */
  y: number;
  turretType: TurretType | null;
  /** Upgrade level (0 when empty, 1..5 when built). */
  level: number;
  totalInvested: number;
  cooldown: number;
  targetId: number | null;
  lockDuration: number;
}

export interface EnemyEntity {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  speed: number;
  damage: number;
  cashReward: number;
  coinReward: number;
  attackCooldown: number;
  slowTimer: number;
  slowFactor: number;
  stunTimer: number;
  knockbackResist: number;
  color: string;
  hitFlash: number;
}

export interface ProjectileEntity {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  isCrit: boolean;
  color: string;
  radius: number;
  splashRadius: number;
  slowFactor: number;
  slowDuration: number;
  bouncesLeft: number;
  hitIds: number[];
  fromEnemy: boolean;
  homingTargetId: number | null;
}

export interface LaserBeamVisual {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  life: number;
  maxLife: number;
}

export interface LightningArcVisual {
  points: Array<{ x: number; y: number }>;
  color: string;
  life: number;
  maxLife: number;
}

export interface ShockwaveVisual {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  lineWidth: number;
  life: number;
  maxLife: number;
}

export interface ParticleVisual {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface FloatingTextVisual {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  isCrit?: boolean;
}

export interface SkillRuntime {
  type: SkillType;
  cooldownRemaining: number;
  maxCooldown: number;
  activeRemaining: number;
  duration: number;
}

export interface ComputedFortressStats {
  damage: number;
  fireRate: number;
  range: number;
  critChance: number;
  critMult: number;
  multishot: number;
  bounce: number;
  maxHp: number;
  regen: number;
  armor: number;
  knockback: number;
  thorns: number;
  orbs: number;
  cashBonus: number;
  waveCash: number;
  coinBonus: number;
  interest: number;
  skillHaste: number;
  turretDamageMult: number;
  turretFireRateMult: number;
  cryoShatterBonus: number;
  shieldDamageMult: number;
  executionerMult: number;
  lifeLeechRatio: number;
  empNovaOnHit: boolean;
}

export interface RunSummary {
  tier: number;
  waveReached: number;
  kills: number;
  bossKills: number;
  cashEarned: number;
  coinsEarned: number;
  durationSeconds: number;
  isNewBest: boolean;
  unlockedNextTier: boolean;
}

/* -------------------------------------------------------------------------- */
/*                               Persistence                                  */
/* -------------------------------------------------------------------------- */

export interface UserSettings {
  lang: Language;
  sound: boolean;
  haptics: boolean;
}

export interface SavedTurretSlot {
  turretType: TurretType | null;
  level: number;
  totalInvested: number;
}

export interface SavedSkillState {
  cooldownRemaining: number;
  activeRemaining: number;
}

export interface ActiveRunSnapshot {
  tier: number;
  wave: number;
  runTime: number;
  gameSpeed: GameSpeed;
  hp: number;
  cash: number;
  totalCashEarned: number;
  coinsEarned: number;
  rawCoinsEarned: number;
  kills: number;
  bossKills: number;
  upgradeLevels: Record<InRunUpgradeKey, number>;
  workshopSnapshot: Record<WorkshopUpgradeKey, number>;
  perkStacks: Partial<Record<PerkId, number>>;
  awaitingPerkChoice: boolean;
  perkChoiceIds: PerkId[];
  slots: SavedTurretSlot[];
  skills: Record<SkillType, SavedSkillState>;
  tierUnlockNotified: boolean;
  unlockedTierDuringRun: boolean;
  savedAt: number;
}

export interface SaveData {
  version: number;
  /** Unix epoch ms of the last modification (0 for brand-new or legacy saves). */
  updatedAt: number;
  coins: number;
  unlockedTier: number;
  selectedTier: number;
  bestWaveByTier: Record<number, number>;
  totalKills: number;
  totalRuns: number;
  workshopLevels: Record<WorkshopUpgradeKey, number>;
  settings: UserSettings;
  activeRun?: ActiveRunSnapshot | null;
}

/* -------------------------------------------------------------------------- */
/*                                 Cloud Sync                                 */
/* -------------------------------------------------------------------------- */

export type CloudSyncStatus =
  | 'unconfigured'
  | 'signed_out'
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'conflict'
  | 'error';

export interface CloudAccountInfo {
  email: string;
  name: string;
  picture?: string;
}

export interface CloudConflictInfo {
  local: SaveData;
  remote: SaveData;
  reason: 'both_progressed' | 'newer_has_less_progress';
}

export interface CloudSyncState {
  status: CloudSyncStatus;
  account: CloudAccountInfo | null;
  lastSyncedAt: number | null;
  errorMessage: string | null;
  conflict: CloudConflictInfo | null;
}

export interface SyncDecision {
  action: 'upload' | 'download' | 'noop' | 'conflict';
  reason?: CloudConflictInfo['reason'];
}
