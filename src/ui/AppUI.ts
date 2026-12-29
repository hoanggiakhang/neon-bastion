import { AudioManager } from '../audio';
import { GoogleDriveSyncManager, getClientId } from '../cloudSync';
import {
  ENEMY_DEFS,
  IN_RUN_UPGRADES,
  PERK_MAP,
  PERK_WAVE_INTERVAL,
  SKILL_DEFS,
  SKILL_ORDER,
  TIER_DEFS,
  TIER_UNLOCK_WAVE,
  TURRET_DEFS,
  TURRET_ORDER,
  WORKSHOP_UPGRADES,
} from '../data/config';
import { GameEngine } from '../engine/GameEngine';
import { formatNum, loc, t } from '../i18n';
import { CanvasRenderer } from '../renderer/CanvasRenderer';
import {
  activeRunMatches,
  computeSaveProgressScore,
  exportSaveString,
  getWorkshopCost,
  importSaveString,
  purchaseWorkshopUpgrade,
  resetSave,
  saveGame,
  settleActiveRunSnapshot,
} from '../save';
import type {
  BuyMultiplier,
  CloudConflictInfo,
  CloudSyncState,
  CloudSyncStatus,
  GameSpeed,
  InRunUpgradeKey,
  Language,
  PerkId,
  RunSummary,
  SaveData,
  SkillType,
  TurretType,
  UpgradeCategory,
  WorkshopUpgradeKey,
} from '../types';

type ActiveScreen = 'lobby' | 'playing';
type WorkshopOrigin = 'lobby' | 'gameover';

interface UpgradeCardRefs {
  card: HTMLDivElement;
  lvEl: HTMLSpanElement;
  curEl: HTMLSpanElement;
  nextEl: HTMLSpanElement;
  buyBtn: HTMLButtonElement;
  costEl: HTMLSpanElement;
  countEl: HTMLSpanElement;
}

interface SkillBtnRefs {
  btn: HTMLButtonElement;
  nameEl: HTMLSpanElement;
  statusEl: HTMLSpanElement;
}

interface WorkshopRowRefs {
  row: HTMLDivElement;
  lvEl: HTMLSpanElement;
  btn: HTMLButtonElement;
}

interface TurretBuildCardRefs {
  type: TurretType;
  btn: HTMLButtonElement;
  costEl: HTMLSpanElement;
}

const SPEED_CYCLE: GameSpeed[] = [1, 2, 3];
const UI_SYNC_INTERVAL_MS = 85; // ~11.7 Hz throttled HUD/card sync

function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sumWorkshopLevels(save: SaveData): number {
  let total = 0;
  for (const def of WORKSHOP_UPGRADES) {
    total += save.workshopLevels[def.key] ?? 0;
  }
  return total;
}

function formatTimestamp(ts: number | null, lang: Language): string | null {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return null;
  try {
    return new Intl.DateTimeFormat(lang === 'vi' ? 'vi-VN' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

export class AppUI {
  private root: HTMLElement;
  private save: SaveData;
  private audio: AudioManager;
  private cloudSync: GoogleDriveSyncManager;
  private unsubscribeCloud: (() => void) | null = null;
  private lastCloudStatus: CloudSyncStatus | null = null;
  private conflictResolving = false;
  private pausedByConflict = false;
  private engine: GameEngine;
  private renderer!: CanvasRenderer;

  private screen: ActiveScreen = 'lobby';
  private activeTab: UpgradeCategory = 'attack';
  private buyMult: BuyMultiplier = 1;
  private selectedSlotIndex: number | null = null;
  private turretSheetMode: 'closed' | 'empty' | 'occupied' = 'closed';
  private workshopOrigin: WorkshopOrigin = 'lobby';
  private resetArmed = false;
  private resetArmTimer: number | null = null;
  private toastTimer: number | null = null;

  private rafId: number | null = null;
  private lastFrameTime = 0;
  private lastUiSyncTime = 0;
  private resizeObserver: ResizeObserver | null = null;

  // Core DOM containers
  private shellEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;
  private arenaWrapEl!: HTMLDivElement;
  private canvasEl!: HTMLCanvasElement;

  // Top HUD
  private cashValEl!: HTMLSpanElement;
  private coinsValEl!: HTMLSpanElement;
  private waveChipEl!: HTMLSpanElement;
  private speedBtnEl!: HTMLButtonElement;
  private pauseBtnEl!: HTMLButtonElement;

  // Arena Overlays
  private bossBarEl!: HTMLDivElement;
  private bossNameEl!: HTMLSpanElement;
  private bossHpTextEl!: HTMLSpanElement;
  private bossBarFillEl!: HTMLDivElement;
  private waveCalloutEl!: HTMLDivElement;
  private focusChipEl!: HTMLDivElement;
  private hpBarFillEl!: HTMLDivElement;
  private hpTextEl!: HTMLSpanElement;
  private hpRegenEl!: HTMLSpanElement;
  private nextPerkChipEl!: HTMLSpanElement;

  // Turret Sheet
  private turretSheetEl!: HTMLDivElement;
  private turretSheetTitleEl!: HTMLSpanElement;
  private turretSheetSubEl!: HTMLSpanElement;
  private turretSheetBodyEl!: HTMLDivElement;
  private turretBuildRefs: TurretBuildCardRefs[] = [];
  private turretUpgradeBtnRef: HTMLButtonElement | null = null;
  private turretUpgradeCostRef = 0;

  // Command Deck
  private skillRefs = new Map<SkillType, SkillBtnRefs>();
  private tabBtns = new Map<UpgradeCategory, HTMLButtonElement>();
  private multBtns = new Map<BuyMultiplier, HTMLButtonElement>();
  private upgradeGridEl!: HTMLDivElement;
  private upgradeCardRefs = new Map<InRunUpgradeKey, UpgradeCardRefs>();

  // Screens & Modals
  private lobbyEl!: HTMLDivElement;
  private workshopModalEl!: HTMLDivElement;
  private workshopBalanceEl!: HTMLSpanElement;
  private workshopRefs = new Map<WorkshopUpgradeKey, WorkshopRowRefs>();
  private perkModalEl!: HTMLDivElement;
  private perkSubtitleEl!: HTMLParagraphElement;
  private perkListEl!: HTMLDivElement;
  private pauseModalEl!: HTMLDivElement;
  private pauseSubtitleEl!: HTMLParagraphElement;
  private pausePerksEl!: HTMLDivElement;
  private pauseSoundBtn!: HTMLButtonElement;
  private pauseHapticsBtn!: HTMLButtonElement;
  private pauseLangViBtn!: HTMLButtonElement;
  private pauseLangEnBtn!: HTMLButtonElement;
  private gameOverModalEl!: HTMLDivElement;
  private gameOverBodyEl!: HTMLDivElement;
  private gameOverTitleEl!: HTMLHeadingElement;
  private settingsModalEl!: HTMLDivElement;
  private settingsModalBodyEl!: HTMLDivElement;
  private settingsSoundBtn!: HTMLButtonElement;
  private settingsHapticsBtn!: HTMLButtonElement;
  private settingsLangViBtn!: HTMLButtonElement;
  private settingsLangEnBtn!: HTMLButtonElement;
  private exportInputEl!: HTMLInputElement;
  private importAreaEl!: HTMLTextAreaElement;
  private resetBtnEl!: HTMLButtonElement;
  private resetConfirmNoteEl!: HTMLDivElement;

  // Cloud Sync UI
  private lobbyCloudChipEl!: HTMLButtonElement;
  private lobbyCloudDotEl!: HTMLSpanElement;
  private lobbyCloudLabelEl!: HTMLSpanElement;
  private cloudCardEl!: HTMLDivElement;
  private cloudAvatarEl!: HTMLDivElement;
  private cloudAccountNameEl!: HTMLDivElement;
  private cloudAccountEmailEl!: HTMLDivElement;
  private cloudStatusBadgeEl!: HTMLSpanElement;
  private cloudLastSyncedEl!: HTMLDivElement;
  private cloudSetupBoxEl!: HTMLDivElement;
  private cloudClientIdInputEl!: HTMLInputElement;
  private cloudErrorBoxEl!: HTMLDivElement;
  private cloudConflictRowEl!: HTMLDivElement;
  private cloudActionsRowEl!: HTMLDivElement;
  private cloudSignInBtnEl!: HTMLButtonElement;
  private cloudSyncNowBtnEl!: HTMLButtonElement;
  private cloudSignOutBtnEl!: HTMLButtonElement;
  private conflictModalEl!: HTMLDivElement;
  private conflictSubtitleEl!: HTMLParagraphElement;
  private conflictGridEl!: HTMLDivElement;
  private conflictUseLocalBtnEl!: HTMLButtonElement;
  private conflictUseCloudBtnEl!: HTMLButtonElement;

  // Lobby Resume Card & Confirm Settle Modal
  private resumeCardEl!: HTMLDivElement;
  private resumeTitleEl!: HTMLDivElement;
  private resumeSubtitleEl!: HTMLDivElement;
  private resumePerkBadgeEl!: HTMLDivElement;
  private resumeSavedAtEl!: HTMLDivElement;
  private resumeBtnEl!: HTMLButtonElement;
  private resumeNewRunBtnEl!: HTMLButtonElement;
  private confirmResumeModalEl!: HTMLDivElement;
  private confirmResumeTitleEl!: HTMLHeadingElement;
  private confirmResumeDescEl!: HTMLParagraphElement;
  private confirmResumeOkBtnEl!: HTMLButtonElement;
  private confirmResumeCancelBtnEl!: HTMLButtonElement;

  // Dynamic localized text nodes rebuilt on lang change
  private lobbyCoinsEl!: HTMLSpanElement;
  private lobbyKillsEl!: HTMLSpanElement;
  private lobbyRunsEl!: HTMLSpanElement;
  private tierListEl!: HTMLDivElement;

  private get lang(): Language {
    return this.save.settings.lang;
  }

  constructor(root: HTMLElement, initialSave: SaveData) {
    this.root = root;
    this.save = initialSave;
    this.audio = new AudioManager(this.save.settings);
    this.cloudSync = new GoogleDriveSyncManager({
      onRemoteSaveApplied: (remote) => this.applySyncedSave(remote),
    });
    this.engine = new GameEngine(this.audio, {
      onPerkDraft: () => this.handlePerkDraft(),
      onGameOver: (summary) => this.handleGameOver(summary),
      onTierUnlocked: (newTier) => this.handleTierUnlocked(newTier),
      onWaveStart: (_wave, isBoss) => {
        if (isBoss) {
          this.showToast(this.tr('notify.bossAlert', { wave: this.engine.wave }), 'warn');
        }
      },
      onCheckpoint: (snapshot) => {
        this.save.activeRun = snapshot;
        saveGame(this.save);
        this.cloudSync.scheduleAutoSync(() => this.save, 3500);
      },
    });

    this.buildDOM();
    this.renderer = new CanvasRenderer(this.canvasEl);
    this.bindEvents();
    this.unsubscribeCloud = this.cloudSync.subscribe((state) => this.updateCloudUI(state));
    this.applyLanguageToStaticUI();
    this.rebuildLobby();
    this.rebuildSkillButtons();
    this.rebuildUpgradeCards();
    this.rebuildWorkshopList();
    this.updateCloudUI(this.cloudSync.getState());
    this.showLobby();
    this.syncUI();
    this.startLoop();
  }

  private tr(key: string, params?: Record<string, string | number>): string {
    return t(this.lang, key, params);
  }

  private buildDOM(): void {
    this.root.innerHTML = '';
    this.shellEl = el('div', 'app-shell');

    // Toast
    this.toastEl = el('div', 'toast-banner');
    this.shellEl.appendChild(this.toastEl);

    // Game Layout (always mounted so canvas glows behind lobby)
    const gameLayout = el('div', 'game-layout');

    // Top HUD
    const topHud = el('header', 'top-hud');
    const resources = el('div', 'hud-resources');

    const cashPill = el('div', 'hud-pill hud-cash');
    cashPill.appendChild(el('span', undefined, '$'));
    this.cashValEl = el('span', undefined, '0');
    cashPill.appendChild(this.cashValEl);

    const coinsPill = el('div', 'hud-pill hud-coins');
    coinsPill.appendChild(el('span', undefined, '◈'));
    this.coinsValEl = el('span', undefined, '0');
    coinsPill.appendChild(this.coinsValEl);

    this.waveChipEl = el('span', 'hud-wave-chip', 'T1 • W1');

    resources.append(cashPill, coinsPill, this.waveChipEl);

    const controls = el('div', 'hud-controls');
    this.speedBtnEl = el('button', 'hud-btn', '1x');
    this.speedBtnEl.type = 'button';
    this.pauseBtnEl = el('button', 'hud-btn', '⏸');
    this.pauseBtnEl.type = 'button';
    controls.append(this.speedBtnEl, this.pauseBtnEl);

    topHud.append(resources, controls);

    // Arena Viewport
    this.arenaWrapEl = el('div', 'arena-wrap');
    this.canvasEl = el('canvas');
    this.canvasEl.id = 'game-canvas';
    this.arenaWrapEl.appendChild(this.canvasEl);

    // Boss HP Bar
    this.bossBarEl = el('div', 'boss-bar-overlay hidden');
    const bossHeader = el('div', 'boss-bar-header');
    this.bossNameEl = el('span');
    this.bossHpTextEl = el('span');
    bossHeader.append(this.bossNameEl, this.bossHpTextEl);
    const bossTrack = el('div', 'boss-bar-track');
    this.bossBarFillEl = el('div', 'boss-bar-fill');
    bossTrack.appendChild(this.bossBarFillEl);
    this.bossBarEl.append(bossHeader, bossTrack);
    this.arenaWrapEl.appendChild(this.bossBarEl);

    // Wave / Boss Callout
    this.waveCalloutEl = el('div', 'wave-callout');
    this.arenaWrapEl.appendChild(this.waveCalloutEl);

    // Focus target chip
    this.focusChipEl = el('div', 'focus-chip hidden');
    this.arenaWrapEl.appendChild(this.focusChipEl);

    // Fortress HP bar overlay
    const hpOverlay = el('div', 'hp-bar-overlay');
    const hpBox = el('div', 'hp-bar-box');
    this.hpBarFillEl = el('div', 'hp-bar-fill');
    const hpTextWrap = el('div', 'hp-bar-text');
    this.hpTextEl = el('span', undefined, '120 / 120');
    this.hpRegenEl = el('span', 'hp-regen-tag', '+0.6/s');
    hpTextWrap.append(this.hpTextEl, this.hpRegenEl);
    hpBox.append(this.hpBarFillEl, hpTextWrap);

    this.nextPerkChipEl = el('div', 'perk-next-chip');
    hpOverlay.append(hpBox, this.nextPerkChipEl);
    this.arenaWrapEl.appendChild(hpOverlay);

    // Contextual Turret Sheet
    this.turretSheetEl = el('div', 'turret-sheet hidden');
    this.turretSheetEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    const sheetHeader = el('div', 'turret-sheet-header');
    const sheetTitleWrap = el('div');
    this.turretSheetTitleEl = el('span', 'turret-sheet-title');
    this.turretSheetSubEl = el('div', 'turret-sheet-subtitle');
    sheetTitleWrap.append(this.turretSheetTitleEl, this.turretSheetSubEl);

    const sheetCloseBtn = el('button', 'turret-close-btn', '✕');
    sheetCloseBtn.type = 'button';
    sheetCloseBtn.addEventListener('click', () => this.closeTurretSheet());

    sheetHeader.append(sheetTitleWrap, sheetCloseBtn);
    this.turretSheetBodyEl = el('div');
    this.turretSheetEl.append(sheetHeader, this.turretSheetBodyEl);
    this.arenaWrapEl.appendChild(this.turretSheetEl);

    // Bottom Command Deck
    const deck = el('section', 'command-deck');
    const skillsRow = el('div', 'skills-row');
    skillsRow.id = 'skills-row';
    deck.appendChild(skillsRow);

    const deckControls = el('div', 'deck-controls');
    const tabsGroup = el('div', 'tabs-group');
    const categories: UpgradeCategory[] = ['attack', 'defense', 'economy'];
    for (const cat of categories) {
      const btn = el('button', 'tab-btn');
      btn.type = 'button';
      btn.dataset.tab = cat;
      btn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.activeTab === cat) return;
        this.activeTab = cat;
        this.updateTabButtons();
        this.rebuildUpgradeCards();
        this.syncUpgradeCards();
      });
      this.tabBtns.set(cat, btn);
      tabsGroup.appendChild(btn);
    }

    const multGroup = el('div', 'mult-group');
    const mults: BuyMultiplier[] = [1, 5, 'max'];
    for (const mult of mults) {
      const btn = el('button', 'mult-btn');
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.buyMult === mult) return;
        this.buyMult = mult;
        this.updateMultButtons();
        this.syncUpgradeCards();
      });
      this.multBtns.set(mult, btn);
      multGroup.appendChild(btn);
    }

    deckControls.append(tabsGroup, multGroup);
    this.upgradeGridEl = el('div', 'upgrade-grid');
    deck.append(deckControls, this.upgradeGridEl);

    gameLayout.append(topHud, this.arenaWrapEl, deck);
    this.shellEl.appendChild(gameLayout);

    // Build Overlays & Modals
    this.lobbyEl = this.buildLobby();
    this.workshopModalEl = this.buildWorkshopModal();
    this.perkModalEl = this.buildPerkModal();
    this.pauseModalEl = this.buildPauseModal();
    this.gameOverModalEl = this.buildGameOverModal();
    this.settingsModalEl = this.buildSettingsModal();
    this.conflictModalEl = this.buildConflictModal();
    this.confirmResumeModalEl = this.buildConfirmResumeModal();

    this.shellEl.append(
      this.lobbyEl,
      this.workshopModalEl,
      this.perkModalEl,
      this.pauseModalEl,
      this.gameOverModalEl,
      this.settingsModalEl,
      this.conflictModalEl,
      this.confirmResumeModalEl,
    );

    for (const overlay of [
      this.lobbyEl,
      this.workshopModalEl,
      this.perkModalEl,
      this.pauseModalEl,
      this.gameOverModalEl,
      this.settingsModalEl,
      this.conflictModalEl,
      this.confirmResumeModalEl,
    ]) {
      overlay.addEventListener('pointerdown', (e) => e.stopPropagation());
    }

    this.root.appendChild(this.shellEl);
  }

  private buildLobby(): HTMLDivElement {
    const overlay = el('div', 'lobby-overlay');

    const topBar = el('div', 'lobby-top-bar');
    this.lobbyCloudChipEl = el('button', 'lobby-cloud-chip');
    this.lobbyCloudChipEl.type = 'button';
    this.lobbyCloudDotEl = el('span', 'cloud-dot is-offline');
    this.lobbyCloudLabelEl = el('span', 'lobby-cloud-label');
    this.lobbyCloudChipEl.append(this.lobbyCloudDotEl, this.lobbyCloudLabelEl);
    this.lobbyCloudChipEl.addEventListener('click', () => {
      this.audio.unlock();
      const st = this.cloudSync.getState();
      if (st.status === 'conflict' && st.conflict) {
        this.openConflictModal(st.conflict);
      } else {
        this.openSettings(true);
      }
    });
    topBar.appendChild(this.lobbyCloudChipEl);

    const hero = el('div', 'lobby-hero');
    const emblem = el('div', 'lobby-emblem');
    emblem.innerHTML = `<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" width="72" height="72">
      <polygon points="40,4 72,22 72,58 40,76 8,58 8,22" fill="#091a33" stroke="#00e5ff" stroke-width="3.2"/>
      <polygon points="40,18 59,29 59,51 40,62 21,51 21,29" fill="rgba(56,249,215,0.18)" stroke="#38f9d7" stroke-width="2.2"/>
      <circle cx="40" cy="40" r="8" fill="#ffffff"/>
      <circle cx="40" cy="40" r="14" stroke="#ff2ec4" stroke-width="1.6" stroke-dasharray="4 4"/>
    </svg>`;

    const title = el('h1', 'lobby-title');
    title.dataset.i18n = 'app.title';
    const subtitle = el('p', 'lobby-subtitle');
    subtitle.dataset.i18n = 'app.subtitle';

    const statsBar = el('div', 'lobby-stats-bar');
    const coinsPill = el('div', 'lobby-stat-pill is-coins');
    coinsPill.appendChild(el('span', undefined, '◈'));
    this.lobbyCoinsEl = el('span', undefined, '0');
    coinsPill.appendChild(this.lobbyCoinsEl);

    const killsPill = el('div', 'lobby-stat-pill');
    const killsLabel = el('span');
    killsLabel.dataset.i18n = 'lobby.totalKills';
    this.lobbyKillsEl = el('span', undefined, '0');
    killsPill.append(killsLabel, this.lobbyKillsEl);

    const runsPill = el('div', 'lobby-stat-pill');
    const runsLabel = el('span');
    runsLabel.dataset.i18n = 'lobby.totalRuns';
    this.lobbyRunsEl = el('span', undefined, '0');
    runsPill.append(runsLabel, this.lobbyRunsEl);

    statsBar.append(coinsPill, killsPill, runsPill);
    hero.append(emblem, title, subtitle, statsBar);

    this.resumeCardEl = this.buildResumeCard();

    const tierSection = el('div', 'lobby-tier-section');
    const tierLabel = el('div', 'section-label');
    tierLabel.dataset.i18n = 'lobby.tier';
    this.tierListEl = el('div', 'tier-list');
    tierSection.append(tierLabel, this.tierListEl);

    const actions = el('div', 'lobby-actions');
    const startBtn = el('button', 'btn-primary-glow');
    startBtn.type = 'button';
    startBtn.dataset.i18n = 'lobby.start';
    startBtn.addEventListener('click', () => {
      this.audio.unlock();
      if (this.save.activeRun) {
        this.openConfirmSettleModal();
        return;
      }
      this.startBattle(this.save.selectedTier);
    });

    const secRow = el('div', 'lobby-secondary-row');
    const wsBtn = el('button', 'btn-secondary is-gold');
    wsBtn.type = 'button';
    wsBtn.dataset.i18n = 'lobby.workshop';
    wsBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.openWorkshop('lobby');
    });

    const setBtn = el('button', 'btn-secondary');
    setBtn.type = 'button';
    setBtn.dataset.i18n = 'lobby.settings';
    setBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.openSettings();
    });

    secRow.append(wsBtn, setBtn);
    actions.append(startBtn, secRow);

    overlay.append(topBar, hero, this.resumeCardEl, tierSection, actions);
    return overlay;
  }

  private buildResumeCard(): HTMLDivElement {
    const card = el('div', 'resume-card hidden');

    const header = el('div', 'resume-header');
    this.resumeTitleEl = el('div', 'resume-title');
    this.resumeTitleEl.dataset.i18n = 'resume.title';
    this.resumePerkBadgeEl = el('div', 'resume-perk-badge hidden');
    this.resumePerkBadgeEl.dataset.i18n = 'resume.perkPending';
    header.append(this.resumeTitleEl, this.resumePerkBadgeEl);

    this.resumeSubtitleEl = el('div', 'resume-subtitle');
    this.resumeSavedAtEl = el('div', 'resume-saved-at');

    const actions = el('div', 'resume-actions');
    this.resumeBtnEl = el('button', 'btn-primary-glow resume-btn');
    this.resumeBtnEl.type = 'button';
    this.resumeBtnEl.dataset.i18n = 'resume.button';
    this.resumeBtnEl.addEventListener('click', () => {
      this.resumeSavedRun();
    });

    this.resumeNewRunBtnEl = el('button', 'btn-secondary resume-new-btn');
    this.resumeNewRunBtnEl.type = 'button';
    this.resumeNewRunBtnEl.dataset.i18n = 'resume.newRun';
    this.resumeNewRunBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.openConfirmSettleModal();
    });

    actions.append(this.resumeBtnEl, this.resumeNewRunBtnEl);
    card.append(header, this.resumeSubtitleEl, this.resumeSavedAtEl, actions);
    return card;
  }

  private buildConfirmResumeModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop confirm-resume-modal hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    this.confirmResumeTitleEl = el('h2', 'modal-title');
    this.confirmResumeTitleEl.dataset.i18n = 'resume.confirmTitle';
    header.appendChild(this.confirmResumeTitleEl);

    const body = el('div', 'modal-body');
    this.confirmResumeDescEl = el('p', 'confirm-resume-desc');
    body.appendChild(this.confirmResumeDescEl);

    const footer = el('div', 'modal-footer');
    this.confirmResumeOkBtnEl = el('button', 'btn-primary-glow');
    this.confirmResumeOkBtnEl.type = 'button';
    this.confirmResumeOkBtnEl.dataset.i18n = 'resume.confirmOk';
    this.confirmResumeOkBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      const snapshot = this.save.activeRun;
      if (snapshot) {
        const summary = settleActiveRunSnapshot(this.save, snapshot);
        this.showToast(
          this.tr('resume.settledToast', { coins: formatNum(summary.coinsEarned) }),
          'gold',
        );
        this.rebuildLobby();
        this.cloudSync.scheduleAutoSync(() => this.save);
      }
      this.confirmResumeModalEl.classList.add('hidden');
      this.startBattle(this.save.selectedTier);
    });

    this.confirmResumeCancelBtnEl = el('button', 'btn-secondary');
    this.confirmResumeCancelBtnEl.type = 'button';
    this.confirmResumeCancelBtnEl.dataset.i18n = 'resume.confirmCancel';
    this.confirmResumeCancelBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.closeConfirmSettleModal();
    });

    footer.append(this.confirmResumeOkBtnEl, this.confirmResumeCancelBtnEl);
    card.append(header, body, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildWorkshopModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    const hText = el('div');
    const title = el('h2', 'modal-title');
    title.dataset.i18n = 'workshop.title';
    const sub = el('p', 'modal-subtitle');
    sub.dataset.i18n = 'workshop.subtitle';
    hText.append(title, sub);

    const closeBtn = el('button', 'modal-close-btn', '✕');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.closeWorkshop());
    header.append(hText, closeBtn);

    const body = el('div', 'modal-body');
    body.id = 'workshop-body';
    const balBar = el('div', 'workshop-balance-bar');
    const balLabel = el('span');
    balLabel.dataset.i18n = 'workshop.coins';
    this.workshopBalanceEl = el('span', 'workshop-balance-val', '◈ 0');
    balBar.append(balLabel, this.workshopBalanceEl);
    body.appendChild(balBar);

    const listWrap = el('div');
    listWrap.id = 'workshop-list-wrap';
    body.appendChild(listWrap);

    const footer = el('div', 'modal-footer');
    const backBtn = el('button', 'btn-secondary');
    backBtn.type = 'button';
    backBtn.dataset.i18n = 'common.back';
    backBtn.addEventListener('click', () => this.closeWorkshop());
    footer.appendChild(backBtn);

    card.append(header, body, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildPerkModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop perk-modal hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    const hText = el('div');
    const title = el('h2', 'modal-title');
    title.dataset.i18n = 'perk.title';
    this.perkSubtitleEl = el('p', 'modal-subtitle');
    hText.append(title, this.perkSubtitleEl);
    header.appendChild(hText);

    const body = el('div', 'modal-body');
    this.perkListEl = el('div', 'perk-list');
    body.appendChild(this.perkListEl);

    card.append(header, body);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildPauseModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    const hText = el('div');
    const title = el('h2', 'modal-title');
    title.dataset.i18n = 'pause.title';
    this.pauseSubtitleEl = el('p', 'modal-subtitle');
    hText.append(title, this.pauseSubtitleEl);
    const closeBtn = el('button', 'modal-close-btn', '✕');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.resumeGame());
    header.append(hText, closeBtn);

    const body = el('div', 'modal-body');

    // Quick toggles
    const soundRow = el('div', 'setting-row');
    const soundLbl = el('span', 'setting-label');
    soundLbl.dataset.i18n = 'settings.sound';
    this.pauseSoundBtn = el('button', 'toggle-btn');
    this.pauseSoundBtn.type = 'button';
    this.pauseSoundBtn.addEventListener('click', () => this.toggleSound());
    soundRow.append(soundLbl, this.pauseSoundBtn);

    const hapticsRow = el('div', 'setting-row');
    const hapticsLbl = el('span', 'setting-label');
    hapticsLbl.dataset.i18n = 'settings.haptics';
    this.pauseHapticsBtn = el('button', 'toggle-btn');
    this.pauseHapticsBtn.type = 'button';
    this.pauseHapticsBtn.addEventListener('click', () => this.toggleHaptics());
    hapticsRow.append(hapticsLbl, this.pauseHapticsBtn);

    const langRow = el('div', 'setting-row');
    const langLbl = el('span', 'setting-label');
    langLbl.dataset.i18n = 'settings.language';
    const langGroup = el('div', 'lang-toggle-group');
    this.pauseLangViBtn = el('button', 'lang-btn', 'VI');
    this.pauseLangViBtn.type = 'button';
    this.pauseLangViBtn.addEventListener('click', () => this.setLanguage('vi'));
    this.pauseLangEnBtn = el('button', 'lang-btn', 'EN');
    this.pauseLangEnBtn.type = 'button';
    this.pauseLangEnBtn.addEventListener('click', () => this.setLanguage('en'));
    langGroup.append(this.pauseLangViBtn, this.pauseLangEnBtn);
    langRow.append(langLbl, langGroup);

    const perksTitle = el('div', 'workshop-group-title');
    perksTitle.dataset.i18n = 'pause.activePerks';
    this.pausePerksEl = el('div', 'active-perks-grid');

    body.append(soundRow, hapticsRow, langRow, perksTitle, this.pausePerksEl);

    const footer = el('div', 'modal-footer');
    const resumeBtn = el('button', 'btn-primary-glow');
    resumeBtn.type = 'button';
    resumeBtn.dataset.i18n = 'pause.resume';
    resumeBtn.addEventListener('click', () => this.resumeGame());

    const saveLobbyBtn = el('button', 'btn-secondary pause-save-btn');
    saveLobbyBtn.type = 'button';
    saveLobbyBtn.dataset.i18n = 'pause.saveAndLobby';
    saveLobbyBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.handleSaveAndReturnToLobby();
    });

    const endBtn = el('button', 'btn-danger');
    endBtn.type = 'button';
    endBtn.dataset.i18n = 'pause.endRun';
    endBtn.addEventListener('click', () => {
      this.pauseModalEl.classList.add('hidden');
      this.closeTurretSheet();
      const summary = this.engine.finishRun(this.save);
      this.handleGameOver(summary);
    });

    footer.append(resumeBtn, saveLobbyBtn, endBtn);
    card.append(header, body, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildGameOverModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    this.gameOverTitleEl = el('h2', 'modal-title');
    header.appendChild(this.gameOverTitleEl);

    this.gameOverBodyEl = el('div', 'modal-body');

    const footer = el('div', 'modal-footer');
    const retryBtn = el('button', 'btn-primary-glow');
    retryBtn.type = 'button';
    retryBtn.dataset.i18n = 'gameover.retry';
    retryBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.gameOverModalEl.classList.add('hidden');
      this.startBattle(this.save.selectedTier);
    });

    const row = el('div', 'lobby-secondary-row');
    const wsBtn = el('button', 'btn-secondary is-gold');
    wsBtn.type = 'button';
    wsBtn.dataset.i18n = 'lobby.workshop';
    wsBtn.addEventListener('click', () => {
      this.gameOverModalEl.classList.add('hidden');
      this.openWorkshop('gameover');
    });

    const lobbyBtn = el('button', 'btn-secondary');
    lobbyBtn.type = 'button';
    lobbyBtn.dataset.i18n = 'gameover.lobby';
    lobbyBtn.addEventListener('click', () => {
      this.gameOverModalEl.classList.add('hidden');
      this.showLobby();
    });

    row.append(wsBtn, lobbyBtn);
    footer.append(retryBtn, row);

    card.append(header, this.gameOverBodyEl, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildSettingsModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    const title = el('h2', 'modal-title');
    title.dataset.i18n = 'settings.title';
    const closeBtn = el('button', 'modal-close-btn', '✕');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.closeSettings());
    header.append(title, closeBtn);

    const body = el('div', 'modal-body');
    this.settingsModalBodyEl = body;

    // Google Drive Cloud Sync Section (top of Settings)
    const cloudTitle = el('div', 'workshop-group-title');
    cloudTitle.dataset.i18n = 'cloud.title';
    this.cloudCardEl = this.buildCloudCard();

    // Language
    const langRow = el('div', 'setting-row');
    const langLbl = el('span', 'setting-label');
    langLbl.dataset.i18n = 'settings.language';
    const langGroup = el('div', 'lang-toggle-group');
    this.settingsLangViBtn = el('button', 'lang-btn');
    this.settingsLangViBtn.type = 'button';
    this.settingsLangViBtn.dataset.i18n = 'settings.langVi';
    this.settingsLangViBtn.addEventListener('click', () => this.setLanguage('vi'));
    this.settingsLangEnBtn = el('button', 'lang-btn');
    this.settingsLangEnBtn.type = 'button';
    this.settingsLangEnBtn.dataset.i18n = 'settings.langEn';
    this.settingsLangEnBtn.addEventListener('click', () => this.setLanguage('en'));
    langGroup.append(this.settingsLangViBtn, this.settingsLangEnBtn);
    langRow.append(langLbl, langGroup);

    // Sound
    const soundRow = el('div', 'setting-row');
    const soundLbl = el('span', 'setting-label');
    soundLbl.dataset.i18n = 'settings.sound';
    this.settingsSoundBtn = el('button', 'toggle-btn');
    this.settingsSoundBtn.type = 'button';
    this.settingsSoundBtn.addEventListener('click', () => this.toggleSound());
    soundRow.append(soundLbl, this.settingsSoundBtn);

    // Haptics
    const hapticsRow = el('div', 'setting-row');
    const hapticsLbl = el('span', 'setting-label');
    hapticsLbl.dataset.i18n = 'settings.haptics';
    this.settingsHapticsBtn = el('button', 'toggle-btn');
    this.settingsHapticsBtn.type = 'button';
    this.settingsHapticsBtn.addEventListener('click', () => this.toggleHaptics());
    hapticsRow.append(hapticsLbl, this.settingsHapticsBtn);

    // Save Management
    const saveTitle = el('div', 'workshop-group-title');
    saveTitle.dataset.i18n = 'settings.saveManagement';

    const saveBox = el('div', 'save-box');
    const exportBtn = el('button', 'btn-secondary');
    exportBtn.type = 'button';
    exportBtn.dataset.i18n = 'settings.exportSave';
    exportBtn.addEventListener('click', () => this.handleExportSave());

    const exportRow = el('div', 'save-code-row');
    this.exportInputEl = el('input', 'save-code-input');
    this.exportInputEl.type = 'text';
    this.exportInputEl.readOnly = true;
    this.exportInputEl.placeholder = 'NB1:...';
    const copyBtn = el('button', 'hud-btn');
    copyBtn.type = 'button';
    copyBtn.dataset.i18n = 'settings.copyCode';
    copyBtn.addEventListener('click', () => this.copyExportCode());
    exportRow.append(this.exportInputEl, copyBtn);

    this.importAreaEl = el('textarea', 'save-import-area');
    this.importAreaEl.rows = 2;
    const importBtn = el('button', 'btn-secondary');
    importBtn.type = 'button';
    importBtn.dataset.i18n = 'settings.importApply';
    importBtn.addEventListener('click', () => this.handleImportSave());

    saveBox.append(exportBtn, exportRow, this.importAreaEl, importBtn);

    // Danger Zone
    const dangerZone = el('div', 'danger-zone');
    const dangerTitle = el('div', 'danger-title');
    dangerTitle.dataset.i18n = 'settings.dangerZone';
    this.resetConfirmNoteEl = el('div', 'danger-confirm-text hidden');
    this.resetConfirmNoteEl.dataset.i18n = 'settings.resetConfirm';
    this.resetBtnEl = el('button', 'btn-danger');
    this.resetBtnEl.type = 'button';
    this.resetBtnEl.addEventListener('click', () => this.handleResetSaveClick());
    dangerZone.append(dangerTitle, this.resetConfirmNoteEl, this.resetBtnEl);

    body.append(cloudTitle, this.cloudCardEl, langRow, soundRow, hapticsRow, saveTitle, saveBox, dangerZone);

    const footer = el('div', 'modal-footer');
    const doneBtn = el('button', 'btn-secondary');
    doneBtn.type = 'button';
    doneBtn.dataset.i18n = 'common.close';
    doneBtn.addEventListener('click', () => this.closeSettings());
    footer.appendChild(doneBtn);

    card.append(header, body, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private buildCloudCard(): HTMLDivElement {
    const card = el('div', 'cloud-card');

    const headerRow = el('div', 'cloud-header-row');
    const accountWrap = el('div', 'cloud-account-wrap');
    this.cloudAvatarEl = el('div', 'cloud-avatar', '☁');
    const accountText = el('div', 'cloud-account-text');
    this.cloudAccountNameEl = el('div', 'cloud-account-name');
    this.cloudAccountEmailEl = el('div', 'cloud-account-email');
    accountText.append(this.cloudAccountNameEl, this.cloudAccountEmailEl);
    accountWrap.append(this.cloudAvatarEl, accountText);

    this.cloudStatusBadgeEl = el('span', 'cloud-status-badge is-offline');
    headerRow.append(accountWrap, this.cloudStatusBadgeEl);

    this.cloudLastSyncedEl = el('div', 'cloud-last-synced');

    // Optional Client ID setup box (when unconfigured)
    this.cloudSetupBoxEl = el('div', 'cloud-setup-box hidden');
    const setupHint = el('div', 'cloud-setup-hint');
    setupHint.dataset.i18n = 'cloud.setupHint';
    const clientLabel = el('label', 'cloud-input-label');
    clientLabel.dataset.i18n = 'cloud.clientIdLabel';
    const inputRow = el('div', 'cloud-client-row');
    this.cloudClientIdInputEl = el('input', 'save-code-input cloud-client-input');
    this.cloudClientIdInputEl.type = 'text';
    this.cloudClientIdInputEl.autocomplete = 'off';
    this.cloudClientIdInputEl.spellcheck = false;
    const saveIdBtn = el('button', 'hud-btn cloud-save-id-btn');
    saveIdBtn.type = 'button';
    saveIdBtn.dataset.i18n = 'cloud.saveClientId';
    saveIdBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.handleSaveClientId();
    });
    inputRow.append(this.cloudClientIdInputEl, saveIdBtn);
    this.cloudSetupBoxEl.append(setupHint, clientLabel, inputRow);

    // Error box
    this.cloudErrorBoxEl = el('div', 'cloud-error-box hidden');

    // Inline conflict trigger row
    this.cloudConflictRowEl = el('div', 'cloud-conflict-row hidden');
    const conflictBtn = el('button', 'cloud-conflict-btn');
    conflictBtn.type = 'button';
    conflictBtn.dataset.i18n = 'cloud.conflictTitle';
    conflictBtn.addEventListener('click', () => {
      this.audio.unlock();
      const conflict = this.cloudSync.getState().conflict;
      if (conflict) this.openConflictModal(conflict);
    });
    this.cloudConflictRowEl.appendChild(conflictBtn);

    // Action buttons
    this.cloudActionsRowEl = el('div', 'cloud-actions-row');
    this.cloudSignInBtnEl = el('button', 'btn-google-signin');
    this.cloudSignInBtnEl.type = 'button';
    const gMark = el('span', 'google-mark', 'G');
    const signInLbl = el('span');
    signInLbl.dataset.i18n = 'cloud.signIn';
    this.cloudSignInBtnEl.append(gMark, signInLbl);
    this.cloudSignInBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      void this.handleCloudSignIn();
    });

    this.cloudSyncNowBtnEl = el('button', 'btn-secondary cloud-sync-btn');
    this.cloudSyncNowBtnEl.type = 'button';
    this.cloudSyncNowBtnEl.dataset.i18n = 'cloud.syncNow';
    this.cloudSyncNowBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      void this.handleCloudSyncNow();
    });

    this.cloudSignOutBtnEl = el('button', 'btn-danger cloud-signout-btn');
    this.cloudSignOutBtnEl.type = 'button';
    this.cloudSignOutBtnEl.dataset.i18n = 'cloud.signOut';
    this.cloudSignOutBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.handleCloudSignOut();
    });

    this.cloudActionsRowEl.append(
      this.cloudSignInBtnEl,
      this.cloudSyncNowBtnEl,
      this.cloudSignOutBtnEl,
    );

    const autoNote = el('div', 'cloud-auto-note');
    autoNote.dataset.i18n = 'cloud.autoSyncNote';

    card.append(
      headerRow,
      this.cloudLastSyncedEl,
      this.cloudSetupBoxEl,
      this.cloudErrorBoxEl,
      this.cloudConflictRowEl,
      this.cloudActionsRowEl,
      autoNote,
    );
    return card;
  }

  private buildConflictModal(): HTMLDivElement {
    const backdrop = el('div', 'modal-backdrop conflict-modal hidden');
    const card = el('div', 'modal-card');

    const header = el('div', 'modal-header');
    const hText = el('div');
    const title = el('h2', 'modal-title');
    title.dataset.i18n = 'cloud.conflictTitle';
    this.conflictSubtitleEl = el('p', 'modal-subtitle');
    hText.append(title, this.conflictSubtitleEl);
    header.appendChild(hText);

    const body = el('div', 'modal-body');
    this.conflictGridEl = el('div', 'conflict-grid');
    body.appendChild(this.conflictGridEl);

    const footer = el('div', 'modal-footer conflict-footer');
    const actionsRow = el('div', 'conflict-actions');

    this.conflictUseLocalBtnEl = el('button', 'btn-secondary conflict-btn-local');
    this.conflictUseLocalBtnEl.type = 'button';
    this.conflictUseLocalBtnEl.dataset.i18n = 'cloud.useLocal';
    this.conflictUseLocalBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      void this.handleResolveConflict('local');
    });

    this.conflictUseCloudBtnEl = el('button', 'btn-primary-glow conflict-btn-cloud');
    this.conflictUseCloudBtnEl.type = 'button';
    this.conflictUseCloudBtnEl.dataset.i18n = 'cloud.useCloud';
    this.conflictUseCloudBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      void this.handleResolveConflict('remote');
    });

    actionsRow.append(this.conflictUseLocalBtnEl, this.conflictUseCloudBtnEl);
    footer.appendChild(actionsRow);

    card.append(header, body, footer);
    backdrop.appendChild(card);
    return backdrop;
  }

  private bindEvents(): void {
    this.speedBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      const idx = SPEED_CYCLE.indexOf(this.engine.gameSpeed);
      const next = SPEED_CYCLE[(idx + 1) % SPEED_CYCLE.length];
      this.engine.setGameSpeed(next);
      this.audio.haptic(8);
      this.syncTopHud();
    });

    this.pauseBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      if (!this.engine.isRunning || this.engine.isGameOver || this.engine.awaitingPerkChoice) return;
      this.pauseGame();
    });

    this.canvasEl.addEventListener('pointerdown', (e: PointerEvent) => {
      this.audio.unlock();
      if (
        this.screen !== 'playing' ||
        this.engine.isPaused ||
        this.engine.awaitingPerkChoice ||
        this.engine.isGameOver
      ) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const world = this.renderer.screenToWorld(e.clientX, e.clientY);
      const slotIdx = this.engine.findSlotAt(world.x, world.y, 30);
      if (slotIdx !== null) {
        this.audio.haptic(10);
        this.openTurretSheet(slotIdx);
        return;
      }

      const focusedId = this.engine.focusEnemyAt(world.x, world.y, 34);
      if (focusedId !== null) {
        this.audio.haptic(12);
        this.showToast(this.tr('hud.focused'), 'gold');
        if (this.selectedSlotIndex !== null) {
          this.closeTurretSheet();
        }
        this.syncArenaOverlays();
        return;
      }

      if (this.selectedSlotIndex !== null) {
        this.closeTurretSheet();
      }
      this.syncArenaOverlays();
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.renderer.resize();
      });
      this.resizeObserver.observe(this.arenaWrapEl);
    }

    window.addEventListener('resize', this.handleWindowResize);
    window.addEventListener('orientationchange', this.handleWindowResize);
    window.addEventListener('pagehide', this.handlePageHide);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  private handleWindowResize = (): void => {
    this.renderer.resize();
  };

  private handleVisibilityChange = (): void => {
    if (document.hidden && this.engine.isRunning && !this.engine.isGameOver) {
      this.engine.persistCheckpoint(this.save);
      this.cloudSync.scheduleAutoSync(() => this.save, 500);
    }
    this.lastFrameTime = performance.now();
  };

  private handlePageHide = (): void => {
    if (this.engine.isRunning && !this.engine.isGameOver) {
      this.engine.persistCheckpoint(this.save);
      this.cloudSync.scheduleAutoSync(() => this.save, 500);
    }
  };

  /* ------------------------------------------------------------------------ */
  /*                           Language & Static Text                         */
  /* ------------------------------------------------------------------------ */

  private setLanguage(lang: Language, options?: { persist?: boolean }): void {
    const persist = options?.persist !== false;
    if (this.save.settings.lang === lang) return;
    this.save.settings.lang = lang;
    if (persist) {
      saveGame(this.save);
    }
    this.refreshLanguageUI();
    if (persist) {
      this.cloudSync.scheduleAutoSync(() => this.save);
    }
  }

  private refreshLanguageUI(): void {
    document.documentElement.lang = this.lang;

    this.applyLanguageToStaticUI();
    this.rebuildLobby();
    this.rebuildSkillButtons();
    this.rebuildUpgradeCards();
    this.rebuildWorkshopList();
    if (this.selectedSlotIndex !== null) {
      this.renderTurretSheet(this.selectedSlotIndex);
    }
    if (this.engine.awaitingPerkChoice) {
      this.renderPerkChoices();
    }
    if (!this.pauseModalEl.classList.contains('hidden')) {
      this.pauseSubtitleEl.textContent = this.tr('pause.subtitle', {
        tier: this.engine.tier,
        wave: this.engine.wave,
      });
      this.renderPausePerks();
    }
    if (!this.gameOverModalEl.classList.contains('hidden') && this.engine.lastRunSummary) {
      this.renderGameOverContent(this.engine.lastRunSummary);
    }
    if (!this.confirmResumeModalEl.classList.contains('hidden')) {
      this.renderConfirmSettleModal();
    }
    this.updateCloudUI(this.cloudSync.getState());
    this.syncUI();
  }

  private applyLanguageToStaticUI(): void {
    document.documentElement.lang = this.lang;
    const nodes = this.shellEl.querySelectorAll<HTMLElement>('[data-i18n]');
    for (const node of nodes) {
      const key = node.dataset.i18n;
      if (key) node.textContent = this.tr(key);
    }

    this.tabBtns.get('attack')!.textContent = this.tr('tab.attack');
    this.tabBtns.get('defense')!.textContent = this.tr('tab.defense');
    this.tabBtns.get('economy')!.textContent = this.tr('tab.economy');

    this.multBtns.get(1)!.textContent = this.tr('mult.x1');
    this.multBtns.get(5)!.textContent = this.tr('mult.x5');
    this.multBtns.get('max')!.textContent = this.tr('mult.max');

    this.importAreaEl.placeholder = this.tr('settings.importPlaceholder');
    this.cloudClientIdInputEl.placeholder = this.tr('cloud.clientIdPlaceholder');
    this.pauseBtnEl.setAttribute('aria-label', this.tr('hud.pause'));
    this.updateTabButtons();
    this.updateMultButtons();
    this.syncSettingsControls();
    this.updateResetButtonText();
  }

  private updateTabButtons(): void {
    for (const [cat, btn] of this.tabBtns.entries()) {
      btn.classList.toggle('is-active', cat === this.activeTab);
    }
  }

  private updateMultButtons(): void {
    for (const [mult, btn] of this.multBtns.entries()) {
      btn.classList.toggle('is-active', mult === this.buyMult);
    }
  }

  private toggleSound(): void {
    this.audio.unlock();
    this.save.settings.sound = !this.save.settings.sound;
    this.audio.updateSettings(this.save.settings);
    saveGame(this.save);
    this.syncSettingsControls();
    this.cloudSync.scheduleAutoSync(() => this.save);
  }

  private toggleHaptics(): void {
    this.audio.unlock();
    this.save.settings.haptics = !this.save.settings.haptics;
    this.audio.updateSettings(this.save.settings);
    saveGame(this.save);
    if (this.save.settings.haptics) this.audio.haptic(18);
    this.syncSettingsControls();
    this.cloudSync.scheduleAutoSync(() => this.save);
  }

  private syncSettingsControls(): void {
    const soundText = this.save.settings.sound ? this.tr('common.on') : this.tr('common.off');
    const hapticsText = this.save.settings.haptics ? this.tr('common.on') : this.tr('common.off');

    for (const btn of [this.pauseSoundBtn, this.settingsSoundBtn]) {
      btn.textContent = soundText;
      btn.classList.toggle('is-on', this.save.settings.sound);
    }
    for (const btn of [this.pauseHapticsBtn, this.settingsHapticsBtn]) {
      btn.textContent = hapticsText;
      btn.classList.toggle('is-on', this.save.settings.haptics);
    }

    const isVi = this.lang === 'vi';
    for (const btn of [this.pauseLangViBtn, this.settingsLangViBtn]) {
      btn.classList.toggle('is-active', isVi);
    }
    for (const btn of [this.pauseLangEnBtn, this.settingsLangEnBtn]) {
      btn.classList.toggle('is-active', !isVi);
    }
  }

  /* ------------------------------------------------------------------------ */
  /*                              Dynamic Builders                            */
  /* ------------------------------------------------------------------------ */

  private rebuildLobby(): void {
    this.lobbyCoinsEl.textContent = formatNum(this.save.coins);
    this.lobbyKillsEl.textContent = formatNum(this.save.totalKills);
    this.lobbyRunsEl.textContent = formatNum(this.save.totalRuns);
    this.renderResumeCard();

    this.tierListEl.innerHTML = '';
    for (const def of TIER_DEFS) {
      const unlocked = def.tier <= this.save.unlockedTier;
      const selected = def.tier === this.save.selectedTier;
      const best = this.save.bestWaveByTier[def.tier] ?? 0;

      const card = el('button', 'tier-card');
      card.type = 'button';
      card.style.setProperty('--tier-color', def.accentColor);
      card.disabled = !unlocked;
      if (selected) card.classList.add('is-selected');
      if (!unlocked) card.classList.add('is-locked');

      const left = el('div', 'tier-left');
      const badge = el('div', 'tier-badge', unlocked ? `T${def.tier}` : '🔒');
      const info = el('div', 'tier-info');
      info.append(
        el('div', 'tier-name', `${this.tr('lobby.tierNum', { n: def.tier })} · ${loc(def.name, this.lang)}`),
        el('div', 'tier-meta', `${this.tr('lobby.hpMult', { mult: def.hpMult })} · ${this.tr('lobby.dmgMult', { mult: def.damageMult })}`),
      );
      left.append(badge, info);

      const right = el('div', 'tier-right');
      right.appendChild(el('div', 'tier-mult', this.tr('lobby.coinMult', { mult: def.coinMult })));
      if (unlocked) {
        right.appendChild(
          el(
            'div',
            'tier-best',
            best > 0 ? this.tr('lobby.bestWave', { wave: best }) : this.tr('lobby.noBest'),
          ),
        );
      } else {
        right.appendChild(
          el(
            'div',
            'tier-lock-text',
            this.tr('lobby.tierLocked', { wave: TIER_UNLOCK_WAVE, prev: def.tier - 1 }),
          ),
        );
      }

      card.append(left, right);
      card.addEventListener('click', () => {
        if (!unlocked) return;
        this.audio.unlock();
        this.save.selectedTier = def.tier;
        saveGame(this.save);
        this.rebuildLobby();
      });

      this.tierListEl.appendChild(card);
    }
  }

  private rebuildSkillButtons(): void {
    const row = this.shellEl.querySelector<HTMLDivElement>('#skills-row');
    if (!row) return;
    row.innerHTML = '';
    this.skillRefs.clear();

    for (const type of SKILL_ORDER) {
      const def = SKILL_DEFS[type];
      const btn = el('button', 'skill-btn is-ready');
      btn.type = 'button';
      btn.style.setProperty('--s-color', def.color);

      const left = el('div', 'skill-left');
      left.appendChild(el('span', 'skill-icon', def.icon));
      const nameEl = el('span', 'skill-name', this.tr(`skill.${type}`));
      left.appendChild(nameEl);

      const statusEl = el('span', 'skill-status', this.tr('skill.ready'));
      btn.append(left, statusEl);

      btn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.engine.activateSkill(type)) {
          this.syncSkills();
          this.syncArenaOverlays();
        }
      });

      this.skillRefs.set(type, { btn, nameEl, statusEl });
      row.appendChild(btn);
    }
  }

  /**
   * Builds upgrade card DOM nodes ONCE per tab or language change.
   * Subsequent updates mutate only textContent, disabled, and classes.
   */
  private rebuildUpgradeCards(): void {
    this.upgradeGridEl.innerHTML = '';
    this.upgradeCardRefs.clear();

    const defs = IN_RUN_UPGRADES.filter((d) => d.category === this.activeTab);
    for (const def of defs) {
      const card = el('div', 'upgrade-card');
      card.style.setProperty('--u-color', def.accentColor);

      const head = el('div', 'upg-head');
      const titleWrap = el('div', 'upg-title-wrap');
      titleWrap.append(
        el('span', 'upg-icon', def.icon),
        el('span', 'upg-name', loc(def.name, this.lang)),
      );
      const lvEl = el('span', 'upg-lv', 'Lv 0/0');
      head.append(titleWrap, lvEl);

      const values = el('div', 'upg-values');
      const curEl = el('span', undefined, '0');
      const arrow = el('span', undefined, '→');
      const nextEl = el('span', 'upg-next', '0');
      values.append(curEl, arrow, nextEl);

      const buyBtn = el('button', 'upg-buy-btn');
      buyBtn.type = 'button';
      const costEl = el('span', undefined, '$0');
      const countEl = el('span', 'upg-count-tag');
      buyBtn.append(costEl, countEl);

      buyBtn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.engine.buyUpgrade(def.key, this.buyMult)) {
          this.syncTopHud();
          this.syncArenaOverlays();
          this.syncUpgradeCards();
        } else {
          const quote = this.engine.getUpgradeQuote(def.key, this.buyMult);
          if (!quote.isMaxed && !quote.canAfford) {
            this.showToast(this.tr('notify.notEnoughCash'), 'warn');
          }
        }
      });

      card.append(head, values, buyBtn);
      this.upgradeGridEl.appendChild(card);

      this.upgradeCardRefs.set(def.key, {
        card,
        lvEl,
        curEl,
        nextEl,
        buyBtn,
        costEl,
        countEl,
      });
    }
  }

  private rebuildWorkshopList(): void {
    const wrap = this.workshopModalEl.querySelector<HTMLDivElement>('#workshop-list-wrap');
    if (!wrap) return;
    wrap.innerHTML = '';
    this.workshopRefs.clear();

    const groups: UpgradeCategory[] = ['attack', 'defense', 'economy'];
    for (const cat of groups) {
      const items = WORKSHOP_UPGRADES.filter((u) => u.category === cat);
      if (items.length === 0) continue;

      wrap.appendChild(el('div', 'workshop-group-title', this.tr(`tab.${cat}`)));
      const list = el('div', 'workshop-list');

      for (const def of items) {
        const row = el('div', 'workshop-row');
        row.style.setProperty('--u-color', def.accentColor);

        const left = el('div', 'workshop-left');
        left.appendChild(el('div', 'workshop-icon', def.icon));

        const info = el('div', 'workshop-info');
        const name = el('div', 'workshop-name', loc(def.name, this.lang));
        const desc = el('div', 'workshop-desc', loc(def.description, this.lang));
        const lvEl = el('div', 'workshop-lv');
        info.append(name, desc, lvEl);
        left.appendChild(info);

        const btn = el('button', 'workshop-buy-btn');
        btn.type = 'button';
        btn.addEventListener('click', () => {
          this.audio.unlock();
          if (purchaseWorkshopUpgrade(this.save, def.key)) {
            this.audio.playUpgrade();
            this.syncWorkshopList();
            this.lobbyCoinsEl.textContent = formatNum(this.save.coins);
            this.coinsValEl.textContent = formatNum(this.save.coins);
            this.cloudSync.scheduleAutoSync(() => this.save);
          } else {
            const lv = this.save.workshopLevels[def.key] ?? 0;
            if (lv < def.maxLevel) {
              this.showToast(this.tr('notify.notEnoughCoins'), 'warn');
            }
          }
        });

        row.append(left, btn);
        list.appendChild(row);
        this.workshopRefs.set(def.key, { row, lvEl, btn });
      }

      wrap.appendChild(list);
    }

    this.syncWorkshopList();
  }

  private syncWorkshopList(): void {
    this.workshopBalanceEl.textContent = `◈ ${formatNum(this.save.coins)}`;
    for (const def of WORKSHOP_UPGRADES) {
      const refs = this.workshopRefs.get(def.key);
      if (!refs) continue;
      const lv = this.save.workshopLevels[def.key] ?? 0;
      const maxed = lv >= def.maxLevel;
      const cost = getWorkshopCost(def.key, lv);
      const affordable = !maxed && this.save.coins >= cost;

      refs.lvEl.textContent = this.tr('upgrade.lv', { lv, max: def.maxLevel });
      refs.row.classList.toggle('is-affordable', affordable);
      refs.btn.classList.toggle('is-affordable', affordable);
      refs.btn.classList.toggle('is-maxed', maxed);
      refs.btn.disabled = maxed || !affordable;
      refs.btn.textContent = maxed
        ? this.tr('workshop.maxed')
        : `◈ ${formatNum(cost)}`;
    }
  }

  /* ------------------------------------------------------------------------ */
  /*                              Turret Sheet                                */
  /* ------------------------------------------------------------------------ */

  private openTurretSheet(slotIndex: number): void {
    this.selectedSlotIndex = slotIndex;
    this.renderer.setSelectedSlot(slotIndex);
    this.turretSheetEl.classList.remove('hidden');
    this.renderTurretSheet(slotIndex);
  }

  private closeTurretSheet(): void {
    this.selectedSlotIndex = null;
    this.turretSheetMode = 'closed';
    this.turretBuildRefs = [];
    this.turretUpgradeBtnRef = null;
    this.renderer.setSelectedSlot(null);
    this.turretSheetEl.classList.add('hidden');
  }

  private renderTurretSheet(slotIndex: number): void {
    const slot = this.engine.slots[slotIndex];
    if (!slot) {
      this.closeTurretSheet();
      return;
    }

    this.turretSheetTitleEl.textContent = this.tr('turret.title', { n: slotIndex + 1 });
    this.turretSheetBodyEl.innerHTML = '';
    this.turretBuildRefs = [];
    this.turretUpgradeBtnRef = null;

    if (slot.turretType === null) {
      this.turretSheetMode = 'empty';
      this.turretSheetSubEl.textContent = this.tr('turret.selectPrompt');

      const grid = el('div', 'turret-build-list');
      for (const type of TURRET_ORDER) {
        const def = TURRET_DEFS[type];
        const cost = def.levels[0].cost;
        const card = el('button', 'turret-build-card');
        card.type = 'button';
        card.style.setProperty('--t-color', def.color);
        card.title = loc(def.description, this.lang);

        card.append(
          el('div', 'turret-build-icon', def.icon),
          el('div', 'turret-build-name', loc(def.name, this.lang)),
        );
        const costEl = el('div', 'turret-build-cost', `$${formatNum(cost)}`);
        card.appendChild(costEl);

        card.addEventListener('click', () => {
          this.audio.unlock();
          if (this.engine.buildTurret(slotIndex, type)) {
            this.showToast(
              this.tr('notify.turretBuilt', { name: loc(def.name, this.lang) }),
            );
            this.renderTurretSheet(slotIndex);
            this.syncTopHud();
            this.syncUpgradeCards();
          } else {
            this.showToast(this.tr('notify.notEnoughCash'), 'warn');
          }
        });

        this.turretBuildRefs.push({ type, btn: card, costEl });
        grid.appendChild(card);
      }

      const note = el('div', 'turret-desc-note', this.tr('turret.refund'));
      this.turretSheetBodyEl.append(grid, note);
      this.syncTurretSheetAffordability();
      return;
    }

    // Occupied slot
    this.turretSheetMode = 'occupied';
    const def = TURRET_DEFS[slot.turretType];
    const currStats = def.levels[Math.min(def.levels.length - 1, slot.level - 1)];
    const isMaxed = slot.level >= def.levels.length;
    const nextStats = isMaxed ? null : def.levels[slot.level];
    const upgCost = this.engine.getTurretUpgradeCost(slotIndex);
    const sellVal = this.engine.getTurretSellValue(slotIndex);

    this.turretSheetSubEl.textContent = `${loc(def.name, this.lang)} · ${loc(def.description, this.lang)}`;

    const body = el('div', 'turret-occupied-body');

    const statsTop = el('div', 'turret-stats-row');
    statsTop.appendChild(
      el('span', 'turret-sheet-title', `${def.icon} ${this.tr('turret.level', { lv: slot.level })}`),
    );
    const pips = el('div', 'turret-pips');
    pips.style.setProperty('--t-color', def.color);
    for (let i = 1; i <= def.levels.length; i += 1) {
      const pip = el('div', i <= slot.level ? 'turret-pip is-filled' : 'turret-pip');
      pips.appendChild(pip);
    }
    statsTop.appendChild(pips);

    const statGrid = el('div', 'turret-stat-grid');
    statGrid.append(
      this.createTurretStatBox(this.tr('turret.dmg'), formatNum(currStats.damage), nextStats ? formatNum(nextStats.damage) : null),
      this.createTurretStatBox(this.tr('turret.spd'), `${currStats.fireRate.toFixed(1)}/s`, nextStats ? `${nextStats.fireRate.toFixed(1)}/s` : null),
      this.createTurretStatBox(this.tr('turret.rng'), `${currStats.range}`, nextStats ? `${nextStats.range}` : null),
    );

    const actionRow = el('div', 'turret-action-row');
    const upgBtn = el('button', 'turret-upgrade-btn');
    upgBtn.type = 'button';
    if (isMaxed || upgCost === null) {
      upgBtn.textContent = this.tr('turret.maxed');
      upgBtn.disabled = true;
      this.turretUpgradeCostRef = Infinity;
    } else {
      upgBtn.textContent = `${this.tr('turret.upgrade')} · $${formatNum(upgCost)}`;
      this.turretUpgradeCostRef = upgCost;
      upgBtn.addEventListener('click', () => {
        this.audio.unlock();
        if (this.engine.upgradeTurret(slotIndex)) {
          this.showToast(
            this.tr('notify.turretUpgraded', {
              name: loc(def.name, this.lang),
              lv: this.engine.slots[slotIndex].level,
            }),
          );
          this.renderTurretSheet(slotIndex);
          this.syncTopHud();
          this.syncUpgradeCards();
        } else {
          this.showToast(this.tr('notify.notEnoughCash'), 'warn');
        }
      });
    }
    this.turretUpgradeBtnRef = upgBtn;

    const sellBtn = el('button', 'turret-sell-btn', this.tr('turret.sell', { value: `$${formatNum(sellVal)}` }));
    sellBtn.type = 'button';
    sellBtn.addEventListener('click', () => {
      this.audio.unlock();
      if (this.engine.sellTurret(slotIndex)) {
        this.showToast(this.tr('notify.turretSold', { value: `$${formatNum(sellVal)}` }));
        this.renderTurretSheet(slotIndex);
        this.syncTopHud();
        this.syncUpgradeCards();
      }
    });

    actionRow.append(upgBtn, sellBtn);
    body.append(statsTop, statGrid, actionRow);
    this.turretSheetBodyEl.appendChild(body);
    this.syncTurretSheetAffordability();
  }

  private createTurretStatBox(label: string, curr: string, next: string | null): HTMLDivElement {
    const box = el('div', 'turret-stat-box');
    box.appendChild(el('span', 'turret-stat-label', label));
    const val = el('span', 'turret-stat-val');
    val.textContent = curr;
    if (next && next !== curr) {
      val.appendChild(el('span', 'turret-stat-next', ` → ${next}`));
    }
    box.appendChild(val);
    return box;
  }

  private syncTurretSheetAffordability(): void {
    if (this.turretSheetMode === 'empty') {
      for (const ref of this.turretBuildRefs) {
        const cost = TURRET_DEFS[ref.type].levels[0].cost;
        const ok = this.engine.cash >= cost;
        ref.btn.disabled = !ok;
        ref.btn.classList.toggle('is-affordable', ok);
      }
    } else if (this.turretSheetMode === 'occupied' && this.turretUpgradeBtnRef) {
      if (Number.isFinite(this.turretUpgradeCostRef)) {
        this.turretUpgradeBtnRef.disabled = this.engine.cash < this.turretUpgradeCostRef;
      }
    }
  }

  /* ------------------------------------------------------------------------ */
  /*                          Screens & Modal Flows                           */
  /* ------------------------------------------------------------------------ */

  private renderResumeCard(): void {
    const activeRun = this.save.activeRun;
    if (!activeRun) {
      this.resumeCardEl.classList.add('hidden');
      return;
    }
    const coins = Math.floor(Math.max(0, activeRun.rawCoinsEarned, activeRun.coinsEarned));
    const ts = formatTimestamp(activeRun.savedAt, this.lang) ?? this.tr('cloud.never');
    this.resumeCardEl.classList.remove('hidden');
    this.resumeTitleEl.textContent = this.tr('resume.title');
    this.resumeSubtitleEl.textContent = this.tr('resume.subtitle', {
      tier: activeRun.tier,
      wave: activeRun.wave,
      coins: formatNum(coins),
    });
    this.resumePerkBadgeEl.textContent = this.tr('resume.perkPending');
    this.resumePerkBadgeEl.classList.toggle('hidden', !activeRun.awaitingPerkChoice);
    this.resumeSavedAtEl.textContent = this.tr('resume.savedAt', { time: ts });
    this.resumeBtnEl.textContent = this.tr('resume.button');
    this.resumeNewRunBtnEl.textContent = this.tr('resume.newRun');
  }

  private openConfirmSettleModal(): void {
    if (!this.save.activeRun) return;
    this.renderConfirmSettleModal();
    this.confirmResumeModalEl.classList.remove('hidden');
  }

  private closeConfirmSettleModal(): void {
    this.confirmResumeModalEl.classList.add('hidden');
  }

  private renderConfirmSettleModal(): void {
    const activeRun = this.save.activeRun;
    if (!activeRun) return;
    const coins = Math.floor(Math.max(0, activeRun.rawCoinsEarned, activeRun.coinsEarned));
    this.confirmResumeTitleEl.textContent = this.tr('resume.confirmTitle');
    this.confirmResumeDescEl.textContent = this.tr('resume.confirmDesc', {
      tier: activeRun.tier,
      wave: activeRun.wave,
      coins: formatNum(coins),
    });
    this.confirmResumeOkBtnEl.textContent = this.tr('resume.confirmOk');
    this.confirmResumeCancelBtnEl.textContent = this.tr('resume.confirmCancel');
  }

  private resumeSavedRun(): void {
    const snapshot = this.save.activeRun;
    if (!snapshot) return;
    this.audio.unlock();

    this.screen = 'playing';
    this.lobbyEl.classList.add('hidden');
    this.confirmResumeModalEl.classList.add('hidden');
    this.gameOverModalEl.classList.add('hidden');
    this.pauseModalEl.classList.add('hidden');
    this.perkModalEl.classList.add('hidden');
    this.workshopModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
    this.closeTurretSheet();

    this.renderer.resize();
    this.engine.resumeRun(snapshot, this.save);
    this.rebuildUpgradeCards();
    this.syncUI();

    if (!this.engine.awaitingPerkChoice) {
      this.pauseGame();
    }

    this.showToast(
      this.tr('resume.resumedToast', {
        tier: snapshot.tier,
        wave: snapshot.wave,
      }),
    );
  }

  private handleSaveAndReturnToLobby(): void {
    const snap = this.engine.persistCheckpoint(this.save);
    const wave = snap?.wave ?? this.engine.wave;
    this.engine.returnToLobbyWithoutEnding();
    this.pauseModalEl.classList.add('hidden');
    this.closeTurretSheet();
    this.showLobby();
    this.showToast(this.tr('resume.savedToast', { wave }), 'gold');
    this.cloudSync.scheduleAutoSync(() => this.save, 1000);
  }

  private showLobby(): void {
    this.screen = 'lobby';
    this.closeTurretSheet();
    this.pauseModalEl.classList.add('hidden');
    this.perkModalEl.classList.add('hidden');
    this.gameOverModalEl.classList.add('hidden');
    this.workshopModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
    this.confirmResumeModalEl.classList.add('hidden');
    this.rebuildLobby();
    this.lobbyEl.classList.remove('hidden');
    this.renderer.resize();
  }

  private startBattle(tier: number): void {
    this.screen = 'playing';
    this.lobbyEl.classList.add('hidden');
    this.confirmResumeModalEl.classList.add('hidden');
    this.gameOverModalEl.classList.add('hidden');
    this.pauseModalEl.classList.add('hidden');
    this.perkModalEl.classList.add('hidden');
    this.workshopModalEl.classList.add('hidden');
    this.settingsModalEl.classList.add('hidden');
    this.closeTurretSheet();

    this.engine.startRun(tier, this.save);
    this.renderer.resize();
    this.rebuildUpgradeCards();
    this.syncUI();
  }

  private pauseGame(): void {
    this.engine.setPaused(true);
    this.pauseSubtitleEl.textContent = this.tr('pause.subtitle', {
      tier: this.engine.tier,
      wave: this.engine.wave,
    });
    this.renderPausePerks();
    this.syncSettingsControls();
    this.pauseModalEl.classList.remove('hidden');
  }

  private resumeGame(): void {
    this.engine.setPaused(false);
    this.pauseModalEl.classList.add('hidden');
    this.lastFrameTime = performance.now();
  }

  private renderPausePerks(): void {
    this.pausePerksEl.innerHTML = '';
    const entries = Object.entries(this.engine.perkStacks).filter(([, v]) => (v ?? 0) > 0);
    if (entries.length === 0) {
      this.pausePerksEl.appendChild(el('div', 'empty-note', '—'));
      return;
    }

    for (const [id, count] of entries) {
      const def = PERK_MAP[id];
      if (!def) continue;
      const chip = el('div', `perk-chip rarity-${def.rarity}`);
      chip.textContent = `${def.icon} ${loc(def.name, this.lang)} ×${count}`;
      this.pausePerksEl.appendChild(chip);
    }
  }

  private handlePerkDraft(): void {
    this.closeTurretSheet();
    this.pauseModalEl.classList.add('hidden');
    this.renderPerkChoices();
    this.perkModalEl.classList.remove('hidden');
  }

  private renderPerkChoices(): void {
    this.perkSubtitleEl.textContent = this.tr('perk.subtitle', { wave: this.engine.wave });
    this.perkListEl.innerHTML = '';

    for (const perk of this.engine.perkChoices) {
      const stacks = this.engine.perkStacks[perk.id] ?? 0;
      const card = el('button', `perk-card rarity-${perk.rarity}`);
      card.type = 'button';

      const iconBox = el('div', 'perk-icon-box', perk.icon);
      const content = el('div', 'perk-content');

      const topRow = el('div', 'perk-top-row');
      topRow.appendChild(
        el('span', 'perk-rarity-badge', this.tr(`perk.rarity.${perk.rarity}`)),
      );
      topRow.appendChild(
        el('span', 'perk-stack-badge', this.tr('perk.stack', { n: stacks + 1, max: perk.maxStacks })),
      );

      content.append(
        topRow,
        el('div', 'perk-name', loc(perk.name, this.lang)),
        el('div', 'perk-desc', loc(perk.description, this.lang)),
      );

      card.append(iconBox, content);
      card.addEventListener('click', () => {
        this.audio.unlock();
        if (this.engine.selectPerk(perk.id as PerkId)) {
          this.perkModalEl.classList.add('hidden');
          this.lastFrameTime = performance.now();
          this.syncUI();
        }
      });

      this.perkListEl.appendChild(card);
    }
  }

  private handleTierUnlocked(newTier: number): void {
    this.showToast(this.tr('notify.tierUnlocked', { tier: newTier }), 'gold');
    this.cloudSync.scheduleAutoSync(() => this.save);
  }

  private handleGameOver(summary: RunSummary): void {
    this.closeTurretSheet();
    this.pauseModalEl.classList.add('hidden');
    this.perkModalEl.classList.add('hidden');
    this.renderGameOverContent(summary);
    this.gameOverModalEl.classList.remove('hidden');
    this.syncTopHud();
    this.cloudSync.scheduleAutoSync(() => this.save);
  }

  private renderGameOverContent(summary: RunSummary): void {
    this.gameOverTitleEl.textContent = summary.unlockedNextTier
      ? this.tr('gameover.victoryTitle')
      : this.tr('gameover.title');

    this.gameOverBodyEl.innerHTML = '';

    if (summary.isNewBest || summary.unlockedNextTier) {
      const banners = el('div', 'gameover-banners');
      if (summary.unlockedNextTier) {
        banners.appendChild(
          el('div', 'banner-tier-unlocked', `★ ${this.tr('gameover.tierUnlocked', { tier: summary.tier + 1 })} ★`),
        );
      }
      if (summary.isNewBest) {
        banners.appendChild(el('div', 'badge-new-best', this.tr('gameover.newBest')));
      }
      this.gameOverBodyEl.appendChild(banners);
    }

    const grid = el('div', 'summary-grid');
    grid.append(
      this.createSummaryStat(this.tr('gameover.waveReached'), `W${summary.waveReached}`),
      this.createSummaryStat(this.tr('gameover.time'), formatDuration(summary.durationSeconds)),
      this.createSummaryStat(this.tr('gameover.kills'), formatNum(summary.kills)),
      this.createSummaryStat(this.tr('gameover.bossKills'), formatNum(summary.bossKills)),
      this.createSummaryStat(this.tr('gameover.cashEarned'), `$${formatNum(summary.cashEarned)}`),
      this.createSummaryStat(
        this.tr('gameover.coinsEarned'),
        `◈ ${formatNum(summary.coinsEarned)}`,
        true,
      ),
    );
    this.gameOverBodyEl.appendChild(grid);
  }

  private createSummaryStat(label: string, value: string, highlight = false): HTMLDivElement {
    const box = el('div', highlight ? 'summary-stat is-highlight' : 'summary-stat');
    box.append(el('span', 'summary-label', label), el('span', 'summary-value', value));
    return box;
  }

  private openWorkshop(origin: WorkshopOrigin): void {
    this.workshopOrigin = origin;
    this.syncWorkshopList();
    this.workshopModalEl.classList.remove('hidden');
  }

  private closeWorkshop(): void {
    this.workshopModalEl.classList.add('hidden');
    if (this.workshopOrigin === 'gameover') {
      this.gameOverModalEl.classList.remove('hidden');
    } else {
      this.rebuildLobby();
    }
  }

  private openSettings(focusCloud = false): void {
    this.resetArmed = false;
    this.updateResetButtonText();
    this.exportInputEl.value = '';
    this.importAreaEl.value = '';
    if (!this.cloudClientIdInputEl.value) {
      this.cloudClientIdInputEl.value = getClientId();
    }
    this.cloudSync.refreshAuthStatus();
    this.syncSettingsControls();
    this.updateCloudUI(this.cloudSync.getState());
    this.settingsModalEl.classList.remove('hidden');
    if (focusCloud) {
      this.settingsModalBodyEl.scrollTop = 0;
      this.cloudCardEl.classList.remove('is-focused');
      void this.cloudCardEl.offsetWidth;
      this.cloudCardEl.classList.add('is-focused');
    }
  }

  private closeSettings(): void {
    this.resetArmed = false;
    if (this.resetArmTimer !== null) {
      window.clearTimeout(this.resetArmTimer);
      this.resetArmTimer = null;
    }
    this.settingsModalEl.classList.add('hidden');
    this.rebuildLobby();
  }

  private handleExportSave(): void {
    const code = exportSaveString(this.save);
    this.exportInputEl.value = code;
    void this.copyText(code);
  }

  private copyExportCode(): void {
    const code = this.exportInputEl.value || exportSaveString(this.save);
    this.exportInputEl.value = code;
    void this.copyText(code);
  }

  private async copyText(text: string): Promise<void> {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        this.showToast(this.tr('notify.copied'));
        return;
      }
      this.exportInputEl.focus();
      this.exportInputEl.select();
      const ok = document.execCommand('copy');
      this.showToast(this.tr(ok ? 'notify.copied' : 'notify.copyFailed'), ok ? 'default' : 'warn');
    } catch {
      this.showToast(this.tr('notify.copyFailed'), 'warn');
    }
  }

  private handleImportSave(): void {
    const raw = this.importAreaEl.value.trim();
    const imported = importSaveString(raw);
    if (!imported) {
      this.showToast(this.tr('notify.importInvalid'), 'warn');
      return;
    }
    this.save = imported;
    this.engine.setActiveSave(this.save);
    saveGame(this.save);
    this.audio.updateSettings(this.save.settings);
    this.exportInputEl.value = '';
    this.importAreaEl.value = '';
    this.refreshLanguageUI();
    this.showToast(this.tr('notify.imported'));
    this.cloudSync.scheduleAutoSync(() => this.save);
  }

  private handleResetSaveClick(): void {
    if (!this.resetArmed) {
      this.resetArmed = true;
      this.updateResetButtonText();
      if (this.resetArmTimer !== null) window.clearTimeout(this.resetArmTimer);
      this.resetArmTimer = window.setTimeout(() => {
        this.resetArmed = false;
        this.updateResetButtonText();
      }, 5000);
      return;
    }

    if (this.resetArmTimer !== null) {
      window.clearTimeout(this.resetArmTimer);
      this.resetArmTimer = null;
    }
    this.resetArmed = false;
    this.cloudSync.cancelAutoSync();
    this.save = resetSave();
    this.engine.setActiveSave(this.save);
    this.audio.updateSettings(this.save.settings);
    this.exportInputEl.value = '';
    this.importAreaEl.value = '';
    this.refreshLanguageUI();
    this.updateResetButtonText();
    this.showToast(this.tr('notify.resetDone'), 'warn');
  }

  private updateResetButtonText(): void {
    this.resetBtnEl.classList.toggle('is-armed', this.resetArmed);
    this.resetConfirmNoteEl.classList.toggle('hidden', !this.resetArmed);
    this.resetBtnEl.textContent = this.resetArmed
      ? this.tr('common.confirm')
      : this.tr('settings.resetSave');
  }

  private showToast(message: string, variant: 'default' | 'gold' | 'warn' = 'default'): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('toast-gold', 'toast-warn');
    if (variant === 'gold') this.toastEl.classList.add('toast-gold');
    if (variant === 'warn') this.toastEl.classList.add('toast-warn');
    this.toastEl.classList.add('is-visible');

    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, 2200);
  }

  /* ------------------------------------------------------------------------ */
  /*                        Google Drive Cloud Sync                           */
  /* ------------------------------------------------------------------------ */

  private applySyncedSave(remote: SaveData): void {
    const prevLang = this.save.settings.lang;
    const runningCheckpoint =
      this.screen === 'playing' && this.engine.isRunning && !this.engine.isGameOver
        ? this.engine.createCheckpoint()
        : null;
    const shouldExitActiveBattle =
      runningCheckpoint !== null &&
      !activeRunMatches(runningCheckpoint, remote.activeRun ?? null);

    this.save = remote;
    // Keep engine's commit target synced without mutating active in-run battle stats.
    this.engine.setActiveSave(remote);
    this.closeConfirmSettleModal();
    this.exportInputEl.value = '';
    this.audio.updateSettings(remote.settings);
    this.syncSettingsControls();

    if (shouldExitActiveBattle) {
      this.pausedByConflict = false;
      this.engine.returnToLobbyWithoutEnding();
      this.showLobby();
    }

    if (remote.settings.lang !== prevLang) {
      this.refreshLanguageUI();
    } else {
      this.rebuildLobby();
      this.syncWorkshopList();
      this.syncTopHud();
    }
    this.showToast(this.tr('cloud.downloadedToast'));
  }

  private handleSaveClientId(): void {
    const raw = this.cloudClientIdInputEl.value.trim();
    this.cloudSync.setCustomClientId(raw);
    if (raw) {
      this.showToast(this.tr('cloud.clientIdSaved'));
    }
  }

  private async handleCloudSignIn(): Promise<void> {
    const applied = await this.cloudSync.signIn(this.save);
    const st = this.cloudSync.getState();
    if (applied) return; // applySyncedSave already displayed downloadedToast
    if (st.status === 'synced' && st.account?.email) {
      this.showToast(this.tr('cloud.signedInToast', { email: st.account.email }));
    } else if (st.status === 'conflict') {
      this.showToast(this.tr('cloud.conflictToast'), 'gold');
    } else if (st.status === 'error' && st.errorMessage) {
      this.showToast(this.tr('cloud.syncErrorToast', { error: st.errorMessage }), 'warn');
    } else if (st.status === 'signed_out' && st.errorMessage) {
      this.showToast(this.tr('cloud.syncErrorToast', { error: st.errorMessage }), 'warn');
    }
  }

  private async handleCloudSyncNow(): Promise<void> {
    const applied = await this.cloudSync.syncNow(this.save);
    const st = this.cloudSync.getState();
    if (applied) return; // applySyncedSave already displayed downloadedToast
    if (st.status === 'synced') {
      this.showToast(this.tr('cloud.upToDateToast'));
    } else if (st.status === 'conflict') {
      this.showToast(this.tr('cloud.conflictToast'), 'gold');
    } else if (st.status === 'signed_out' && st.errorMessage) {
      this.showToast(this.tr('cloud.tokenExpiredToast'), 'warn');
    } else if (st.status === 'error' && st.errorMessage) {
      this.showToast(this.tr('cloud.syncErrorToast', { error: st.errorMessage }), 'warn');
    }
  }

  private handleCloudSignOut(): void {
    this.cloudSync.signOut();
    this.showToast(this.tr('cloud.signedOutToast'));
  }

  private async handleResolveConflict(choice: 'local' | 'remote'): Promise<void> {
    if (this.conflictResolving) return;
    this.conflictResolving = true;
    this.conflictUseLocalBtnEl.disabled = true;
    this.conflictUseCloudBtnEl.disabled = true;
    try {
      const result = await this.cloudSync.resolveConflict(choice);
      const st = this.cloudSync.getState();
      if (choice === 'local' && result) {
        this.save = result;
        this.engine.setActiveSave(this.save);
        this.showToast(this.tr('cloud.uploadedToast'));
      } else if (st.status === 'signed_out' && st.errorMessage) {
        this.showToast(this.tr('cloud.tokenExpiredToast'), 'warn');
      } else if (st.status === 'error' && st.errorMessage) {
        this.showToast(this.tr('cloud.syncErrorToast', { error: st.errorMessage }), 'warn');
      }
    } finally {
      this.conflictResolving = false;
      this.conflictUseLocalBtnEl.disabled = false;
      this.conflictUseCloudBtnEl.disabled = false;
    }
  }

  private openConflictModal(conflict: CloudConflictInfo): void {
    if (
      this.screen === 'playing' &&
      this.engine.isRunning &&
      !this.engine.isPaused &&
      !this.engine.isGameOver
    ) {
      this.pausedByConflict = true;
      this.engine.setPaused(true);
    }

    this.conflictSubtitleEl.textContent =
      conflict.reason === 'newer_has_less_progress'
        ? this.tr('cloud.conflictNewerLess')
        : this.tr('cloud.conflictSubtitle');

    const localScore = computeSaveProgressScore(conflict.local);
    const remoteScore = computeSaveProgressScore(conflict.remote);

    this.conflictGridEl.innerHTML = '';
    this.conflictGridEl.append(
      this.buildConflictCard(this.tr('cloud.localLabel'), conflict.local, 'local', localScore >= remoteScore),
      this.buildConflictCard(this.tr('cloud.cloudLabel'), conflict.remote, 'cloud', remoteScore > localScore),
    );

    this.conflictModalEl.classList.remove('hidden');
  }

  private closeConflictModal(): void {
    this.conflictModalEl.classList.add('hidden');
    if (this.pausedByConflict) {
      this.pausedByConflict = false;
      if (
        this.screen === 'playing' &&
        this.engine.isRunning &&
        !this.engine.isGameOver &&
        this.pauseModalEl.classList.contains('hidden') &&
        !this.engine.awaitingPerkChoice
      ) {
        this.engine.setPaused(false);
        this.lastFrameTime = performance.now();
      }
    }
  }

  private buildConflictCard(
    heading: string,
    data: SaveData,
    kind: 'local' | 'cloud',
    isHigher: boolean,
  ): HTMLDivElement {
    const card = el('div', `conflict-card is-${kind}${isHigher ? ' is-recommended' : ''}`);
    const head = el('div', 'conflict-card-title', heading);
    const formattedTime = formatTimestamp(data.updatedAt, this.lang) ?? this.tr('cloud.never');
    const timeEl = el('div', 'conflict-card-time', this.tr('cloud.updatedAt', { time: formattedTime }));

    const activeRunVal = data.activeRun
      ? this.tr('cloud.activeRunValue', {
          tier: data.activeRun.tier,
          wave: data.activeRun.wave,
        })
      : this.tr('cloud.activeRunNone');

    const stats = el('div', 'conflict-stats');
    stats.append(
      this.buildConflictStatRow(this.tr('cloud.coins'), `◈ ${formatNum(data.coins)}`, true),
      this.buildConflictStatRow(this.tr('cloud.tier'), `T${data.unlockedTier}`),
      this.buildConflictStatRow(this.tr('cloud.workshopLv'), String(sumWorkshopLevels(data))),
      this.buildConflictStatRow(this.tr('cloud.kills'), formatNum(data.totalKills)),
      this.buildConflictStatRow(this.tr('cloud.activeRunLabel'), activeRunVal, Boolean(data.activeRun)),
    );

    card.append(head, timeEl, stats);
    return card;
  }

  private buildConflictStatRow(label: string, value: string, highlight = false): HTMLDivElement {
    const row = el('div', highlight ? 'conflict-stat-row is-gold' : 'conflict-stat-row');
    row.append(el('span', 'conflict-stat-label', label), el('span', 'conflict-stat-val', value));
    return row;
  }

  private getCloudDotClass(status: CloudSyncStatus): string {
    switch (status) {
      case 'synced':
      case 'idle':
        return 'is-synced';
      case 'syncing':
        return 'is-syncing';
      case 'conflict':
        return 'is-conflict';
      case 'error':
        return 'is-error';
      default:
        return 'is-offline';
    }
  }

  private getCloudBadgeText(status: CloudSyncStatus): string {
    switch (status) {
      case 'synced':
      case 'idle':
        return this.tr('cloud.synced');
      case 'syncing':
        return this.tr('cloud.syncing');
      case 'conflict':
        return this.tr('cloud.conflictTitle');
      case 'error':
        return this.tr('cloud.error');
      case 'unconfigured':
        return this.tr('cloud.unconfigured');
      default:
        return this.tr('cloud.signedOut');
    }
  }

  private updateCloudUI(state: CloudSyncState): void {
    const dotClass = this.getCloudDotClass(state.status);
    const signedIn = this.cloudSync.isSignedIn();

    // Lobby Cloud Chip
    this.lobbyCloudDotEl.className = `cloud-dot ${dotClass}`;
    this.lobbyCloudChipEl.className = `lobby-cloud-chip ${dotClass}`;
    let chipLabel = this.tr('cloud.short');
    if (state.status === 'syncing') {
      chipLabel = this.tr('cloud.syncing');
    } else if (state.status === 'conflict') {
      chipLabel = this.tr('cloud.conflictTitle');
    } else if (state.status === 'error') {
      chipLabel = this.tr('cloud.error');
    } else if (state.status === 'synced' || state.status === 'idle') {
      chipLabel = state.account?.email ?? this.tr('cloud.synced');
    } else if (state.status === 'signed_out') {
      chipLabel = this.tr('cloud.signIn');
    }
    this.lobbyCloudLabelEl.textContent = chipLabel;

    // Settings Cloud Card: status badge
    this.cloudStatusBadgeEl.className = `cloud-status-badge ${dotClass}`;
    this.cloudStatusBadgeEl.textContent = this.getCloudBadgeText(state.status);

    // Account header
    if (state.account && (signedIn || state.status === 'conflict' || state.status === 'syncing')) {
      this.cloudAccountNameEl.textContent = state.account.name || state.account.email;
      this.cloudAccountEmailEl.textContent = state.account.email;
      this.cloudAccountEmailEl.classList.remove('hidden');
      this.cloudAvatarEl.innerHTML = '';
      if (state.account.picture) {
        const img = document.createElement('img');
        img.src = state.account.picture;
        img.alt = state.account.name;
        img.referrerPolicy = 'no-referrer';
        this.cloudAvatarEl.appendChild(img);
      } else {
        this.cloudAvatarEl.textContent = (state.account.name || state.account.email).slice(0, 1).toUpperCase();
      }
    } else {
      this.cloudAvatarEl.innerHTML = '';
      this.cloudAvatarEl.textContent = '☁';
      this.cloudAccountNameEl.textContent = this.tr('cloud.title');
      if (state.account?.email) {
        this.cloudAccountEmailEl.textContent = state.account.email;
        this.cloudAccountEmailEl.classList.remove('hidden');
      } else {
        this.cloudAccountEmailEl.textContent = '';
        this.cloudAccountEmailEl.classList.add('hidden');
      }
    }

    // Last synced time
    const syncedStr = formatTimestamp(state.lastSyncedAt, this.lang) ?? this.tr('cloud.never');
    this.cloudLastSyncedEl.textContent = this.tr('cloud.lastSynced', { time: syncedStr });

    // Unconfigured Client ID input box
    this.cloudSetupBoxEl.classList.toggle('hidden', state.status !== 'unconfigured');

    // Error message box
    const showError = state.status === 'error' && Boolean(state.errorMessage);
    this.cloudErrorBoxEl.classList.toggle('hidden', !showError);
    if (showError) {
      this.cloudErrorBoxEl.textContent = state.errorMessage ?? '';
    }

    // Inline conflict trigger row
    this.cloudConflictRowEl.classList.toggle('hidden', state.status !== 'conflict');

    // Action buttons visibility & disabled states
    const showSignedInActions =
      signedIn || state.status === 'syncing' || state.status === 'synced' || state.status === 'idle' || state.status === 'conflict';
    const showSignIn = state.status === 'signed_out' || (state.status === 'error' && !signedIn);
    this.cloudActionsRowEl.classList.toggle('hidden', state.status === 'unconfigured');
    this.cloudSignInBtnEl.classList.toggle('hidden', !showSignIn);
    this.cloudSyncNowBtnEl.classList.toggle('hidden', !showSignedInActions);
    this.cloudSignOutBtnEl.classList.toggle('hidden', !showSignedInActions || !signedIn);
    this.cloudSyncNowBtnEl.disabled = state.status === 'syncing';
    this.cloudSyncNowBtnEl.textContent =
      state.status === 'syncing' ? this.tr('cloud.syncing') : this.tr('cloud.syncNow');

    // Auto-open/close Conflict Resolution Modal
    if (state.status === 'conflict' && state.conflict) {
      this.openConflictModal(state.conflict);
      if (this.lastCloudStatus !== 'conflict') {
        this.showToast(this.tr('cloud.conflictToast'), 'gold');
      }
    } else if (state.status !== 'conflict') {
      this.closeConflictModal();
    }

    this.lastCloudStatus = state.status;
  }

  /* ------------------------------------------------------------------------ */
  /*                          Throttled Live UI Sync                          */
  /* ------------------------------------------------------------------------ */

  private syncUI(): void {
    this.syncTopHud();
    this.syncArenaOverlays();
    this.syncSkills();
    this.syncUpgradeCards();
    this.syncTurretSheetAffordability();
  }

  private syncTopHud(): void {
    this.cashValEl.textContent = formatNum(this.engine.cash);
    const coinsToShow =
      this.screen === 'playing' ? this.engine.coinsEarned : this.save.coins;
    this.coinsValEl.textContent = formatNum(coinsToShow);
    this.waveChipEl.textContent = `T${this.engine.tier} • W${this.engine.wave}`;

    const spd = this.engine.gameSpeed;
    this.speedBtnEl.textContent = this.tr('hud.speed', { speed: spd });
    this.speedBtnEl.classList.toggle('speed-2', spd === 2);
    this.speedBtnEl.classList.toggle('speed-3', spd === 3);
  }

  private syncArenaOverlays(): void {
    // Boss HP Bar
    const boss = this.engine.enemies.find((e) => e.type === 'boss' && e.hp > 0);
    if (boss && this.screen === 'playing') {
      this.bossBarEl.classList.remove('hidden');
      this.bossNameEl.textContent = loc(ENEMY_DEFS.boss.name, this.lang);
      this.bossHpTextEl.textContent = `${formatNum(boss.hp)} / ${formatNum(boss.maxHp)}`;
      const pct = Math.max(0, Math.min(100, (boss.hp / Math.max(1, boss.maxHp)) * 100));
      this.bossBarFillEl.style.width = `${pct}%`;
    } else {
      this.bossBarEl.classList.add('hidden');
    }

    // Wave / Boss Callout
    if (this.screen === 'playing' && this.engine.bossAlertTimer > 0) {
      this.waveCalloutEl.textContent = this.tr('hud.bossIncoming', { wave: this.engine.wave });
      this.waveCalloutEl.classList.add('is-visible', 'is-boss');
    } else if (this.screen === 'playing' && this.engine.waveBannerTimer > 0) {
      this.waveCalloutEl.textContent = this.tr('hud.waveBanner', { wave: this.engine.wave });
      this.waveCalloutEl.classList.add('is-visible');
      this.waveCalloutEl.classList.remove('is-boss');
    } else {
      this.waveCalloutEl.classList.remove('is-visible', 'is-boss');
    }

    // Focus chip
    if (this.screen === 'playing' && this.engine.focusEnemyId !== null) {
      this.focusChipEl.textContent = `◎ ${this.tr('hud.focused')}`;
      this.focusChipEl.classList.remove('hidden');
    } else {
      this.focusChipEl.classList.add('hidden');
    }

    // Fortress HP Bar
    const ratio = Math.max(0, Math.min(1, this.engine.hp / Math.max(1, this.engine.maxHp)));
    this.hpBarFillEl.style.width = `${ratio * 100}%`;
    this.hpBarFillEl.classList.toggle('hp-mid', ratio <= 0.55 && ratio > 0.25);
    this.hpBarFillEl.classList.toggle('hp-low', ratio <= 0.25);
    this.hpTextEl.textContent = `${formatNum(this.engine.hp)} / ${formatNum(this.engine.maxHp)}`;
    this.hpRegenEl.textContent = `+${formatNum(this.engine.fortressStats.regen)}/s`;

    // Next Perk wave countdown (inclusive of current wave)
    if (this.engine.hasAvailablePerks()) {
      const wavesToPerk = PERK_WAVE_INTERVAL - ((this.engine.wave - 1) % PERK_WAVE_INTERVAL);
      this.nextPerkChipEl.textContent = this.tr('hud.nextPerk', { n: wavesToPerk });
    } else {
      this.nextPerkChipEl.textContent = this.tr('hud.perksMaxed');
    }
  }

  private syncSkills(): void {
    for (const type of SKILL_ORDER) {
      const refs = this.skillRefs.get(type);
      if (!refs) continue;
      const rt = this.engine.skills[type];
      const isActive = rt.activeRemaining > 0;
      const isCooling = !isActive && rt.cooldownRemaining > 0;
      const isReady = !isActive && !isCooling;

      refs.btn.classList.toggle('is-ready', isReady);
      refs.btn.classList.toggle('is-active', isActive);
      refs.btn.classList.toggle('is-cooling', isCooling);
      refs.btn.disabled = !isReady || this.screen !== 'playing' || this.engine.isPaused || this.engine.awaitingPerkChoice;

      if (isActive) {
        const pct = Math.max(0, Math.min(100, (rt.activeRemaining / Math.max(0.1, rt.duration)) * 100));
        refs.btn.style.setProperty('--progress', `${pct}%`);
        refs.statusEl.textContent = `${rt.activeRemaining.toFixed(1)}s`;
      } else if (isCooling) {
        const pct = Math.max(0, Math.min(100, (1 - rt.cooldownRemaining / Math.max(0.1, rt.maxCooldown)) * 100));
        refs.btn.style.setProperty('--progress', `${pct}%`);
        refs.statusEl.textContent = this.tr('skill.cooldown', {
          sec: rt.cooldownRemaining.toFixed(1),
        });
      } else {
        refs.btn.style.setProperty('--progress', '100%');
        refs.statusEl.textContent = this.tr('skill.ready');
      }
    }
  }

  private syncUpgradeCards(): void {
    for (const [key, refs] of this.upgradeCardRefs.entries()) {
      const def = IN_RUN_UPGRADES.find((d) => d.key === key);
      if (!def) continue;

      const quote = this.engine.getUpgradeQuote(key, this.buyMult);
      refs.lvEl.textContent = this.tr('upgrade.lv', { lv: quote.level, max: quote.maxLevel });
      refs.curEl.textContent = `${formatNum(quote.currentVal)}${def.unit}`;
      refs.nextEl.textContent = quote.isMaxed
        ? this.tr('upgrade.maxed')
        : `${formatNum(quote.nextVal)}${def.unit}`;

      refs.card.classList.toggle('is-affordable', quote.canAfford && !quote.isMaxed);
      refs.card.classList.toggle('is-maxed', quote.isMaxed);

      refs.buyBtn.classList.toggle('is-affordable', quote.canAfford && !quote.isMaxed);
      refs.buyBtn.classList.toggle('is-maxed', quote.isMaxed);
      refs.buyBtn.disabled =
        quote.isMaxed || !quote.canAfford || this.screen !== 'playing' || !this.engine.isRunning;

      if (quote.isMaxed) {
        refs.costEl.textContent = this.tr('upgrade.maxed');
        refs.countEl.textContent = '';
      } else {
        refs.costEl.textContent = `$${formatNum(quote.cost)}`;
        refs.countEl.textContent = quote.count > 1 ? `+${quote.count}` : '';
      }
    }
  }

  /* ------------------------------------------------------------------------ */
  /*                               Main Loop                                  */
  /* ------------------------------------------------------------------------ */

  private startLoop(): void {
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastFrameTime) / 1000;
      this.lastFrameTime = now;
      const dt = Math.min(0.05, Math.max(0, rawDt));

      if (this.screen === 'playing' && this.engine.isRunning) {
        this.engine.update(dt);
      } else {
        // Gentle idle fortress rotation behind the lobby screen
        this.engine.fortressRotation += dt * 0.45;
      }

      this.renderer.render(this.engine, now / 1000);

      if (this.screen === 'playing' && now - this.lastUiSyncTime >= UI_SYNC_INTERVAL_MS) {
        this.lastUiSyncTime = now;
        this.syncUI();
      }

      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  public destroy(): void {
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    if (this.resetArmTimer !== null) window.clearTimeout(this.resetArmTimer);
    if (this.unsubscribeCloud) {
      this.unsubscribeCloud();
      this.unsubscribeCloud = null;
    }
    this.cloudSync.cancelAutoSync();
    window.removeEventListener('resize', this.handleWindowResize);
    window.removeEventListener('orientationchange', this.handleWindowResize);
    window.removeEventListener('pagehide', this.handlePageHide);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }
}
