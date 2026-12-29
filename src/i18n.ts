import type { Language, LocalizedText } from './types';

const DICT: Record<Language, Record<string, string>> = {
  vi: {
    'app.title': 'NEON BASTION',
    'app.subtitle': 'Phòng Thủ Pháo Đài 360°',

    // Lobby & Navigation
    'lobby.tier': 'Cấp độ',
    'lobby.tierNum': 'Cấp {n}',
    'lobby.tierLocked': 'Cần đạt Wave {wave} ở Cấp {prev}',
    'lobby.tierUnlocked': 'Đã mở khóa',
    'lobby.bestWave': 'Kỷ lục: W{wave}',
    'lobby.noBest': 'Chưa có kỷ lục',
    'lobby.start': 'BẮT ĐẦU CHIẾN ĐẤU',
    'lobby.workshop': 'XƯỞNG NÂNG CẤP',
    'lobby.settings': 'CÀI ĐẶT',
    'lobby.totalKills': 'Tổng diệt',
    'lobby.totalRuns': 'Trận',
    'lobby.coinMult': 'Xu x{mult}',
    'lobby.hpMult': 'Máu x{mult}',
    'lobby.dmgMult': 'Sát thương x{mult}',

    // Common Actions
    'common.close': 'Đóng',
    'common.cancel': 'Hủy',
    'common.confirm': 'Xác nhận',
    'common.back': 'Quay lại',
    'common.on': 'BẬT',
    'common.off': 'TẮT',
    'common.yes': 'Có',
    'common.no': 'Không',

    // HUD & Status
    'hud.wave': 'WAVE {wave}',
    'hud.waveShort': 'W{wave}',
    'hud.cash': 'Tiền',
    'hud.coins': 'Xu',
    'hud.kills': 'Diệt',
    'hud.hp': 'Máu',
    'hud.speed': '{speed}x',
    'hud.pause': 'Tạm dừng',
    'hud.resume': 'Tiếp tục',
    'hud.focusHint': 'Chạm kẻ địch để ưu tiên khóa mục tiêu',
    'hud.focused': 'Đang khóa mục tiêu',
    'hud.bossIncoming': 'CẢNH BÁO BOSS — WAVE {wave}!',
    'hud.waveBanner': 'WAVE {wave}',
    'hud.waveClear': 'Hoàn thành Wave {wave}',
    'hud.nextPerk': 'Perk sau {n}W',
    'hud.perksMaxed': 'Perk TỐI ĐA',

    // Pause / End Run / Game Over
    'pause.title': 'TẠM DỪNG',
    'pause.subtitle': 'Cấp {tier} · Wave {wave}',
    'pause.activePerks': 'Nâng cấp đã chọn',
    'pause.resume': 'TIẾP TỤC',
    'pause.restart': 'CHƠI LẠI',
    'pause.endRun': 'KẾT THÚC TRẬN',
    'pause.saveAndLobby': 'Lưu & Về sảnh',
    'pause.lobby': 'VỀ SẢNH',

    // Mid-Run Resume
    'resume.title': 'TIẾP TỤC TRẬN',
    'resume.subtitle': 'T{tier} • Wave {wave} • +{coins} ◈',
    'resume.savedAt': 'Đã lưu: {time}',
    'resume.button': 'TIẾP TỤC',
    'resume.newRun': 'Trận mới',
    'resume.perkPending': 'Đang chờ chọn Thẻ đột biến!',
    'resume.confirmTitle': 'BẮT ĐẦU TRẬN MỚI?',
    'resume.confirmDesc': 'Trận T{tier} • Wave {wave} đang lưu dở sẽ được chốt điểm và cộng +{coins} ◈ Coins trước khi bắt đầu trận mới.',
    'resume.confirmOk': 'Chốt điểm & Chơi mới',
    'resume.confirmCancel': 'Quay lại',
    'resume.settledToast': 'Đã chốt trận dở: +{coins} ◈ Coins',
    'resume.resumedToast': 'Đã khôi phục T{tier} • Wave {wave}',
    'resume.savedToast': 'Đã lưu trận tại đầu Wave {wave}',

    'gameover.title': 'PHÁO ĐÀI THẤT THỦ',
    'gameover.victoryTitle': 'MỞ KHÓA CẤP MỚI!',
    'gameover.newBest': 'KỶ LỤC MỚI!',
    'gameover.tierUnlocked': 'Đã mở khóa Cấp {tier}!',
    'gameover.waveReached': 'Wave đạt được',
    'gameover.kills': 'Kẻ địch đã diệt',
    'gameover.bossKills': 'Boss đã diệt',
    'gameover.cashEarned': 'Tiền kiếm được',
    'gameover.coinsEarned': 'Xu nhận được',
    'gameover.time': 'Thời gian',
    'gameover.retry': 'CHƠI LẠI',
    'gameover.lobby': 'VỀ SẢNH',

    // Upgrade Tabs & Multipliers
    'tab.attack': 'TẤN CÔNG',
    'tab.defense': 'PHÒNG THỦ',
    'tab.economy': 'KINH TẾ',
    'mult.x1': 'x1',
    'mult.x5': 'x5',
    'mult.max': 'MAX',
    'upgrade.lv': 'Cấp {lv}/{max}',
    'upgrade.maxed': 'TỐI ĐA',
    'upgrade.buy': 'Nâng cấp',

    // Turrets
    'turret.title': 'Ụ SÚNG #{n}',
    'turret.empty': 'Ô trống',
    'turret.build': 'XÂY DỰNG',
    'turret.selectPrompt': 'Chọn loại ụ súng để lắp đặt',
    'turret.upgrade': 'NÂNG CẤP',
    'turret.sell': 'BÁN (+{value})',
    'turret.level': 'Cấp {lv}/5',
    'turret.maxed': 'ĐÃ TỐI ĐA',
    'turret.dmg': 'ST',
    'turret.spd': 'Tốc',
    'turret.rng': 'Tầm',
    'turret.refund': 'Hoàn 70%',

    // Perk Draft
    'perk.title': 'CHỌN NÂNG CẤP ROGUELITE',
    'perk.subtitle': 'Wave {wave} — Chọn 1 thẻ sức mạnh',
    'perk.pick': 'CHỌN',
    'perk.rarity.common': 'THƯỜNG',
    'perk.rarity.rare': 'HIẾM',
    'perk.rarity.epic': 'SỬ THI',
    'perk.stack': 'Cộng dồn {n}/{max}',

    // Skills
    'skill.emp': 'EMP',
    'skill.beam': 'Tia Quét',
    'skill.overdrive': 'Quá Tải',
    'skill.ready': 'SẴN SÀNG',
    'skill.active': 'ĐANG BẬT',
    'skill.cooldown': '{sec}s',

    // Workshop
    'workshop.title': 'XƯỞNG NÂNG CẤP',
    'workshop.subtitle': 'Nâng cấp vĩnh viễn bằng Xu',
    'workshop.coins': 'Xu hiện có',
    'workshop.permanent': 'Vĩnh viễn',
    'workshop.maxed': 'TỐI ĐA',
    'workshop.upgrade': 'NÂNG',

    // Settings
    'settings.title': 'CÀI ĐẶT',
    'settings.language': 'Ngôn ngữ',
    'settings.langVi': 'Tiếng Việt',
    'settings.langEn': 'English',
    'settings.sound': 'Âm thanh (SFX)',
    'settings.haptics': 'Rung phản hồi',
    'settings.saveManagement': 'Quản lý dữ liệu lưu',
    'settings.exportSave': 'Xuất mã lưu',
    'settings.importSave': 'Nhập mã lưu',
    'settings.importPlaceholder': 'Dán mã NB1:... vào đây',
    'settings.importApply': 'ÁP DỤNG',
    'settings.copyCode': 'SAO CHÉP',
    'settings.resetSave': 'Xóa toàn bộ dữ liệu',
    'settings.resetConfirm': 'Bạn chắc chắn muốn xóa toàn bộ Xu, kỷ lục và nâng cấp Xưởng?',
    'settings.dangerZone': 'Vùng nguy hiểm',

    // Notifications
    'notify.copied': 'Đã sao chép mã lưu!',
    'notify.copyFailed': 'Không thể sao chép tự động, hãy chọn thủ công.',
    'notify.imported': 'Đã nhập dữ liệu lưu thành công!',
    'notify.importInvalid': 'Mã lưu không hợp lệ hoặc bị hỏng.',
    'notify.resetDone': 'Đã đặt lại toàn bộ dữ liệu.',
    'notify.tierUnlocked': 'MỞ KHÓA CẤP {tier}!',
    'notify.notEnoughCash': 'Không đủ Tiền!',
    'notify.notEnoughCoins': 'Không đủ Xu!',
    'notify.turretBuilt': 'Đã xây {name}',
    'notify.turretUpgraded': 'Đã nâng cấp {name} lên Cấp {lv}',
    'notify.turretSold': 'Đã bán ụ súng (+{value})',
    'notify.bossAlert': 'Boss xuất hiện ở Wave {wave}!',
    'notify.saved': 'Đã lưu',

    // Cloud Sync (Google Drive)
    'cloud.title': 'Đồng bộ Google Drive',
    'cloud.short': 'Cloud',
    'cloud.signIn': 'Đăng nhập Google',
    'cloud.signOut': 'Đăng xuất',
    'cloud.syncNow': 'Đồng bộ ngay',
    'cloud.syncing': 'Đang đồng bộ...',
    'cloud.synced': 'Đã đồng bộ',
    'cloud.signedOut': 'Chưa đăng nhập',
    'cloud.unconfigured': 'Chưa cấu hình Client ID',
    'cloud.error': 'Lỗi đồng bộ',
    'cloud.conflictTitle': 'Xung đột dữ liệu lưu',
    'cloud.conflictSubtitle': 'Cả máy này và Google Drive đều có tiến trình khác nhau. Hãy chọn bản muốn giữ lại:',
    'cloud.conflictNewerLess': 'Bản mới hơn lại có ít tiến trình hơn bản cũ. Vui lòng kiểm tra trước khi ghi đè.',
    'cloud.useLocal': 'Giữ bản trên máy',
    'cloud.useCloud': 'Dùng bản Cloud',
    'cloud.localLabel': 'Trên máy',
    'cloud.cloudLabel': 'Google Drive',
    'cloud.updatedAt': 'Cập nhật: {time}',
    'cloud.never': 'Chưa từng',
    'cloud.coins': 'Xu',
    'cloud.tier': 'Cấp',
    'cloud.workshopLv': 'Cấp Xưởng',
    'cloud.kills': 'Diệt',
    'cloud.setupHint': 'Nhập Google OAuth Client ID (Web App) để bật đồng bộ trực tiếp lên Drive của bạn.',
    'cloud.clientIdLabel': 'Google OAuth Client ID',
    'cloud.clientIdPlaceholder': 'xxxxx.apps.googleusercontent.com',
    'cloud.saveClientId': 'LƯU ID',
    'cloud.clientIdSaved': 'Đã lưu Google Client ID!',
    'cloud.autoSyncNote': 'Tự động đồng bộ ẩn sau mỗi trận và khi mua nâng cấp Xưởng.',
    'cloud.lastSynced': 'Lần đồng bộ cuối: {time}',
    'cloud.downloadedToast': 'Đã tải bản lưu mới nhất từ Google Drive!',
    'cloud.uploadedToast': 'Đã sao lưu tiến trình lên Google Drive!',
    'cloud.upToDateToast': 'Dữ liệu đã đồng bộ mới nhất.',
    'cloud.syncErrorToast': 'Đồng bộ thất bại: {error}',
    'cloud.tokenExpiredToast': 'Phiên đăng nhập Google đã hết hạn, vui lòng đăng nhập lại.',
    'cloud.signedInToast': 'Đã kết nối Google Drive ({email})',
    'cloud.signedOutToast': 'Đã đăng xuất khỏi Google Drive.',
    'cloud.conflictToast': 'Phát hiện xung đột bản lưu — vui lòng chọn bản muốn giữ.',
    'cloud.gisLoadError': 'Không thể tải Google Identity Services. Kiểm tra kết nối mạng.',
    'cloud.activeRunLabel': 'Trận dở',
    'cloud.activeRunNone': 'Không có',
    'cloud.activeRunValue': 'T{tier} • W{wave}',
  },
  en: {
    'app.title': 'NEON BASTION',
    'app.subtitle': '360° Fortress Defense',

    // Lobby & Navigation
    'lobby.tier': 'Tier',
    'lobby.tierNum': 'Tier {n}',
    'lobby.tierLocked': 'Reach Wave {wave} on Tier {prev}',
    'lobby.tierUnlocked': 'Unlocked',
    'lobby.bestWave': 'Best: W{wave}',
    'lobby.noBest': 'No record yet',
    'lobby.start': 'START BATTLE',
    'lobby.workshop': 'WORKSHOP',
    'lobby.settings': 'SETTINGS',
    'lobby.totalKills': 'Total Kills',
    'lobby.totalRuns': 'Runs',
    'lobby.coinMult': 'Coins x{mult}',
    'lobby.hpMult': 'HP x{mult}',
    'lobby.dmgMult': 'DMG x{mult}',

    // Common Actions
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'common.back': 'Back',
    'common.on': 'ON',
    'common.off': 'OFF',
    'common.yes': 'Yes',
    'common.no': 'No',

    // HUD & Status
    'hud.wave': 'WAVE {wave}',
    'hud.waveShort': 'W{wave}',
    'hud.cash': 'Cash',
    'hud.coins': 'Coins',
    'hud.kills': 'Kills',
    'hud.hp': 'HP',
    'hud.speed': '{speed}x',
    'hud.pause': 'Pause',
    'hud.resume': 'Resume',
    'hud.focusHint': 'Tap an enemy to lock focus target',
    'hud.focused': 'Target locked',
    'hud.bossIncoming': 'BOSS ALERT — WAVE {wave}!',
    'hud.waveBanner': 'WAVE {wave}',
    'hud.waveClear': 'Wave {wave} Cleared',
    'hud.nextPerk': 'Perk in {n}W',
    'hud.perksMaxed': 'Perks MAX',

    // Pause / End Run / Game Over
    'pause.title': 'PAUSED',
    'pause.subtitle': 'Tier {tier} · Wave {wave}',
    'pause.activePerks': 'Active Perks',
    'pause.resume': 'RESUME',
    'pause.restart': 'RESTART',
    'pause.endRun': 'END RUN',
    'pause.saveAndLobby': 'Save & Return to Lobby',
    'pause.lobby': 'LOBBY',

    // Mid-Run Resume
    'resume.title': 'RESUME RUN',
    'resume.subtitle': 'T{tier} • Wave {wave} • +{coins} ◈',
    'resume.savedAt': 'Saved: {time}',
    'resume.button': 'RESUME',
    'resume.newRun': 'New Run',
    'resume.perkPending': 'Perk Draft waiting!',
    'resume.confirmTitle': 'START NEW RUN?',
    'resume.confirmDesc': 'Your saved T{tier} • Wave {wave} run will be settled and award +{coins} ◈ Coins before starting a new run.',
    'resume.confirmOk': 'Settle & Start New',
    'resume.confirmCancel': 'Cancel',
    'resume.settledToast': 'Saved run settled: +{coins} ◈ Coins',
    'resume.resumedToast': 'Resumed T{tier} • Wave {wave}',
    'resume.savedToast': 'Saved run at Wave {wave} start',

    'gameover.title': 'FORTRESS BREACHED',
    'gameover.victoryTitle': 'NEW TIER UNLOCKED!',
    'gameover.newBest': 'NEW BEST!',
    'gameover.tierUnlocked': 'Tier {tier} Unlocked!',
    'gameover.waveReached': 'Wave Reached',
    'gameover.kills': 'Enemies Defeated',
    'gameover.bossKills': 'Bosses Defeated',
    'gameover.cashEarned': 'Cash Earned',
    'gameover.coinsEarned': 'Coins Earned',
    'gameover.time': 'Time Survived',
    'gameover.retry': 'PLAY AGAIN',
    'gameover.lobby': 'BACK TO LOBBY',

    // Upgrade Tabs & Multipliers
    'tab.attack': 'ATTACK',
    'tab.defense': 'DEFENSE',
    'tab.economy': 'ECONOMY',
    'mult.x1': 'x1',
    'mult.x5': 'x5',
    'mult.max': 'MAX',
    'upgrade.lv': 'Lv {lv}/{max}',
    'upgrade.maxed': 'MAXED',
    'upgrade.buy': 'Upgrade',

    // Turrets
    'turret.title': 'TURRET PAD #{n}',
    'turret.empty': 'Empty Pad',
    'turret.build': 'BUILD',
    'turret.selectPrompt': 'Choose a turret module to install',
    'turret.upgrade': 'UPGRADE',
    'turret.sell': 'SELL (+{value})',
    'turret.level': 'Lv {lv}/5',
    'turret.maxed': 'MAXED',
    'turret.dmg': 'DMG',
    'turret.spd': 'SPD',
    'turret.rng': 'RNG',
    'turret.refund': '70% refund',

    // Perk Draft
    'perk.title': 'ROGUELITE PERK DRAFT',
    'perk.subtitle': 'Wave {wave} — Pick 1 power module',
    'perk.pick': 'SELECT',
    'perk.rarity.common': 'COMMON',
    'perk.rarity.rare': 'RARE',
    'perk.rarity.epic': 'EPIC',
    'perk.stack': 'Stack {n}/{max}',

    // Skills
    'skill.emp': 'EMP',
    'skill.beam': 'Orbital Beam',
    'skill.overdrive': 'Overdrive',
    'skill.ready': 'READY',
    'skill.active': 'ACTIVE',
    'skill.cooldown': '{sec}s',

    // Workshop
    'workshop.title': 'WORKSHOP',
    'workshop.subtitle': 'Permanent upgrades with Coins',
    'workshop.coins': 'Available Coins',
    'workshop.permanent': 'Permanent',
    'workshop.maxed': 'MAXED',
    'workshop.upgrade': 'BUY',

    // Settings
    'settings.title': 'SETTINGS',
    'settings.language': 'Language',
    'settings.langVi': 'Tiếng Việt',
    'settings.langEn': 'English',
    'settings.sound': 'Sound Effects',
    'settings.haptics': 'Haptic Feedback',
    'settings.saveManagement': 'Save Management',
    'settings.exportSave': 'Export Save',
    'settings.importSave': 'Import Save',
    'settings.importPlaceholder': 'Paste NB1:... save code here',
    'settings.importApply': 'APPLY',
    'settings.copyCode': 'COPY',
    'settings.resetSave': 'Reset All Data',
    'settings.resetConfirm': 'Erase all Coins, records, and Workshop upgrades?',
    'settings.dangerZone': 'Danger Zone',

    // Notifications
    'notify.copied': 'Save code copied!',
    'notify.copyFailed': 'Copy failed — please copy manually.',
    'notify.imported': 'Save imported successfully!',
    'notify.importInvalid': 'Invalid or corrupted save code.',
    'notify.resetDone': 'All progress has been reset.',
    'notify.tierUnlocked': 'TIER {tier} UNLOCKED!',
    'notify.notEnoughCash': 'Not enough Cash!',
    'notify.notEnoughCoins': 'Not enough Coins!',
    'notify.turretBuilt': 'Built {name}',
    'notify.turretUpgraded': 'Upgraded {name} to Lv {lv}',
    'notify.turretSold': 'Sold turret (+{value})',
    'notify.bossAlert': 'Boss approaching on Wave {wave}!',
    'notify.saved': 'Saved',

    // Cloud Sync (Google Drive)
    'cloud.title': 'Google Drive Sync',
    'cloud.short': 'Cloud',
    'cloud.signIn': 'Sign in with Google',
    'cloud.signOut': 'Sign out',
    'cloud.syncNow': 'Sync now',
    'cloud.syncing': 'Syncing...',
    'cloud.synced': 'Synced',
    'cloud.signedOut': 'Signed out',
    'cloud.unconfigured': 'Client ID not configured',
    'cloud.error': 'Sync error',
    'cloud.conflictTitle': 'Save Data Conflict',
    'cloud.conflictSubtitle': 'Both this device and Google Drive have different progress. Choose which save to keep:',
    'cloud.conflictNewerLess': 'The newer save has meaningfully less progress than the older save. Review carefully before overwriting.',
    'cloud.useLocal': 'Keep Local',
    'cloud.useCloud': 'Use Cloud',
    'cloud.localLabel': 'Local Device',
    'cloud.cloudLabel': 'Google Drive',
    'cloud.updatedAt': 'Updated: {time}',
    'cloud.never': 'Never',
    'cloud.coins': 'Coins',
    'cloud.tier': 'Tier',
    'cloud.workshopLv': 'Workshop Lv',
    'cloud.kills': 'Kills',
    'cloud.setupHint': 'Enter your Google OAuth Client ID (Web App) to enable private Google Drive syncing.',
    'cloud.clientIdLabel': 'Google OAuth Client ID',
    'cloud.clientIdPlaceholder': 'xxxxx.apps.googleusercontent.com',
    'cloud.saveClientId': 'SAVE ID',
    'cloud.clientIdSaved': 'Google Client ID saved!',
    'cloud.autoSyncNote': 'Auto-syncs silently after runs and Workshop upgrades.',
    'cloud.lastSynced': 'Last synced: {time}',
    'cloud.downloadedToast': 'Downloaded latest save from Google Drive!',
    'cloud.uploadedToast': 'Backed up progress to Google Drive!',
    'cloud.upToDateToast': 'Save data is already up to date.',
    'cloud.syncErrorToast': 'Sync failed: {error}',
    'cloud.tokenExpiredToast': 'Google session expired. Please sign in again.',
    'cloud.signedInToast': 'Connected Google Drive ({email})',
    'cloud.signedOutToast': 'Signed out of Google Drive.',
    'cloud.conflictToast': 'Save conflict detected — please choose which version to keep.',
    'cloud.gisLoadError': 'Could not load Google Identity Services. Check your connection.',
    'cloud.activeRunLabel': 'Saved Run',
    'cloud.activeRunNone': 'None',
    'cloud.activeRunValue': 'T{tier} • W{wave}',
  },
};

export function getTranslationKeys(lang: Language): string[] {
  return Object.keys(DICT[lang]).sort();
}

export function t(
  lang: Language,
  key: string,
  params?: Record<string, string | number>,
): string {
  let template = DICT[lang]?.[key] ?? DICT.en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export function loc(text: LocalizedText, lang: Language): string {
  return text[lang] ?? text.en;
}

export function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);

  const trim = (val: number, decimals: number): string => {
    return val.toFixed(decimals).replace(/\.?0+$/, '');
  };

  if (abs >= 1_000_000_000) {
    const val = abs / 1_000_000_000;
    return `${sign}${trim(val, val >= 100 ? 0 : val >= 10 ? 1 : 2)}B`;
  }
  if (abs >= 1_000_000) {
    const val = abs / 1_000_000;
    return `${sign}${trim(val, val >= 100 ? 0 : val >= 10 ? 1 : 2)}M`;
  }
  if (abs >= 10_000) {
    const val = abs / 1_000;
    return `${sign}${trim(val, val >= 100 ? 0 : 1)}K`;
  }
  if (Math.abs(abs - Math.round(abs)) < 0.05) {
    return `${sign}${Math.round(abs).toLocaleString('en-US')}`;
  }
  return `${sign}${trim(abs, 1)}`;
}
