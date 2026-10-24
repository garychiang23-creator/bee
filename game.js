'use strict';
// 小蜜蜂 —— 遊戲本體（桌機 index.html 與手機 mobile.html 共用）
//
// ===== 平台契約 =====
// 兩個 HTML 都是 <script src="game.js?v=N"></script> 之後接一段自己的 inline script，
// 必須提供下列 hook（smoke_test 的平台契約閘門會擋：缺一個不行、
// 定義了與本檔同名的函式也不行 —— 後載入的 script 會靜默蓋掉本檔的版本）：
//   movePlayer(step)   輸入層：把鍵盤/滑鼠/觸控轉成 player.x 的變化
//   layoutCanvas()     決定 canvas 的 CSS 尺寸（桌機固定 480×640、手機填滿 #game-area）
//   afterFrame()       每幀畫完之後（手機用來更新 CHARGE 鈕的 DOM）
//   drawTitle()        標題畫面
//   drawGameOver()     結束畫面
//   PAUSE_HINT         暫停畫面的提示字串（const）

// ===== 常數 =====
const W = 480, H = 640;
const PLAYER_Y = H - 60;
const PLAYER_SPEED = 4;
const BULLET_SPEED = 9;
const FORMATION_TOP = 70;
const FORMATION_LEFT = 56;
const CELL_W = 46, CELL_H = 36;
const FORMATION_COLS = 8;
const COMBO_MAX = 8;
const COMBO_DECAY = 3.0;  // 秒，沒打到敵人就重置
const CHARGE_FULL_TIME = 0.8;   // 秒，蓄力滿
const CHARGE_MIN_TIME = 0.3;    // 秒，最低能放的蓄力
const FIRE_COOLDOWN_NORMAL = 0.14;
const FIRE_COOLDOWN_SPREAD = 0.20;
const FIRE_COOLDOWN_RAPID = 0.06;

const ENEMY_TYPES = {
  boss:    { color: '#ff3060', accent: '#ffaa44', scoreFormation: 150, scoreDive: 400,  hp: 2 },
  flagger: { color: '#ff85b2', accent: '#ffd0e0', scoreFormation: 80,  scoreDive: 160,  hp: 1 },
  bee:     { color: '#ffe23a', accent: '#ffffff', scoreFormation: 50,  scoreDive: 100,  hp: 1 },
};

// 難度設定（標題 / Game Over 畫面 ←→ 切換）
const DIFFICULTIES = {
  easy:   { label: 'EASY',   zh: '簡單', color: '#66ff99', bulletSpeed: 3.6, fireMult: 1.5,  attackMult: 1.4, startLives: 4, scoreMult: 1.0, desc: '敵彈較慢．初始 4 命' },
  normal: { label: 'NORMAL', zh: '普通', color: '#88ddff', bulletSpeed: 4.5, fireMult: 1.0,  attackMult: 1.0, startLives: 3, scoreMult: 1.0, desc: '經典體驗' },
  hard:   { label: 'HARD',   zh: '困難', color: '#ff8855', bulletSpeed: 5.5, fireMult: 0.65, attackMult: 0.7, startLives: 3, scoreMult: 1.5, desc: '敵人兇猛．分數 ×1.5' },
};
const DIFF_KEYS = ['easy', 'normal', 'hard'];
const EXTRA_LIFE_EVERY = 30000;   // 每 3 萬分送 1UP

// ===== 章節 =====
// 每 5 關一章：slot 1,2 一般關｜3 加分關｜4 殲滅戰（第 2 章起）｜5 Boss
// 章節決定：配色、編隊形狀、排數、可用俯衝路徑、解鎖的敵人變體
const CHAPTER_LEN = 5;
// 編隊形狀用 ASCII 畫，x = 有敵人（8 欄對齊 FORMATION_COLS）
const FORMATIONS = {
  classic: ['..xxxx..', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
  wedge:   ['..xxxx..', '.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
  wall:    ['.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
  arrow:   ['...xx...', '..xxxx..', '.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
  twin:    ['.xx..xx.', 'xxx..xxx', 'xxx..xxx', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
  omega:   ['xx.xx.xx', 'xxxxxxxx', '.xxxxxx.', 'xxxxxxxx', 'xxxxxxxx', 'xxxxxxxx'],
};
const CHAPTERS = [
  { name: 'HIVE', zh: '蜂巢', star: '#8899aa', ui: '#ffe23a', form: 'classic', rows: 3,
    pal: { boss: ['#ff3060', '#ffaa44'], flagger: ['#ff85b2', '#ffd0e0'], bee: ['#ffe23a', '#ffffff'] },
    dives: ['swoop'], variants: [] },
  { name: 'SWARM', zh: '蜂群', star: '#88aa88', ui: '#9dff6a', form: 'wedge', rows: 4,
    pal: { boss: ['#ff6b2b', '#ffd08a'], flagger: ['#ffc247', '#fff0c0'], bee: ['#b6ff5c', '#ffffff'] },
    dives: ['swoop', 'zigzag'], variants: ['split'] },
  { name: 'IRONGUARD', zh: '鐵衛', star: '#8899cc', ui: '#9fd8ff', form: 'wall', rows: 4,
    pal: { boss: ['#5b6bff', '#c8d0ff'], flagger: ['#3fd0b8', '#c8fff0'], bee: ['#6fd8ff', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop'], variants: ['split', 'shield'] },
  { name: 'HORNET', zh: '黃蜂', star: '#bb9977', ui: '#ff8a3d', form: 'arrow', rows: 5,
    pal: { boss: ['#ff2f6d', '#ffb0c8'], flagger: ['#ff8a3d', '#ffd8b0'], bee: ['#ffe066', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase'], variants: ['split', 'shield', 'kami'] },
  { name: 'QUEENSGATE', zh: '蜂后禁區', star: '#cc88aa', ui: '#ff6fae', form: 'twin', rows: 5,
    pal: { boss: ['#c44bff', '#e8c0ff'], flagger: ['#ff6fae', '#ffd0e4'], bee: ['#66e0d0', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase', 'flank'], variants: ['split', 'shield', 'kami', 'sniper'] },
  { name: 'OMEGA', zh: '終焉', star: '#cc7788', ui: '#ff4444', form: 'omega', rows: 5,
    pal: { boss: ['#ff2020', '#ffcc66'], flagger: ['#ff7a00', '#ffd28a'], bee: ['#ffee55', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase', 'flank'], variants: ['split', 'shield', 'kami', 'sniper'] },
];
const STATS_KEY = 'bee_stats';
const APP_VERSION = 'v7';   // 與 sw.js 的 CACHE 版本同步；標題畫面會顯示，
                             // 「玩家說還是舊版」才有辦法判斷是哪一層卡住

const POWERUP_TYPES = {
  spread: { color: '#ff66aa', label: 'P', desc: 'SPREAD',  duration: 12 },
  shield: { color: '#66ddff', label: 'S', desc: 'SHIELD',  duration: 0 },
  slow:   { color: '#ffff44', label: 'T', desc: 'SLOW-MO', duration: 6 },
  rapid:  { color: '#66ff66', label: 'R', desc: 'RAPID',   duration: 8 },
  bomb:   { color: '#ff8c1a', label: 'B', desc: 'BOMB!',   duration: 0 },
  life:   { color: '#ff6688', label: '♥', desc: '1UP',     duration: 0 },
};

const CHALLENGE_PATTERNS = [
  (i, t) => ({ x: -40 + (W + 80) * t, y: 120 + i * 20 - Math.sin(t * Math.PI) * 30 }),
  (i, t) => {
    const side = i < 4 ? -1 : 1; const k = i < 4 ? i : 7 - i;
    return { x: W / 2 + side * (40 + k * 30), y: -30 + t * (H + 60) + Math.sin(t * Math.PI * 2) * 20 };
  },
  (i, t) => {
    const a = t * Math.PI * 2 + i * 0.4;
    const cx = -40 + (W + 80) * t;
    return { x: cx + Math.cos(a) * 60, y: 200 + Math.sin(a) * 60 + i * 8 };
  },
  (i, t) => ({ x: W * (i % 2 === 0 ? t : 1 - t), y: 100 + i * 25 + Math.sin(t * Math.PI * 4) * 30 }),
  (i, t) => {
    const r = 100 - t * 80; const a = t * Math.PI * 6 + i * 0.8;
    return { x: W / 2 + Math.cos(a) * r, y: -30 + t * (H + 60) };
  },
];

// ===== 全域狀態 =====
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');

// ===== 畫布解析度 =====
// 繪圖座標固定 W×H（480×640），但 canvas 背後的像素數要跟「顯示尺寸 × devicePixelRatio」對齊，
// 否則 iPhone（DPR 3）看到的是 480px 放大三倍的糊字。平台先用 layoutCanvas() 決定 CSS 尺寸，
// 這裡再讀 clientWidth/Height（內容框，不含 border）配像素。改 cv.width 會重置 ctx 狀態，所以 transform 之後才設。
let needFit = true;
window.addEventListener('resize', () => { needFit = true; });
function fitCanvas() {
  layoutCanvas();
  const cssW = cv.clientWidth || W, cssH = cv.clientHeight || H;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const pw = Math.max(1, Math.round(cssW * dpr)), ph = Math.max(1, Math.round(cssH * dpr));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  ctx.setTransform(pw / W, 0, 0, ph / H, 0, 0);
  ctx.imageSmoothingEnabled = false;
}

let state = 'start';
let stage = 1;
let score = 0;
let hiScore = 0;   // 依難度載入，見 loadHi()／setDifficulty()
let lives = 3;
let lastTime = 0;
let stateTimer = 0;

const keys = { left: false, right: false, fire: false };
let fireCooldown = 0;
let respawnInvuln = 0;

const player = { x: W / 2, y: PLAYER_Y, w: 28, h: 22, alive: true, dual: false };
let bullets = [];
let enemyBullets = [];
let enemies = [];
let particles = [];
let stars = [];
let powerups = [];                        // 掉落道具
let attackTimer = 0;

// Combo
let combo = 0;
let comboTimer = 0;
let comboPopups = [];                     // 飛字 "+N CombO"

// Active power-ups
let powerupTimers = { spread: 0, slow: 0, rapid: 0 };
let hasShield = false;

// 蓄力射擊
let chargeKey = false;
let chargeHoldTime = 0;

// 合體 / 牽引
let tractorBeam = null;
let capturedShip = null;
let rescueAnim = null;

// 挑戰關
let challengeWave = 0;
let challengeHits = 0;
let challengeTotal = 0;

// Boss 關
let boss = null;
let bossBullets = [];

// 暫停 / 難度 / 結算 / 特效
let paused = false;
let difficulty = localStorage.getItem('bee_diff') || 'normal';
if (!DIFFICULTIES[difficulty]) difficulty = 'normal';
migrateHi();
hiScore = loadHi();
let killCount = 0;
let nextLifeScore = EXTRA_LIFE_EVERY;
let sessionStartHi = hiScore;
let pendingRespawn = 0;
let pendingGameover = 0;
let shake = 0;
let bombFlash = 0;
let stageBanner = { text: '', sub: '', color: '#fff', timer: 0 };

// 殲滅戰 / Boss 雷射 / 命中率統計 / 關卡結算
let onslaught = null;
let bossLaser = null;
let shotsFired = 0, shotsHit = 0;
let stageFired = 0, stageHit = 0, stageDamaged = false, stageT = 0;
let stageResult = null;
let perfectCount = 0;
let stats = loadStats();

// ===== 章節查詢 =====
function chapterIdx(s) { return Math.floor(((s === undefined ? stage : s) - 1) / CHAPTER_LEN); }
function chapterLoop(s) { return Math.floor(chapterIdx(s) / CHAPTERS.length); }   // 第幾輪循環（0 起）
function chapterCfg(s) { return CHAPTERS[chapterIdx(s) % CHAPTERS.length]; }
function stageSlot(s) { return ((s - 1) % CHAPTER_LEN) + 1; }

// ===== 難度曲線 =====
// 舊版三個參數分別在 stage 5/11/16 封頂，之後只剩「同時俯衝數」線性暴增＝變亂不變難。
// 改成：關內爬升 + 跨章節（每 6 章一輪）再加壓，且每項都有可躲的上限。
function loopBoost(s) { return chapterLoop(s); }
function stageRows() { return Math.min(6, chapterCfg().rows + Math.min(1, loopBoost())); }
function attackInterval() {
  return Math.max(0.30, 2.2 - stage * 0.12 - loopBoost() * 0.12) * diffCfg().attackMult;
}
function maxDivers() { return Math.min(8, 1 + Math.floor(stage / 3) + loopBoost()); }
function diveSpeed()  { return Math.min(1.60, 0.45 + stage * 0.045 + loopBoost() * 0.10); }

// ===== 紀錄（各難度分開）=====
function hiKey() { return 'bee_hi_' + difficulty; }
function loadHi() { return parseInt(localStorage.getItem(hiKey()) || '0', 10) || 0; }
// 舊版只有一個不分難度的 bee_hi。**遷移一次**，記到「當時在玩的那個難度」，其他難度從 0 開始。
// 不能寫成「找不到就退回 bee_hi」——那樣普通難度打出來的紀錄會同時變成困難難度的紀錄。
function migrateHi() {
  if (localStorage.getItem('bee_hi_migrated')) return;
  const old = localStorage.getItem('bee_hi');
  if (old !== null && localStorage.getItem(hiKey()) === null) localStorage.setItem(hiKey(), old);
  localStorage.setItem('bee_hi_migrated', '1');
}
function loadStats() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STATS_KEY) || 'null'); } catch (err) { s = null; }
  if (!s || typeof s !== 'object') s = {};
  return { maxStage: s.maxStage | 0, bestAcc: +s.bestAcc || 0,
           bossKills: s.bossKills | 0, plays: s.plays | 0, perfect: s.perfect | 0 };
}
function saveStats() { try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (err) {} }
function setDifficulty(key) {
  if (!DIFFICULTIES[key] || key === difficulty) return;
  difficulty = key;
  localStorage.setItem('bee_diff', difficulty);
  hiScore = loadHi();
}
function accuracy() { return shotsFired > 0 ? shotsHit / shotsFired : 0; }

function diffCfg() { return DIFFICULTIES[difficulty]; }
function enemyBulletSpeed() {
  const cap = Math.min(1.6, 1.3 + loopBoost() * 0.15);
  return diffCfg().bulletSpeed * Math.min(cap, 1 + (stage - 1) * 0.02);
}
function inGameState() {
  return state === 'playing' || state === 'boss' || state === 'challenge' ||
         state === 'onslaught' || state === 'wavecleared' || state === 'tally';
}
function togglePause() { if (!inGameState()) return; paused = !paused; sfx.pause(); }
function showBanner(text, sub, color) { stageBanner = { text, sub, color, timer: 1.8 }; }
function addScore(n) {
  score += n;
  while (score >= nextLifeScore) {
    nextLifeScore += EXTRA_LIFE_EVERY;
    lives += 1;
    sfx.oneUp();
    comboPopups.push({ x: player.x, y: player.y - 40, text: '1UP!', life: 1.5 });
  }
}

for (let i = 0; i < 80; i++) {
  stars.push({ x: Math.random() * W, y: Math.random() * H, s: Math.random() * 1.5 + 0.3, v: Math.random() * 0.6 + 0.2 });
}

// ===== 音效 =====
let audioCtx = null;
function audio() {
  if (!audioCtx) { unmuteIOS(); try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
  // 瀏覽器會把沒有使用者手勢就建立的 AudioContext 掛起；每次要出聲前試著 resume（兩個平台都需要）
  if (audioCtx && audioCtx.state === 'suspended') { unmuteIOS(); try { audioCtx.resume(); } catch (e) {} }
  return audioCtx;
}
// iPhone 的網頁聲音預設跟著側邊靜音開關走（開著靜音就完全沒聲音）。把聲音模式設成「播放」才會照樣出聲：
// iOS 17 起用 navigator.audioSession；沒有這個功能的舊版 iOS，改成循環播一段無聲音檔來切換（要在點擊裡才播得動，
// 所以 audio() 建立或喚醒時都再試一次）。代價：手機上正在放的音樂會被暫停。
let unmuteTag = null;
function unmuteIOS() {
  try { if (navigator.audioSession) { navigator.audioSession.type = 'playback'; return; } } catch (e) {}
  if (!unmuteTag) {
    const ios = /iP(hone|od|ad)/.test(navigator.platform || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!ios || typeof Audio === 'undefined') return;
    const n = 4000, v = new DataView(new ArrayBuffer(44 + n)), w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    unmuteTag = new Audio(URL.createObjectURL(new Blob([v], { type: 'audio/wav' })));
    unmuteTag.loop = true;
    unmuteTag.setAttribute('x-webkit-airplay', 'deny');
  }
  if (unmuteTag.paused) unmuteTag.play().catch(() => {});
}
function beep(freq, dur, type = 'square', vol = 0.06, slide = 0) {
  const a = audio(); if (!a) return;
  const osc = a.createOscillator(); const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, a.currentTime);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(50, freq + slide), a.currentTime + dur);
  g.gain.setValueAtTime(vol, a.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  osc.connect(g); g.connect(a.destination);
  osc.start(); osc.stop(a.currentTime + dur);
}
const sfx = {
  shoot:     () => beep(900, 0.06, 'square', 0.04, -200),
  enemyHit:  () => beep(180, 0.12, 'sawtooth', 0.08, -120),
  enemyFire: () => beep(380, 0.10, 'square', 0.05, -180),
  playerHit: () => { beep(200, 0.25, 'sawtooth', 0.1, -160); beep(80, 0.4, 'sawtooth', 0.08, -40); },
  cleared:   () => { beep(660, 0.1, 'square', 0.05); setTimeout(() => beep(880, 0.1, 'square', 0.05), 110); setTimeout(() => beep(1100, 0.18, 'square', 0.05), 220); },
  capture:   () => { beep(440, 0.3, 'triangle', 0.08, 200); setTimeout(() => beep(550, 0.3, 'triangle', 0.07, 200), 200); setTimeout(() => beep(660, 0.5, 'triangle', 0.07, 250), 400); },
  rescue:    () => { beep(660, 0.1, 'square', 0.07); setTimeout(() => beep(880, 0.1, 'square', 0.07), 100); setTimeout(() => beep(1320, 0.2, 'square', 0.07), 200); setTimeout(() => beep(1760, 0.3, 'square', 0.07), 300); },
  bonus:     () => beep(1320, 0.15, 'square', 0.06),
  powerup:   () => { beep(660, 0.08, 'square', 0.07); setTimeout(() => beep(990, 0.08, 'square', 0.07), 80); setTimeout(() => beep(1320, 0.15, 'square', 0.07), 160); },
  shield:    () => beep(1200, 0.2, 'sine', 0.08),
  bossHit:   () => beep(150, 0.15, 'sawtooth', 0.09, -60),
  bossDie:   () => { for (let i = 0; i < 8; i++) setTimeout(() => beep(120 + Math.random() * 200, 0.2, 'sawtooth', 0.08, -80), i * 100); },
  combo:     () => beep(1100, 0.06, 'square', 0.05, 200),
  oneUp:     () => { beep(523, 0.09, 'square', 0.08); setTimeout(() => beep(659, 0.09, 'square', 0.08), 90); setTimeout(() => beep(784, 0.09, 'square', 0.08), 180); setTimeout(() => beep(1047, 0.2, 'square', 0.08), 270); },
  bomb:      () => { beep(60, 0.5, 'sawtooth', 0.12, -20); beep(150, 0.35, 'square', 0.1, -90); },
  pause:     () => beep(440, 0.08, 'square', 0.05),
};

// ===== 音樂：四種樣式 =====
const MUSIC_PATTERNS = {
  normal:    { bpm: 130, bass: [110, 0, 110, 82.4, 110, 0, 82.4, 98],  lead: [0, 220, 261.6, 329.6, 0, 220, 329.6, 440] },
  energetic: { bpm: 150, bass: [110, 82.4, 98, 110, 130.8, 82.4, 98, 110], lead: [329.6, 261.6, 220, 329.6, 392, 329.6, 523.3, 440] },
  boss:      { bpm: 120, bass: [73.4, 0, 73.4, 65.4, 73.4, 0, 65.4, 49], lead: [0, 146.8, 175, 220, 0, 146.8, 220, 293.7] },
  challenge: { bpm: 160, bass: [130.8, 196, 130.8, 164.8, 196, 130.8, 164.8, 196], lead: [329.6, 392, 523.3, 659.3, 392, 523.3, 659.3, 523.3] },
};
const music = {
  enabled: true, playing: false, stepTime: 0, step: 0,
  patternKey: 'normal',
  start() { this.playing = true; this.step = 0; this.stepTime = 0; },
  stop() { this.playing = false; },
  setPattern(key) { if (MUSIC_PATTERNS[key]) { this.patternKey = key; this.step = 0; this.stepTime = 0; } },
  tick(dt) {
    if (!this.playing || !this.enabled) return;
    const p = MUSIC_PATTERNS[this.patternKey];
    this.stepTime += dt;
    const stepDur = 60 / p.bpm / 2;
    if (this.stepTime >= stepDur) {
      this.stepTime -= stepDur;
      const b = p.bass[this.step], l = p.lead[this.step];
      if (b) beep(b, stepDur * 0.8, 'square', 0.03);
      if (l) beep(l, stepDur * 0.6, 'triangle', 0.04);
      this.step = (this.step + 1) % 8;
    }
  },
};

// ===== 流程 =====
function startGame() {
  state = 'playing';
  stage = 1; score = 0; lives = diffCfg().startLives;
  paused = false;
  killCount = 0; nextLifeScore = EXTRA_LIFE_EVERY;
  sessionStartHi = hiScore;
  pendingRespawn = 0; pendingGameover = 0;
  shake = 0; bombFlash = 0;
  player.x = W / 2; player.y = PLAYER_Y; player.alive = true; player.dual = false;
  bullets = []; enemyBullets = []; particles = []; powerups = [];
  bossBullets = []; boss = null;
  tractorBeam = null; capturedShip = null; rescueAnim = null;
  combo = 0; comboTimer = 0; comboPopups = [];
  powerupTimers = { spread: 0, slow: 0, rapid: 0 }; hasShield = false;
  chargeKey = false; chargeHoldTime = 0;
  shotsFired = 0; shotsHit = 0; perfectCount = 0;
  onslaught = null; bossLaser = null;
  stats.plays += 1; saveStats();
  music.setPattern('normal');
  music.start();
  spawnStage();
}

function isBossStage(s)      { return stageSlot(s) === CHAPTER_LEN; }
function isChallengeStage(s) { return stageSlot(s) === 3; }
function isOnslaughtStage(s) { return stageSlot(s) === 4 && chapterIdx(s) >= 1; }

function spawnStage() {
  stageFired = 0; stageHit = 0; stageDamaged = false; stageT = 0;
  stageResult = null;
  onslaught = null; bossLaser = null;
  if (stage > stats.maxStage) { stats.maxStage = stage; saveStats(); }
  if (isBossStage(stage))      { spawnBossStage();      return; }
  if (isChallengeStage(stage)) { spawnChallengeStage(); return; }
  if (isOnslaughtStage(stage)) { spawnOnslaughtStage(); return; }
  state = 'playing';
  const ch = chapterCfg();
  music.setPattern(stage >= 7 ? 'energetic' : 'normal');
  enemies = [];
  const shape = FORMATIONS[ch.form] || FORMATIONS.classic;
  const rows = stageRows();
  for (let r = 0; r < rows; r++) {
    const line = shape[Math.min(r, shape.length - 1)];
    let type = 'bee';
    if (r === 0) type = 'boss';
    else if (r <= 2) type = 'flagger';
    let seq = 0;
    for (let c = 0; c < FORMATION_COLS; c++) {
      if (line.charAt(c) !== 'x') continue;
      const side = (c < FORMATION_COLS / 2) ? 'left' : 'right';
      enemies.push(makeEnemy(type, r, c, side, r * 400 + seq * 90));
      seq++;
    }
  }
  assignVariants();
  attackTimer = 3.5 * diffCfg().attackMult;
  showBanner('STAGE ' + stage, ch.zh + '　' + ch.name, ch.ui);
}

// 變體位置固定不隨機撒 —— 玩家要能學會「第一排帶盾、角落是狙擊手」
function assignVariants() {
  const un = chapterCfg().variants;
  if (!un.length) return;
  const rows = {};
  for (const e of enemies) { (rows[e.row] = rows[e.row] || []).push(e); }
  const keys = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
  const lastRow = rows[keys[keys.length - 1]] || [];
  if (un.indexOf('shield') >= 0) for (const e of (rows[0] || [])) e.armor = 1;
  if (un.indexOf('sniper') >= 0 && lastRow.length >= 2) {
    for (const e of [lastRow[0], lastRow[lastRow.length - 1]]) {
      e.sniper = true; e.fireCooldown = (1.5 + Math.random()) * diffCfg().fireMult;
    }
  }
  if (un.indexOf('kami') >= 0) {
    const bees = enemies.filter(function (e) { return e.type === 'bee' && !e.sniper; });
    const n = Math.min(bees.length, 2 + chapterLoop());
    for (let i = 0; i < n; i++) bees[Math.floor(i * bees.length / n)].kami = true;
  }
  if (un.indexOf('split') >= 0) {
    const fl = enemies.filter(function (e) { return e.type === 'flagger'; });
    const n = Math.min(fl.length, 2 + chapterLoop());
    for (let i = 0; i < n; i++) fl[Math.floor(i * fl.length / n)].split = true;
  }
}

function spawnChallengeStage() {
  state = 'challenge'; stateTimer = 0;
  enemies = []; challengeWave = 0; challengeHits = 0; challengeTotal = 0;
  bullets = []; enemyBullets = []; tractorBeam = null;
  music.setPattern('challenge');
  showBanner('★ CHALLENGE ★', '全部擊落 = PERFECT +10000', '#ffaa44');
  spawnChallengeWave();
}
function spawnChallengeWave() {
  const patternIdx = (challengeWave + stage) % CHALLENGE_PATTERNS.length;
  const pattern = CHALLENGE_PATTERNS[patternIdx];
  const types = ['bee', 'flagger', 'boss'];
  const type = types[challengeWave % 3];
  for (let i = 0; i < 8; i++) {
    const e = makeEnemy(type, 0, i, 'left', 0);
    e.state = 'challenge';
    e.challengePattern = pattern;
    e.challengeT = -i * 0.15;
    e.challengeIdx = i;
    enemies.push(e);
  }
  challengeTotal += 8;
}

// ===== 殲滅戰（每章第 4 關，第 2 章起）=====
// 沒有編隊：敵人從上方與兩側連續湧入直接俯衝，撐過時限就過關。
// 這關的存在是為了用起中段畫面 —— 一般關的威脅只集中在 y<100 的編隊和俯衝的那 1 秒。
function spawnOnslaughtStage() {
  state = 'onslaught'; stateTimer = 0;
  enemies = []; bullets = []; enemyBullets = []; bossBullets = [];
  tractorBeam = null; capturedShip = null; boss = null; bossLaser = null;
  onslaught = {
    t: 0,
    dur: 28 + Math.min(6, chapterIdx()) * 3 + chapterLoop() * 4,
    spawnT: 0.8,
    kills: 0,
    cleared: false,
  };
  music.setPattern('challenge');
  showBanner('◆ ONSLAUGHT ◆', '撐過 ' + Math.round(onslaught.dur) + ' 秒', '#ff66cc');
}

function updateOnslaught(dt) {
  const o = onslaught;
  if (!o || o.cleared) return;
  o.t += dt;
  if (o.t >= o.dur) {
    o.cleared = true;
    addScore(Math.round((3000 + o.kills * 120 + stage * 100) * diffCfg().scoreMult));
    finishStage();
    return;
  }
  // 死掉的敵人平常靠 spawnStage 整批換掉，但殲滅戰是持續生怪 → 要自己壓掉死屍。
  // 只有殲滅戰能這樣做：一般關用 enemies.every(!alive) 判過關，清空會變成瞬間過關。
  if (enemies.length > 60) enemies = enemies.filter(function (e) { return e.alive; });
  // 每隻俯衝只活 ~1.2 秒，所以「每秒生幾隻」決定不了畫面密度。
  // 直接控同時在場數：從 4 隻爬到 11 隻，這樣才真的像殲滅戰。
  const prog = o.t / o.dur;
  // gap 只是「多久檢查一次要不要補人」，真正的旋鈕是 cap。
  // 後段俯衝變快、敵人停留時間變短，用生成間隔控密度會讓後面的關反而更空。
  const gap = 0.35 * diffCfg().attackMult;
  // 除以 attackMult：簡單模式敵人來得疏，同時在場也該少（easy ÷1.4、hard ÷0.7）
  const cap = Math.round((3 + prog * 8 + chapterLoop()) / diffCfg().attackMult);
  o.spawnT -= dt;
  if (o.spawnT <= 0) {
    o.spawnT = gap;
    const aliveNow = enemies.filter(function (e) { return e.alive; }).length;
    const n = Math.max(0, Math.min(2 + Math.floor(prog * 2), cap - aliveNow));
    for (let i = 0; i < n; i++) spawnRaider(prog);
  }
}

function spawnRaider(prog) {
  const roll = Math.random();
  const type = roll < 0.15 ? 'boss' : roll < 0.45 ? 'flagger' : 'bee';
  const e = makeEnemy(type, 0, Math.floor(Math.random() * FORMATION_COLS),
                      Math.random() < 0.5 ? 'left' : 'right', 0);
  const fromSide = Math.random() < 0.35;
  e.x = fromSide ? (Math.random() < 0.5 ? -20 : W + 20) : 30 + Math.random() * (W - 60);
  e.y = fromSide ? 40 + Math.random() * 100 : -25;
  e.targetX = e.x; e.targetY = e.y;
  e.oneWay = true;
  if (prog > 0.5 && Math.random() < 0.25) e.kami = true;
  // 一般關的俯衝速度是為「編隊短促突襲」調的（後段 1.6）。殲滅戰照用的話，
  // 突擊者 0.4 秒就掃出畫面＝等於沒出現，卻佔著同時在場的額度。
  // 這裡改成絕對速度 0.55→0.90，不隨關卡飆高。
  startDive(e, fromSide ? 'flank' : null);
  e.diveMult = (0.55 + prog * 0.35) / diveSpeed();
  enemies.push(e);
}

// ===== 過關結算 =====
function finishStage() {
  const acc = stageFired > 0 ? stageHit / stageFired : 0;
  let bonus = 0;
  if (!stageDamaged) { bonus += 500 * stage; perfectCount += 1; stats.perfect += 1; }
  if (stageFired >= 20 && acc >= 0.6) bonus += Math.round(acc * 2000);
  if (bonus > 0) addScore(Math.round(bonus * diffCfg().scoreMult));
  stageResult = { acc: acc, hit: stageHit, fired: stageFired,
                  bonus: bonus, perfect: !stageDamaged, time: stageT };
  if (stageFired >= 20 && acc > stats.bestAcc) stats.bestAcc = acc;
  saveStats();
  state = 'wavecleared'; stateTimer = 0; sfx.cleared();
}

function spawnBossStage() {
  state = 'boss'; stateTimer = 0;
  enemies = []; bullets = []; enemyBullets = []; bossBullets = [];
  tractorBeam = null; bossLaser = null; onslaught = null;
  music.setPattern('boss');
  const ch = chapterCfg();
  showBanner('!! WARNING !!', ch.zh + ' 之主', '#ff5577');
  const hp = 40 + chapterIdx() * 12 + chapterLoop() * 40;
  boss = {
    x: W / 2, y: -100, w: 100, h: 70,
    hp: hp, maxHp: hp,
    phase: 'entrance',
    phaseTime: 0,
    attackPattern: null,
    attackTime: 0,
    hitFlash: 0,
    wobble: 0,
    alive: true,
    enraged: false,       // 半血後進第二形態
  };
}

function makeEnemy(typeKey, row, col, side, entryDelay) {
  const t = ENEMY_TYPES[typeKey];
  const pal = (chapterCfg().pal || {})[typeKey] || [t.color, t.accent];
  return {
    type: typeKey, row, col, side,
    targetX: FORMATION_LEFT + col * CELL_W,
    targetY: FORMATION_TOP + row * CELL_H,
    x: 0, y: 0, w: 28, h: 22,
    state: 'entering',
    entryT: -entryDelay / 1000, entryDur: 2.6,
    attackT: 0, attackSide: 0,
    fireCooldown: (1 + Math.random() * 2) * diffCfg().fireMult,
    hp: t.hp, color: pal[0], accent: pal[1],
    scoreFormation: t.scoreFormation, scoreDive: t.scoreDive,
    alive: true, wobble: Math.random() * Math.PI * 2,
    hasCaptured: false,
    // 變體旗標（依章節解鎖）
    armor: 0, sniper: false, kami: false, split: false, small: false,
    // 俯衝
    divePattern: 'swoop', diveX0: 0, diveY0: 0, aimX: W / 2, oneWay: false, diveMult: 1,
  };
}

function entryPath(e, t) {
  const u = Math.max(0, Math.min(1, t / e.entryDur));
  const dirSign = e.side === 'left' ? -1 : 1;
  const startX = e.side === 'left' ? -30 : W + 30;
  const startY = -30;
  const midX = W / 2 + dirSign * 80;
  const midY = H * 0.55;
  if (u < 0.55) {
    const k = u / 0.55;
    return { x: startX + (midX - startX) * k + Math.sin(k * Math.PI) * 60 * -dirSign,
             y: startY + (midY - startY) * k };
  } else {
    const k = (u - 0.55) / 0.45;
    return { x: midX + (e.targetX - midX) * k,
             y: midY + (e.targetY - midY) * k - Math.sin(k * Math.PI) * 40 };
  }
}
// ===== 俯衝 =====
// 舊版只有一條路徑 x = targetX + sin(t·1.2π)·150·side，完全不含 player.x
// → 全遊戲只有 8 欄 × 2 側 = 16 條固定動線，背熟就再也不會被撞到。
// 現在依章節解鎖 5 種；其中 chase 只在前 3/4 段追玩家（之後鎖定），
// 所以「引誘牠鎖定、再往反方向閃」是有效技巧，而不是無解追殺。
function pickDive() {
  const list = chapterCfg().dives;
  return list[Math.floor(Math.random() * list.length)];
}

function startDive(e, pattern) {
  e.state = 'attacking';
  e.attackT = 0;
  e.attackSide = (Math.random() < 0.5) ? -1 : 1;
  e.divePattern = pattern || pickDive();
  e.diveX0 = e.x; e.diveY0 = e.y;
  e.aimX = player.alive ? player.x : W / 2;
  e.rush = (state === 'playing') && enemies.filter(function (x) { return x.alive; }).length <= 2;
  e.fireCooldown = (0.3 + Math.random() * 0.4) * diffCfg().fireMult;
  if (e.x < 0) e.attackSide = 1;
  else if (e.x > W) e.attackSide = -1;
}

function stepDive(e, edt) {
  // 殘敵狂暴：剩 ≤2 隻時俯衝加速（反龜，原版 Galaga 也是這樣）
  e.attackT += edt * diveSpeed() * (e.rush ? 1.35 : 1) * (e.diveMult || 1);
  const t = e.attackT;
  const fall = e.diveY0 + t * (H + 120);
  const p = e.divePattern;
  if (p === 'zigzag') {
    const tri = Math.asin(Math.sin(t * Math.PI * 3.2)) / (Math.PI / 2);
    e.x = e.diveX0 + tri * 110 * e.attackSide;
    e.y = fall;
  } else if (p === 'loop') {
    const u = Math.max(0, Math.min(1, (t - 0.20) / 0.45));
    const a = u * Math.PI * 2;
    e.x = e.diveX0 + (1 - Math.cos(a)) * 70 * e.attackSide;
    e.y = fall - Math.sin(a) * 55;
  } else if (p === 'chase') {
    if (t < 0.75 && player.alive) e.aimX = player.x;
    const lim = 260 * edt;
    e.x += Math.max(-lim, Math.min(lim, e.aimX - e.x));
    e.y = fall;
  } else if (p === 'flank') {
    const from = e.attackSide < 0 ? 34 : W - 34;
    const sweepY = PLAYER_Y - 110;
    if (t < 0.4) {
      const u = t / 0.4;
      e.x = e.diveX0 + (from - e.diveX0) * u;
      e.y = e.diveY0 + (sweepY - e.diveY0) * u;
    } else {
      const u = Math.min(1, (t - 0.4) / 0.6);
      e.x = from + (W - 2 * from) * u;
      e.y = sweepY + Math.sin(u * Math.PI) * 26 + Math.max(0, t - 1.0) * H;
    }
  } else {
    e.x = e.diveX0 + Math.sin(t * Math.PI * 1.2) * 150 * e.attackSide;
    e.y = fall;
  }
  // 自爆兵：過畫面中線後改為直撲玩家並加速
  if (e.kami && e.y > 300 && player.alive) {
    const lim = 320 * edt;
    e.x += Math.max(-lim, Math.min(lim, player.x - e.x));
    e.y += 90 * edt;
  }
}

// ===== 更新 =====
function update(rawDt) {
  if (paused) return;
  music.tick(rawDt);
  for (const s of stars) { s.y += s.v * 60 * rawDt; if (s.y > H) { s.y = 0; s.x = Math.random() * W; } }
  if (stageBanner.timer > 0) stageBanner.timer -= rawDt;
  if (shake > 0) shake = Math.max(0, shake - 40 * rawDt);
  if (bombFlash > 0) bombFlash = Math.max(0, bombFlash - rawDt * 1.5);

  if (state === 'start' || state === 'gameover') return;

  // Slow-mo 影響敵人/敵彈的時間步進，但玩家輸入、子彈、UI 不變
  const slowMult = powerupTimers.slow > 0 ? 0.4 : 1.0;
  const dt = rawDt;          // 玩家層用真實時間
  const edt = rawDt * slowMult;
  const step = rawDt * 60;   // 幀率無關化：per-frame 速度以 60fps 為基準

  stateTimer += dt;
  if (state === 'playing' || state === 'boss' || state === 'onslaught') stageT += dt;

  if (state === 'tally') {
    if (stateTimer > 3.2) { stage += 1; spawnStage(); }
    return;
  }

  // 重生 / 結束倒數（取代 setTimeout，暫停時不會繼續走）
  if (pendingGameover > 0) {
    pendingGameover -= dt;
    if (pendingGameover <= 0) { pendingGameover = 0; state = 'gameover'; stateTimer = 0; music.stop(); return; }
  } else if (pendingRespawn > 0) {
    pendingRespawn -= dt;
    if (pendingRespawn <= 0) { pendingRespawn = 0; player.x = W / 2; player.y = PLAYER_Y; player.alive = true; respawnInvuln = 1.5; }
  }

  // power-up 計時
  if (powerupTimers.spread > 0) powerupTimers.spread -= dt;
  if (powerupTimers.slow   > 0) powerupTimers.slow   -= dt;
  if (powerupTimers.rapid  > 0) powerupTimers.rapid  -= dt;

  // 蓄力
  if (chargeKey && player.alive) {
    chargeHoldTime += dt;
  }

  // combo 衰減
  if (comboTimer > 0) {
    comboTimer -= dt;
    if (comboTimer <= 0) combo = 0;
  }
  // combo popup
  for (const p of comboPopups) { p.y -= 30 * dt; p.life -= dt; }
  comboPopups = comboPopups.filter(p => p.life > 0);

  // 玩家
  if (player.alive) {
    movePlayer(step);
    const minX = player.dual ? player.w / 2 + 14 : player.w / 2;
    const maxX = player.dual ? W - player.w / 2 - 14 : W - player.w / 2;
    player.x = Math.max(minX, Math.min(maxX, player.x));
    if (respawnInvuln > 0) respawnInvuln -= dt;

    fireCooldown -= dt;
    if (keys.fire && fireCooldown <= 0) {
      const rapid = powerupTimers.rapid > 0;
      const spread = powerupTimers.spread > 0;
      const limit = player.dual ? (rapid ? 10 : 6) : (rapid ? 8 : 4);
      if (bullets.length < limit) {
        const positions = player.dual ? [player.x - 14, player.x + 14] : [player.x];
        const vol = newVolley();
        for (const px of positions) {
          if (spread) {
            bullets.push({ x: px,      y: player.y - 14, dx:  0,   dy: -BULLET_SPEED, vol });
            bullets.push({ x: px - 4,  y: player.y - 12, dx: -2.5, dy: -BULLET_SPEED + 0.5, vol });
            bullets.push({ x: px + 4,  y: player.y - 12, dx:  2.5, dy: -BULLET_SPEED + 0.5, vol });
          } else {
            bullets.push({ x: px, y: player.y - 14, dx: 0, dy: -BULLET_SPEED, vol });
          }
        }
        fireCooldown = rapid ? FIRE_COOLDOWN_RAPID
                     : spread ? FIRE_COOLDOWN_SPREAD
                     : FIRE_COOLDOWN_NORMAL;
        sfx.shoot();
      }
    }
  }

  // 救援動畫
  if (rescueAnim) {
    rescueAnim.t += dt;
    rescueAnim.x = rescueAnim.x + (player.x - rescueAnim.x) * Math.min(1, dt * 3);
    rescueAnim.y = rescueAnim.y + (player.y - rescueAnim.y) * Math.min(1, dt * 3);
    if (rescueAnim.t >= 1.5) { player.dual = true; rescueAnim = null; sfx.rescue(); }
  }

  // 玩家子彈
  for (const b of bullets) { b.x += (b.dx || 0) * step; b.y += b.dy * step; }
  bullets = bullets.filter(b => b.y > -20 && b.x > -20 && b.x < W + 20);

  // 敵人子彈 + boss 子彈
  for (const b of enemyBullets) { b.x += b.dx * slowMult * step; b.y += b.dy * slowMult * step; }
  enemyBullets = enemyBullets.filter(b => b.y < H + 20 && b.y > -40 && b.x > -20 && b.x < W + 20);
  for (const b of bossBullets) { b.x += b.dx * slowMult * step; b.y += b.dy * slowMult * step; }
  bossBullets = bossBullets.filter(b => b.y < H + 20 && b.y > -40 && b.x > -20 && b.x < W + 20);

  // 道具
  for (const p of powerups) { p.y += p.vy * dt; p.wob += dt * 5; p.x = p.baseX + Math.sin(p.wob) * 10; }
  powerups = powerups.filter(p => p.y < H + 20);
  // 接道具
  if (player.alive) {
    for (const p of powerups) {
      if (hitPlayer(p.x, p.y, 12)) { applyPowerup(p.type); p.y = H + 100; }
    }
  }

  // 牽引光束
  if (tractorBeam) handleTractorBeam(edt);

  // 一般敵人 update（boss 關時沒這些）
  let allInFormation = true;
  for (const e of enemies) {
    if (!e.alive) continue;
    e.wobble += edt * 3;
    if (e.state === 'challenge') {
      e.challengeT += edt * 0.4;
      if (e.challengeT < 0) { e.x = -100; e.y = -100; continue; }
      if (e.challengeT > 1.4) { e.alive = false; continue; }
      const p = e.challengePattern(e.challengeIdx, Math.min(1, e.challengeT));
      e.x = p.x; e.y = p.y;
      continue;
    }
    if (e.state === 'entering') {
      e.entryT += edt;
      if (e.entryT < 0) { e.x = -100; e.y = -100; allInFormation = false; continue; }
      const p = entryPath(e, e.entryT);
      e.x = p.x; e.y = p.y;
      if (e.entryT >= e.entryDur) { e.state = 'formation'; e.x = e.targetX; e.y = e.targetY; }
      else allInFormation = false;
    } else if (e.state === 'formation') {
      const sway = Math.sin(stateTimer * 1.5) * 14;
      e.x = e.targetX + sway;
      e.y = e.targetY + Math.sin(stateTimer * 1.2 + e.col * 0.4) * 3;
      // 狙擊兵不俯衝，留在編隊裡放冷槍 —— 逼玩家不能只盯著俯衝的那幾隻
      if (e.sniper && player.alive && (state === 'playing' || state === 'onslaught')) {
        e.fireCooldown -= edt;
        if (e.fireCooldown <= 0) {
          enemyFire(e);
          e.fireCooldown = (2.2 + Math.random() * 1.2) * diffCfg().fireMult;
        }
      }
    } else if (e.state === 'attacking') {
      stepDive(e, edt);
      e.fireCooldown -= edt;
      if (e.fireCooldown <= 0 && e.y < H - 80 && e.attackT > 0.15) {
        enemyFire(e); e.fireCooldown = (0.8 + Math.random()) * diffCfg().fireMult;
      }
      if (e.attackT >= 1.3) {
        if (e.oneWay) {
          e.alive = false;                       // 殲滅戰的敵人不回編隊，飛出去就消失
        } else {
          e.state = 'returning'; e.entryT = 0; e.entryDur = 1.4;
          e.side = (Math.random() < 0.5) ? 'left' : 'right';
        }
        allInFormation = false;
      } else allInFormation = false;
    } else if (e.state === 'returning') {
      e.entryT += edt;
      const u = Math.min(1, e.entryT / e.entryDur);
      const startX = e.side === 'left' ? -30 : W + 30, startY = -30;
      e.x = startX + (e.targetX - startX) * u;
      e.y = startY + (e.targetY - startY) * u;
      if (u >= 1) e.state = 'formation'; else allInFormation = false;
    } else if (e.state === 'tractor_beam') {
      allInFormation = false;
    }
  }

  // 觸發俯衝 / 牽引光束
  if (state === 'playing' && allInFormation && !tractorBeam) {
    attackTimer -= dt;
    if (attackTimer <= 0) {
      const candidates = enemies.filter(e => e.alive && e.state === 'formation' && !e.sniper);
      const bossCands = candidates.filter(e => e.type === 'boss' && !e.hasCaptured);
      const tryTractor = stage >= 2 && bossCands.length && Math.random() < 0.25 && !player.dual;
      if (tryTractor) {
        const b = bossCands[Math.floor(Math.random() * bossCands.length)];
        b.state = 'tractor_beam';
        tractorBeam = { boss: b, time: 0, beamLen: 0, captured: false };
      } else if (candidates.length) {
        // 不放回抽樣：舊版同一隻可能被抽中兩次，實際俯衝數低於帳面
        const pool = candidates.slice();
        const num = Math.min(pool.length, Math.max(1, maxDivers() - Math.floor(Math.random() * 2)));
        for (let i = 0; i < num; i++) {
          startDive(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
        }
      }
      const rush = enemies.filter(function (e) { return e.alive; }).length <= 2;
      attackTimer = rush ? 0.45 * diffCfg().attackMult : attackInterval();
    }
  }

  // Boss update
  if (state === 'onslaught') updateOnslaught(dt);
  if (boss && boss.alive) updateBoss(edt, dt);

  // 玩家子彈 vs 敵人/Boss
  for (const b of bullets) {
    if (b.y < -50) continue;
    // 一般敵人
    for (const e of enemies) {
      if (!e.alive) continue;
      if (e.state === 'entering' && e.entryT < 0) continue;
      const hw = b.charged ? (b.size || 8) / 2 + e.w / 2 : e.w / 2;
      const hh = b.charged ? 18 + e.h / 2            : e.h / 2;
      if (Math.abs(b.x - e.x) < hw && Math.abs(b.y - e.y) < hh) {
        if (b.charged) {
          if (b.hitSet && b.hitSet.has(e)) continue;
          if (b.hitSet) b.hitSet.add(e);
          countHit(b);
          spawnExplosion(e.x, e.y, e.accent, 8);
          damageEnemy(e, b.damage || 2, true);
          b.penetrate -= 1;
          if (b.penetrate <= 0) b.y = -200;
        } else {
          b.y = -100;
          countHit(b);
          damageEnemy(e, 1, false);
          break;
        }
      }
    }
    if (b.y < -50) continue;
    // Boss
    if (boss && boss.alive && boss.phase !== 'entrance' && boss.phase !== 'dying') {
      if (Math.abs(b.x - boss.x) < boss.w / 2 && Math.abs(b.y - boss.y) < boss.h / 2) {
        const dmg = b.charged ? (b.damage || 2) : 1;
        countHit(b);
        boss.hp -= dmg;
        boss.hitFlash = 0.15;
        sfx.bossHit();
        spawnExplosion(b.x, b.y, '#ffaaaa', b.charged ? 12 : 4);
        if (boss.hp <= 0) onBossKilled();
        if (b.charged) {
          b.penetrate -= 1;
          if (b.penetrate <= 0) b.y = -200;
        } else b.y = -100;
      }
    }
  }

  // 敵人 / Boss 子彈 vs 玩家
  if (player.alive && respawnInvuln <= 0 && state !== 'challenge') {
    for (const b of enemyBullets) { if (hitPlayer(b.x, b.y, 4)) { b.y = H + 100; playerHit(); break; } }
    for (const b of bossBullets)  { if (hitPlayer(b.x, b.y, b.mine ? 9 : 5)) { b.y = H + 100; playerHit(); break; } }
    if (bossLaser && bossLaser.fire > 0 && player.alive &&
        Math.abs(player.x - bossLaser.x) < 18 + (player.dual ? 14 : 0)) {
      playerHit();
    }
    for (const e of enemies) {
      if (!e.alive || e.state === 'challenge') continue;
      if (tractorBeam && tractorBeam.boss === e && !tractorBeam.captured) continue;
      if (hitPlayer(e.x, e.y, Math.max(e.w, e.h) / 2)) {
        e.alive = false; spawnExplosion(e.x, e.y, e.color); playerHit(); break;
      }
    }
    // Boss 撞玩家
    if (boss && boss.alive && boss.phase !== 'entrance' && boss.phase !== 'dying') {
      if (Math.abs(boss.x - player.x) < boss.w / 2 + 10 && Math.abs(boss.y - player.y) < boss.h / 2 + 10) {
        playerHit();
      }
    }
  }

  // 粒子
  for (const p of particles) { p.x += p.dx * step; p.y += p.dy * step; const f = Math.pow(0.96, step); p.dx *= f; p.dy *= f; p.life -= dt; }
  particles = particles.filter(p => p.life > 0);

  // 過關判定
  if (state === 'playing' && enemies.every(e => !e.alive)) {
    finishStage();
  } else if (state === 'wavecleared' && stateTimer > 2.8) {
    stage += 1; spawnStage();
  } else if (state === 'challenge') {
    if (enemies.every(e => !e.alive)) {
      challengeWave += 1;
      if (challengeWave < 5) spawnChallengeWave();
      else {
        state = 'tally'; stateTimer = 0;
        addScore(Math.round(((challengeHits === challengeTotal) ? 10000 : challengeHits * 100) * diffCfg().scoreMult));
        sfx.cleared();
      }
    }
  } else if (state === 'boss' && boss && !boss.alive && boss.phase === 'dead') {
    boss = null;
    finishStage();
  }

  if (score > hiScore) { hiScore = score; localStorage.setItem(hiKey(), String(hiScore)); }
}

// ===== Boss 邏輯 =====
// Boss 移動：暴走後改成左右衝刺、上下起伏，不再是慢慢晃
function bossMove() {
  if (boss.enraged) {
    boss.x = W / 2 + Math.sin(boss.wobble * 1.6) * 130;
    boss.y = 170 + Math.abs(Math.sin(boss.wobble * 1.1)) * 55;
  } else {
    boss.x = W / 2 + Math.sin(boss.wobble * 0.6) * 80;
    boss.y = 180 + Math.sin(boss.wobble * 0.8) * 20;
  }
}

function updateBoss(edt, dt) {
  boss.wobble += edt * (boss.enraged ? 2.6 : 2);
  boss.phaseTime += edt;
  if (boss.hitFlash > 0) boss.hitFlash -= dt;

  // 半血暴走：換招池（解鎖雷射／地雷）、間隔縮短、移動變快
  if (!boss.enraged && boss.hp <= boss.maxHp * 0.5 &&
      boss.phase !== 'entrance' && boss.phase !== 'dying' && boss.phase !== 'dead') {
    boss.enraged = true;
    boss.phase = 'idle'; boss.phaseTime = 0; boss.attackTime = 0;
    bossLaser = null;
    shake = 14; sfx.bossDie();
    showBanner('BOSS 暴走', '第二形態', '#ff2244');
  }

  if (boss.phase === 'entrance') {
    boss.y = -100 + Math.min(1, boss.phaseTime / 2) * (180 + 100);
    if (boss.phaseTime >= 2) { boss.phase = 'idle'; boss.phaseTime = 0; }
  } else if (boss.phase === 'idle') {
    bossMove();
    if (boss.phaseTime > (boss.enraged ? 0.8 : 1.5)) {
      // 招式池：stage 10+ 解鎖環形／瞄準；暴走後再解鎖雷射／地雷
      const pool = ['fan', 'sweep', 'spawn'];
      if (stage >= 10) pool.push('ring', 'aimed');
      if (boss.enraged) pool.push('laser', 'mine', 'laser');
      boss.attackPattern = pool[Math.floor(Math.random() * pool.length)];
      boss.phase = 'attack';
      boss.phaseTime = 0;
      boss.attackTime = 0;
    }
  } else if (boss.phase === 'attack') {
    // 放雷射時定住不動，預警線才不會騙人
    if (boss.attackPattern !== 'laser') bossMove();
    boss.attackTime += edt;
    if (boss.attackPattern === 'fan') {
      // 每 0.4 秒放一發扇形
      if (Math.floor(boss.attackTime / 0.4) > Math.floor((boss.attackTime - edt) / 0.4)) {
        const n = 7;
        for (let i = 0; i < n; i++) {
          const a = Math.PI / 2 + (i - (n - 1) / 2) * 0.18;
          bossBullets.push({ x: boss.x, y: boss.y + 20,
            dx: Math.cos(a) * enemyBulletSpeed(), dy: Math.sin(a) * enemyBulletSpeed() });
        }
        sfx.enemyFire();
      }
      if (boss.attackTime > 2.4) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'sweep') {
      // 旋轉射擊 4 秒
      const sweepFreq = 0.12;
      if (Math.floor(boss.attackTime / sweepFreq) > Math.floor((boss.attackTime - edt) / sweepFreq)) {
        const a = Math.PI / 2 + Math.sin(boss.attackTime * 2) * 0.8;
        bossBullets.push({ x: boss.x, y: boss.y + 20,
          dx: Math.cos(a) * enemyBulletSpeed() * 1.1, dy: Math.sin(a) * enemyBulletSpeed() * 1.1 });
        sfx.enemyFire();
      }
      if (boss.attackTime > 3.0) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'spawn') {
      // 召喚 3 隻小蜜蜂
      if (boss.attackTime < 0.1 || (boss.attackTime > 0.6 && boss.attackTime < 0.7) || (boss.attackTime > 1.2 && boss.attackTime < 1.3)) {
        const e = makeEnemy('bee', 0, Math.floor(Math.random() * FORMATION_COLS), Math.random() < 0.5 ? 'left' : 'right', 0);
        e.targetX = boss.x; e.targetY = boss.y + 30;
        e.x = boss.x; e.y = boss.y + 30;
        e.oneWay = true;
        startDive(e, null);
        enemies.push(e);
      }
      if (boss.attackTime > 2.0) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'ring') {
      // 環形彈幕 ×3 輪
      if (Math.floor(boss.attackTime / 0.6) > Math.floor((boss.attackTime - edt) / 0.6)) {
        const n = 16, base = Math.random() * Math.PI * 2;
        for (let i = 0; i < n; i++) {
          const a = base + i / n * Math.PI * 2;
          bossBullets.push({ x: boss.x, y: boss.y,
            dx: Math.cos(a) * enemyBulletSpeed() * 0.85, dy: Math.sin(a) * enemyBulletSpeed() * 0.85 });
        }
        sfx.enemyFire();
      }
      if (boss.attackTime > 1.9) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'laser') {
      // 垂直光柱：預警 0.9 秒 → 發射 1.1 秒，柱心碰到即死
      if (!bossLaser) bossLaser = { x: boss.x, warn: 0.9, fire: 0 };
      if (bossLaser.warn > 0) {
        bossLaser.warn -= edt;
        if (bossLaser.warn <= 0) { bossLaser.fire = 1.1; shake = 8; sfx.bomb(); }
      } else if (bossLaser.fire > 0) {
        bossLaser.fire -= edt;
      }
      if (boss.attackTime > 2.4) { boss.phase = 'idle'; boss.phaseTime = 0; bossLaser = null; }
    } else if (boss.attackPattern === 'mine') {
      // 地雷：走很慢的 bossBullets，逼玩家不能一直待在同一條路上
      if (Math.floor(boss.attackTime / 0.45) > Math.floor((boss.attackTime - edt) / 0.45)) {
        const spd = enemyBulletSpeed() * 0.35;
        for (let i = 0; i < 3; i++) {
          const a = Math.PI / 2 + (i - 1) * 0.5;
          bossBullets.push({ x: boss.x, y: boss.y + 20, mine: true,
                             dx: Math.cos(a) * spd, dy: Math.sin(a) * spd });
        }
        sfx.enemyFire();
      }
      if (boss.attackTime > 2.2) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'aimed') {
      // 對準玩家的三連發 ×4 輪
      if (Math.floor(boss.attackTime / 0.5) > Math.floor((boss.attackTime - edt) / 0.5)) {
        const ang = Math.atan2(player.y - boss.y, player.x - boss.x);
        for (const off of [-0.14, 0, 0.14]) {
          bossBullets.push({ x: boss.x, y: boss.y + 20,
            dx: Math.cos(ang + off) * enemyBulletSpeed() * 1.25, dy: Math.sin(ang + off) * enemyBulletSpeed() * 1.25 });
        }
        sfx.enemyFire();
      }
      if (boss.attackTime > 2.1) { boss.phase = 'idle'; boss.phaseTime = 0; }
    }
  } else if (boss.phase === 'dying') {
    if (Math.floor(boss.phaseTime / 0.15) > Math.floor((boss.phaseTime - edt) / 0.15)) {
      spawnExplosion(boss.x + (Math.random() - 0.5) * boss.w,
                     boss.y + (Math.random() - 0.5) * boss.h,
                     [bossPal()[0], bossPal()[1], '#ffff66'][Math.floor(Math.random() * 3)], 20);
    }
    if (boss.phaseTime > 2.5) {
      boss.phase = 'dead';
      boss.alive = false;
      bossLaser = null;
      killCount += 1;
      stats.bossKills += 1; saveStats();
      addScore(Math.round((8000 + stage * 200) * diffCfg().scoreMult));
      // 保底掉 4 種道具 + 1 個大獎（炸彈或 1UP）
      dropPowerup(boss.x - 45, boss.y, 'spread');
      dropPowerup(boss.x - 15, boss.y, 'shield');
      dropPowerup(boss.x + 15, boss.y, 'slow');
      dropPowerup(boss.x + 45, boss.y, 'rapid');
      dropPowerup(boss.x, boss.y + 30, Math.random() < 0.6 ? 'bomb' : 'life');
      // 25% 機率送一發預蓄力彈（自動掛在玩家身上）
      if (Math.random() < 0.25) {
        chargeHoldTime = CHARGE_FULL_TIME;
        chargeKey = true;
        comboPopups.push({ x: player.x, y: player.y - 30, text: 'CHARGE READY!', life: 1.5 });
      }
    }
  }
}

function onBossKilled() {
  boss.phase = 'dying'; boss.phaseTime = 0;
  bossLaser = null;
  shake = 14;
  sfx.bossDie();
  spawnExplosion(boss.x, boss.y, bossPal()[1], 40);
}

// ===== 共用函式 =====
function onEnemyKilled(e) {
  e.alive = false;
  killCount += 1;
  const isDiving = (e.state === 'attacking' || e.state === 'entering' || e.state === 'tractor_beam');
  // Combo
  combo = Math.min(COMBO_MAX, combo + 1);
  comboTimer = COMBO_DECAY;
  if (combo >= 3) sfx.combo();
  let base;
  if (e.state === 'challenge') {
    challengeHits += 1;
    base = e.scoreFormation;
    sfx.bonus();
  } else {
    base = isDiving ? e.scoreDive : e.scoreFormation;
    sfx.enemyHit();
  }
  const gained = Math.round(base * Math.max(1, combo) * diffCfg().scoreMult);
  addScore(gained);
  comboPopups.push({ x: e.x, y: e.y - 12, text: `+${gained}` + (combo >= 2 ? ` ×${combo}` : ''), life: 0.8 });
  spawnExplosion(e.x, e.y, e.color);

  // 道具掉落（俯衝中死亡的敵人才會掉，12% 機率）
  if (isDiving && e.state !== 'challenge' && Math.random() < 0.12) {
    dropPowerup(e.x, e.y, randomDrop());
  }

  if (onslaught && !onslaught.cleared) onslaught.kills += 1;

  // 分裂兵：擊落後裂成兩隻小的，立刻繼續俯衝（小的不再分裂）
  if (e.split && !e.small) {
    for (const s of [-1, 1]) {
      const c = makeEnemy('bee', e.row, e.col, s < 0 ? 'left' : 'right', 0);
      c.small = true; c.w = 20; c.h = 16; c.hp = 1;
      c.scoreFormation = 30; c.scoreDive = 60;
      c.x = e.x + s * 14; c.y = e.y;
      c.targetX = e.targetX; c.targetY = e.targetY;
      c.oneWay = e.oneWay;
      startDive(c, 'zigzag');
      c.attackSide = s;
      enemies.push(c);
    }
  }
  // 自爆兵：死亡時炸出一圈散彈（往上飛的那幾發靠 enemyBullets 的上邊界回收）
  if (e.kami) {
    const spd = enemyBulletSpeed() * 0.8;
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * 2 * i / 6 + Math.random() * 0.3;
      enemyBullets.push({ x: e.x, y: e.y, dx: Math.cos(a) * spd, dy: Math.sin(a) * spd });
    }
    sfx.bomb();
  }

  if (e === capturedShip && !player.dual) {
    rescueAnim = { x: e.x, y: e.y, t: 0 };
    capturedShip = null;
  }
  if (tractorBeam && tractorBeam.boss === e) {
    // 牽引中被打死：玩家若已被吸到半空，拉回原位避免卡住
    if (tractorBeam.captured && player.alive) { player.y = PLAYER_Y; respawnInvuln = Math.max(respawnInvuln, 1.0); }
    tractorBeam = null;
  }
}

// 命中率用「齊射」計：扣一次板機算 1 發，該次任一顆子彈打中就算 1 中。
// 不逐顆算是因為散射(P)一次噴 3 顆，逐顆算會讓吃了道具反而命中率難看。
function newVolley() { shotsFired += 1; stageFired += 1; return { hit: false }; }
function countHit(b) {
  if (b && b.vol && !b.vol.hit) { b.vol.hit = true; shotsHit += 1; stageHit += 1; }
}

// 護盾兵：一般子彈第一發只打掉盾，蓄力彈直接穿透。回傳「是否擊殺」
function damageEnemy(e, dmg, charged) {
  if (e.armor > 0 && !charged) {
    e.armor -= 1;
    sfx.enemyHit();
    spawnExplosion(e.x, e.y - 8, '#cfe8ff', 8);
    return false;
  }
  e.hp -= dmg;
  if (e.hp <= 0) { onEnemyKilled(e); return true; }
  sfx.enemyHit();
  spawnExplosion(e.x, e.y, e.accent, 6);
  return false;
}

function randomDrop() {
  const r = Math.random();
  if (r < 0.06) return 'life';
  if (r < 0.20) return 'bomb';
  const types = ['spread', 'shield', 'slow', 'rapid'];
  return types[Math.floor(Math.random() * types.length)];
}

function dropPowerup(x, y, type) {
  powerups.push({ x, baseX: x, y, vy: 60, type, wob: Math.random() * Math.PI * 2 });
}

function fireChargedShot(level) {
  // level 0~1：0.3~1.0 才能放
  const size = 8 + level * 14;          // 寬度
  const dmg  = 2 + Math.floor(level * 4); // 對 boss 傷害
  const pen  = 2 + Math.floor(level * 5); // 一般敵人穿透數
  // 雙機就左右各一發
  const xs = player.dual ? [player.x - 14, player.x + 14] : [player.x];
  const vol = newVolley();
  for (const px of xs) {
    bullets.push({
      vol,
      x: px, y: player.y - 14,
      dx: 0, dy: -BULLET_SPEED * 1.2,
      charged: true,
      size: size,
      penetrate: pen,
      damage: dmg,
      level: level,
      hitSet: new Set(),
    });
  }
  // 蓄力放出音效
  beep(220 + level * 880, 0.2, 'sawtooth', 0.07, 600);
  beep(110, 0.25, 'sine', 0.08);
}

function applyPowerup(type) {
  sfx.powerup();
  if (type === 'spread')      powerupTimers.spread = POWERUP_TYPES.spread.duration;
  else if (type === 'shield') { hasShield = true; sfx.shield(); }
  else if (type === 'slow')   powerupTimers.slow = POWERUP_TYPES.slow.duration;
  else if (type === 'rapid')  powerupTimers.rapid = POWERUP_TYPES.rapid.duration;
  else if (type === 'bomb')   triggerBomb();
  else if (type === 'life')   { lives += 1; sfx.oneUp(); }
  comboPopups.push({ x: player.x, y: player.y - 20, text: POWERUP_TYPES[type].desc, life: 1.2 });
}

// 炸彈：清空所有敵彈、全場敵人 -2 HP、Boss -6 HP
function triggerBomb() {
  bombFlash = 0.7; shake = 12;
  enemyBullets = []; bossBullets = [];
  for (const e of enemies) {
    if (!e.alive) continue;
    if (e.state === 'entering' && e.entryT < 0) continue;
    e.hp -= 2;
    if (e.hp <= 0) onEnemyKilled(e);
    else spawnExplosion(e.x, e.y, e.accent, 6);
  }
  if (boss && boss.alive && boss.phase !== 'entrance' && boss.phase !== 'dying') {
    boss.hp -= 6;
    boss.hitFlash = 0.3;
    if (boss.hp <= 0) onBossKilled();
  }
  sfx.bomb();
}

function handleTractorBeam(edt) {
  tractorBeam.time += edt;
  const b = tractorBeam.boss;
  if (!b || !b.alive) { tractorBeam = null; return; }
  const tt = Math.min(1, tractorBeam.time / 1.2);
  b.y = b.targetY + tt * 220;
  tractorBeam.beamLen = Math.min(220, Math.max(0, (tractorBeam.time - 0.6) * 600));
  if (player.alive && respawnInvuln <= 0 && tractorBeam.beamLen > 80 && !tractorBeam.captured) {
    const beamW = 50;
    if (Math.abs(player.x - b.x) < beamW && player.y > b.y && player.y < b.y + tractorBeam.beamLen + 10) {
      tractorBeam.captured = true; tractorBeam.captureAnimT = 0; sfx.capture();
    }
  }
  if (tractorBeam.captured) {
    tractorBeam.captureAnimT += edt;
    const k = Math.min(1, tractorBeam.captureAnimT / 1.0);
    player.x = player.x + (b.x - player.x) * k * 0.05;
    player.y = player.y + ((b.y + 20) - player.y) * k * 0.05;
    if (k >= 1) {
      b.hasCaptured = true;
      capturedShip = b;
      b.state = 'returning'; b.entryT = 0; b.entryDur = 1.4;
      b.side = (Math.random() < 0.5) ? 'left' : 'right';
      tractorBeam = null;
      lives -= 1; player.alive = false;
      if (lives < 0) pendingGameover = 1.5;
      else pendingRespawn = 1.5;
    }
  }
  if (!tractorBeam.captured && tractorBeam.time > 5) {
    tractorBeam = null;
    b.state = 'returning'; b.entryT = 0; b.entryDur = 1.4;
    b.side = (Math.random() < 0.5) ? 'left' : 'right';
  }
}

function hitPlayer(x, y, r) {
  const pw = player.dual ? player.w + 28 : player.w;
  return Math.abs(x - player.x) < pw / 2 + r - 2 && Math.abs(y - player.y) < player.h / 2 + r - 2;
}

function enemyFire(e) {
  const dx = player.x - e.x, dy = player.y - e.y;
  const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
  const spd = enemyBulletSpeed();
  enemyBullets.push({ x: e.x, y: e.y + 8, dx: dx / d * spd, dy: dy / d * spd });
  sfx.enemyFire();
}

function playerHit() {
  combo = 0; comboTimer = 0;
  stageDamaged = true;
  if (hasShield) {
    hasShield = false; respawnInvuln = 1.0;
    spawnExplosion(player.x, player.y, '#66ddff', 18);
    shake = 6;
    sfx.shield();
    return;
  }
  if (player.dual) {
    player.dual = false;
    spawnExplosion(player.x + 14, player.y, '#88ddff', 18);
    shake = 6;
    sfx.playerHit();
    respawnInvuln = 1.5;
    return;
  }
  player.alive = false;
  spawnExplosion(player.x, player.y, '#88ddff', 30);
  shake = 10;
  sfx.playerHit();
  lives -= 1;
  if (lives < 0) pendingGameover = 1.2;
  else pendingRespawn = 1.2;
}

function spawnExplosion(x, y, color, n = 16) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 1 + Math.random() * 3.5;
    particles.push({ x, y, dx: Math.cos(a) * s, dy: Math.sin(a) * s, life: 0.5 + Math.random() * 0.4, color });
  }
}

// ===== 繪製 =====
function render() {
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (shake > 0.5) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  const starDim = (state === 'start') ? '#888' : chapterCfg().star;
  for (const s of stars) { ctx.fillStyle = s.s > 1 ? '#fff' : starDim; ctx.fillRect(s.x | 0, s.y | 0, s.s, s.s); }

  // Slow-mo 視覺
  if (powerupTimers.slow > 0) {
    ctx.fillStyle = 'rgba(80, 80, 120, 0.18)';
    ctx.fillRect(0, 0, W, H);
  }

  if (state === 'start') { drawTitle(); drawHud(); ctx.restore(); return; }

  for (const e of enemies) {
    if (!e.alive) continue;
    if (e.state === 'entering' && e.entryT < 0) continue;
    if (e.state === 'challenge' && e.challengeT < 0) continue;
    drawEnemy(e);
  }

  if (tractorBeam) drawTractorBeam();

  if (boss && boss.alive) drawBoss();
  if (bossLaser) drawBossLaser();

  if (player.alive) {
    const blink = respawnInvuln > 0 && (Math.floor(respawnInvuln * 12) % 2 === 0);
    if (!blink) {
      drawShip(player.x, player.y);
      if (player.dual) drawShip(player.x + 28, player.y);
      if (hasShield) drawShield(player.x, player.y, player.dual);
      // 蓄力環
      if (chargeKey && chargeHoldTime > 0.05) {
        const level = Math.min(1, chargeHoldTime / CHARGE_FULL_TIME);
        const r = 18 + level * 14;
        const cx = player.dual ? player.x + 14 : player.x;
        const ready = chargeHoldTime >= CHARGE_MIN_TIME;
        ctx.strokeStyle = ready ? (level >= 1 ? '#ffffff' : '#aaeeff') : '#555';
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.6 + Math.sin(performance.now() / 50) * 0.3;
        ctx.beginPath();
        ctx.arc(cx, player.y, r, 0, Math.PI * 2 * level);
        ctx.stroke();
        ctx.globalAlpha = 1;
        if (level >= 1) {
          // 滿了：閃白光點
          ctx.fillStyle = '#fff';
          for (let k = 0; k < 6; k++) {
            const a = performance.now() / 200 + k * Math.PI / 3;
            ctx.fillRect(cx + Math.cos(a) * r - 1, player.y + Math.sin(a) * r - 1, 2, 2);
          }
        }
      }
    }
  }

  if (rescueAnim) drawShip(rescueAnim.x, rescueAnim.y);

  // 道具
  for (const p of powerups) drawPowerup(p);

  // 玩家子彈
  for (const b of bullets) {
    if (b.charged) {
      // 發光光暈
      const sz = b.size || 16;
      const grd = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, sz);
      grd.addColorStop(0, '#ffffff');
      grd.addColorStop(0.4, '#aaeeff');
      grd.addColorStop(1, 'rgba(120, 200, 255, 0)');
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(b.x, b.y, sz, 0, Math.PI * 2);
      ctx.fill();
      // 核心光柱
      ctx.fillStyle = '#fff';
      ctx.fillRect(b.x - sz / 4, b.y - 22, sz / 2, 44);
    } else {
      ctx.fillStyle = '#fff';
      ctx.fillRect(b.x - 1, b.y - 6, 2, 10);
    }
  }

  // 敵彈
  ctx.fillStyle = '#ff66aa';
  for (const b of enemyBullets) ctx.fillRect(b.x - 2, b.y - 2, 4, 4);
  // Boss 彈：較大
  for (const b of bossBullets) {
    if (b.mine) {
      ctx.fillStyle = '#ffcc33';
      ctx.beginPath(); ctx.arc(b.x, b.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ff5522'; ctx.lineWidth = 2;
      ctx.globalAlpha = 0.5 + Math.sin(performance.now() / 100) * 0.4;
      ctx.beginPath(); ctx.arc(b.x, b.y, 11, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = '#ff8855';
      ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 粒子
  for (const p of particles) {
    ctx.fillStyle = p.color;
    ctx.globalAlpha = Math.max(0, p.life * 2);
    ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
  }
  ctx.globalAlpha = 1;

  // Combo popups
  ctx.textAlign = 'center';
  ctx.font = 'bold 13px "Courier New"';
  for (const p of comboPopups) {
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillStyle = '#ffff66';
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;

  drawHud();

  if (state === 'wavecleared') drawStageResult();
  else if (state === 'challenge') {
    ctx.fillStyle = '#ffaa44'; ctx.font = 'bold 16px "Courier New"'; ctx.textAlign = 'center';
    ctx.fillText(`★ CHALLENGE STAGE ★`, W / 2, 90);
    ctx.fillStyle = '#fff'; ctx.font = '12px "Courier New"';
    ctx.fillText(`HITS  ${challengeHits} / ${challengeTotal}`, W / 2, 110);
  } else if (state === 'onslaught' && onslaught) {
    const o = onslaught;
    ctx.fillStyle = '#ff66cc'; ctx.font = 'bold 16px "Courier New"'; ctx.textAlign = 'center';
    ctx.fillText('◆ ONSLAUGHT ◆', W / 2, 90);
    const bw = 220, bx = (W - bw) / 2;
    ctx.fillStyle = '#333'; ctx.fillRect(bx, 100, bw, 6);
    ctx.fillStyle = '#ff66cc'; ctx.fillRect(bx, 100, bw * Math.min(1, o.t / o.dur), 6);
    ctx.fillStyle = '#fff'; ctx.font = '12px "Courier New"';
    ctx.fillText('剩 ' + Math.max(0, o.dur - o.t).toFixed(1) + ' 秒　擊落 ' + o.kills, W / 2, 122);
  } else if (state === 'tally') {
    const perfect = challengeHits === challengeTotal;
    ctx.fillStyle = perfect ? '#ffff66' : '#aaffaa';
    ctx.font = 'bold 22px "Courier New"'; ctx.textAlign = 'center';
    ctx.fillText(`HITS:  ${challengeHits} / ${challengeTotal}`, W / 2, H / 2 - 30);
    if (perfect) {
      ctx.fillStyle = '#ffaa44'; ctx.font = 'bold 18px "Courier New"';
      ctx.fillText('PERFECT!  +10000', W / 2, H / 2 + 10);
    } else {
      ctx.fillStyle = '#fff'; ctx.font = 'bold 18px "Courier New"';
      ctx.fillText(`BONUS  +${challengeHits * 100}`, W / 2, H / 2 + 10);
    }
  } else if (state === 'gameover') {
    drawGameOver();
  } else if (state === 'boss') {
    drawBossHpBar();
  }

  if (stageBanner.timer > 0) drawStageBanner();
  if (bombFlash > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.75, bombFlash)})`;
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }
  ctx.restore();
  if (paused) drawPauseOverlay();
}

function drawStageBanner() {
  const a = Math.min(1, stageBanner.timer / 0.4);
  ctx.globalAlpha = a;
  ctx.fillStyle = stageBanner.color;
  ctx.font = 'bold 30px "Courier New"'; ctx.textAlign = 'center';
  ctx.fillText(stageBanner.text, W / 2, H / 2 - 50);
  if (stageBanner.sub) {
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px "Courier New"';
    ctx.fillText(stageBanner.sub, W / 2, H / 2 - 24);
  }
  ctx.globalAlpha = 1;
}

function drawPauseOverlay() {
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffe23a'; ctx.font = 'bold 32px "Courier New"'; ctx.textAlign = 'center';
  ctx.fillText('PAUSED', W / 2, H / 2 - 10);
  ctx.fillStyle = '#aaa'; ctx.font = '13px "Courier New"';
  ctx.fillText(PAUSE_HINT, W / 2, H / 2 + 20);
}


function drawShip(x, y) {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(x, y - 12);
  ctx.lineTo(x - 12, y + 8); ctx.lineTo(x - 4, y + 8);
  ctx.lineTo(x - 4, y + 4);  ctx.lineTo(x + 4, y + 4);
  ctx.lineTo(x + 4, y + 8);  ctx.lineTo(x + 12, y + 8);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#3070ff';
  ctx.fillRect(x - 12, y + 4, 24, 4);
  ctx.fillRect(x - 2, y - 12, 4, 12);
}

function drawShield(x, y, dual) {
  ctx.strokeStyle = '#66ddff';
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.7 + Math.sin(performance.now() / 100) * 0.2;
  ctx.beginPath();
  const r = dual ? 32 : 22;
  const cx = dual ? x + 14 : x;
  ctx.arc(cx, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawCapturedShipIcon(x, y) {
  ctx.fillStyle = '#aaa';
  ctx.beginPath(); ctx.moveTo(x, y - 7);
  ctx.lineTo(x - 7, y + 4); ctx.lineTo(x + 7, y + 4);
  ctx.closePath(); ctx.fill();
}

function drawEnemy(e) {
  const flip = Math.sin(e.wobble) > 0 ? 1 : -1;
  ctx.save();
  ctx.translate(e.x, e.y);
  if (e.state === 'attacking') ctx.rotate(e.attackSide * Math.sin(e.attackT * Math.PI) * 0.3);
  if (e.small) ctx.scale(0.72, 0.72);
  if (e.kami) {                                    // 自爆兵：紅色脈動外圈
    ctx.globalAlpha = 0.45 + Math.sin(performance.now() / 90) * 0.3;
    ctx.strokeStyle = '#ff4422'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = e.color;
  if (e.type === 'boss') {
    ctx.fillRect(-12, -8, 24, 14);
    ctx.fillStyle = e.accent;
    ctx.fillRect(-10, -10, 6, 4); ctx.fillRect(4, -10, 6, 4);
    ctx.fillStyle = '#fff';
    ctx.fillRect(-6, -4, 4, 4); ctx.fillRect(2, -4, 4, 4);
    ctx.fillStyle = e.color;
    ctx.fillRect(-14, 0, 4 * flip, 8); ctx.fillRect(10, 0, 4 * flip, 8);
  } else if (e.type === 'flagger') {
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(-10, 2); ctx.lineTo(-6, 8);
    ctx.lineTo(6, 8); ctx.lineTo(10, 2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = e.accent;
    ctx.fillRect(-3, -2, 2, 4); ctx.fillRect(1, -2, 2, 4);
    ctx.fillStyle = e.color;
    ctx.fillRect(-12, 2, 4 * flip, 6); ctx.fillRect(8, 2, 4 * flip, 6);
  } else {
    ctx.fillRect(-8, -6, 16, 12);
    ctx.fillStyle = '#000';
    ctx.fillRect(-8, -2, 16, 2); ctx.fillRect(-8, 2, 16, 2);
    ctx.fillStyle = e.accent;
    ctx.fillRect(-4, -4, 2, 2); ctx.fillRect(2, -4, 2, 2);
    ctx.fillStyle = '#ddffff';
    ctx.globalAlpha = 0.7;
    ctx.fillRect(-12, -2, 4 * flip, 6); ctx.fillRect(8, -2, 4 * flip, 6);
    ctx.globalAlpha = 1;
  }
  if (e.armor > 0) {                               // 護盾兵：頭頂一道弧（正面擋一般子彈）
    ctx.strokeStyle = '#cfe8ff'; ctx.lineWidth = 2;
    ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(0, 2, 15, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (e.sniper) {                                  // 狙擊兵：頭上準心
    ctx.fillStyle = '#ff5566';
    ctx.fillRect(-1, -17, 2, 6);
    ctx.fillRect(-4, -13, 8, 1);
  }
  if (e.hasCaptured) drawCapturedShipIcon(0, 18);
  ctx.restore();
}

function bossPal() { return chapterCfg().pal.boss; }   // [身體色, 眼睛/觸角色]

function drawBoss() {
  const flash = boss.hitFlash > 0;
  const pal = bossPal(), body = pal[0], acc = pal[1];
  ctx.save();
  ctx.translate(boss.x, boss.y);
  // 大蜜蜂身體
  ctx.fillStyle = flash ? '#fff' : body;
  ctx.fillRect(-40, -20, 80, 40);
  // 條紋
  ctx.fillStyle = flash ? '#fff' : '#000';
  ctx.fillRect(-40, -10, 80, 4);
  ctx.fillRect(-40, 0, 80, 4);
  ctx.fillRect(-40, 10, 80, 4);
  // 眼睛
  ctx.fillStyle = flash ? '#000' : acc;
  ctx.fillRect(-20, -14, 8, 6); ctx.fillRect(12, -14, 8, 6);
  ctx.fillStyle = flash ? body : '#fff';
  ctx.fillRect(-17, -12, 3, 3); ctx.fillRect(15, -12, 3, 3);
  // 翅膀
  const wing = Math.sin(boss.wobble * 4) > 0 ? 1 : -1;
  ctx.fillStyle = '#ddffff';
  ctx.globalAlpha = 0.6;
  ctx.fillRect(-50, -8, 12 * wing, 16);
  ctx.fillRect(38, -8, 12 * wing, 16);
  ctx.globalAlpha = 1;
  // 觸角
  ctx.strokeStyle = flash ? body : acc;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-8, -20); ctx.lineTo(-14, -30);
  ctx.moveTo(8, -20);  ctx.lineTo(14, -30);
  ctx.stroke();
  ctx.fillStyle = acc;
  ctx.beginPath(); ctx.arc(-14, -30, 3, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(14, -30, 3, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawBossLaser() {
  const L = bossLaser;
  if (!L) return;
  const y0 = boss ? boss.y + 20 : 200;
  if (L.warn > 0) {
    ctx.globalAlpha = 0.35 + Math.sin(performance.now() / 60) * 0.25;
    ctx.strokeStyle = '#ff4466'; ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath(); ctx.moveTo(L.x, y0); ctx.lineTo(L.x, H); ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  } else if (L.fire > 0) {
    const w = 34 * Math.min(1, L.fire / 0.25);
    const grd = ctx.createLinearGradient(L.x - w / 2, 0, L.x + w / 2, 0);
    grd.addColorStop(0, 'rgba(255, 60, 110, 0)');
    grd.addColorStop(0.5, '#ffffff');
    grd.addColorStop(1, 'rgba(255, 60, 110, 0)');
    ctx.fillStyle = grd;
    ctx.fillRect(L.x - w / 2, y0, w, H - y0);
  }
}

// 過關結算（Galaga 經典的命中率 + 無傷加成）
function drawStageResult() {
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffff66'; ctx.font = 'bold 28px "Courier New"';
  ctx.fillText('STAGE ' + stage + ' CLEAR', W / 2, H / 2 - 40);
  const r = stageResult;
  if (!r) return;
  ctx.fillStyle = '#fff'; ctx.font = 'bold 14px "Courier New"';
  ctx.fillText('命中率  ' + Math.round(r.acc * 100) + '%   (' + r.hit + '/' + r.fired + ')', W / 2, H / 2 - 6);
  ctx.fillStyle = '#aad8ff'; ctx.font = '12px "Courier New"';
  ctx.fillText('用時  ' + r.time.toFixed(1) + ' 秒', W / 2, H / 2 + 14);
  if (r.perfect) {
    ctx.globalAlpha = 0.6 + Math.sin(performance.now() / 130) * 0.4;
    ctx.fillStyle = '#ffaa44'; ctx.font = 'bold 18px "Courier New"';
    ctx.fillText('★ NO DAMAGE ★', W / 2, H / 2 + 44);
    ctx.globalAlpha = 1;
  }
  if (r.bonus > 0) {
    ctx.fillStyle = '#66ff99'; ctx.font = 'bold 15px "Courier New"';
    ctx.fillText('BONUS +' + Math.round(r.bonus * diffCfg().scoreMult), W / 2, H / 2 + 68);
  }
}

function drawBossHpBar() {
  // y=50 會壓到右上角的命數圖示（x 340~456）和 combo 計時條（y≈60）。
  // 移到 76：上面讓開 combo，下面讓開道具計時器（見 drawHud 的 py 起點）。
  const x = 40, y = 76, w = W - 80, h = 8;
  ctx.fillStyle = '#400'; ctx.fillRect(x, y, w, h);
  const pct = Math.max(0, boss.hp / boss.maxHp);
  const grd = ctx.createLinearGradient(x, y, x + w, y);
  grd.addColorStop(0, bossPal()[0]); grd.addColorStop(1, bossPal()[1]);
  ctx.fillStyle = grd;
  ctx.fillRect(x, y, w * pct, h);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
}

function drawTractorBeam() {
  const b = tractorBeam.boss; const len = tractorBeam.beamLen;
  if (len > 0) {
    const grd = ctx.createLinearGradient(b.x, b.y, b.x, b.y + len);
    grd.addColorStop(0, 'rgba(150, 220, 255, 0.6)');
    grd.addColorStop(1, 'rgba(150, 220, 255, 0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.moveTo(b.x - 6, b.y + 8); ctx.lineTo(b.x + 6, b.y + 8);
    ctx.lineTo(b.x + 30, b.y + 8 + len); ctx.lineTo(b.x - 30, b.y + 8 + len);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(200, 240, 255, 0.5)';
    ctx.lineWidth = 1;
    const wob = (performance.now() / 80) % 20;
    for (let i = 0; i < 4; i++) {
      const yy = b.y + 8 + ((i * 20 + wob) % len);
      const wx = 6 + (yy - b.y - 8) / len * 24;
      ctx.beginPath(); ctx.moveTo(b.x - wx, yy); ctx.lineTo(b.x + wx, yy); ctx.stroke();
    }
  }
}

function drawPowerup(p) {
  const t = POWERUP_TYPES[p.type];
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.fillStyle = t.color;
  ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 12px "Courier New"';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(t.label, 0, 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

function drawHud() {
  ctx.fillStyle = '#fff'; ctx.font = 'bold 14px "Courier New"';
  ctx.textAlign = 'left';
  ctx.fillText('SCORE  ' + String(score).padStart(6, '0'), 10, 20);
  ctx.textAlign = 'right';
  ctx.fillText('HI ' + String(hiScore).padStart(6, '0'), W - 10, 20);

  // Stage 標籤
  ctx.textAlign = 'left';
  let stageLabel = 'STAGE ' + stage, stageColor = '#88ddff';
  if (isBossStage(stage))      { stageLabel = '☠ BOSS  ' + stage; stageColor = '#ff5577'; }
  else if (isChallengeStage(stage)) { stageLabel = '★ STAGE ' + stage; stageColor = '#ffaa44'; }
  else if (isOnslaughtStage(stage)) { stageLabel = '◆ STAGE ' + stage; stageColor = '#ff66cc'; }
  ctx.fillStyle = stageColor;
  ctx.fillText(stageLabel, 10, 38);

  // Combo
  if (combo >= 2) {
    ctx.fillStyle = combo >= 6 ? '#ff8855' : '#ffff66';
    ctx.font = 'bold 13px "Courier New"';
    ctx.fillText(`COMBO ×${combo}`, 10, 56);
    // combo bar
    const w = 100, h = 3;
    ctx.fillStyle = '#444'; ctx.fillRect(10, 60, w, h);
    ctx.fillStyle = combo >= 6 ? '#ff8855' : '#ffff66';
    ctx.fillRect(10, 60, w * Math.max(0, comboTimer / COMBO_DECAY), h);
  }

  // Lives
  ctx.textAlign = 'right';
  ctx.fillStyle = '#aad8ff'; ctx.font = 'bold 14px "Courier New"';
  ctx.fillText('LIVES', W - 10, 38);
  const shownLives = Math.min(lives, 6);
  for (let i = 0; i < shownLives; i++) drawShipIcon(W - 30 - i * 22, 50);
  if (lives > 6) { ctx.fillStyle = '#fff'; ctx.font = 'bold 11px "Courier New"'; ctx.fillText(`×${lives}`, W - 10, 66); }

  // 道具計時器
  let py = (state === 'boss' && boss && boss.alive) ? 100 : 72;   // Boss 血條在 76~84，讓開
  if (powerupTimers.spread > 0) { drawPowerupTimer('P', '#ff66aa', powerupTimers.spread, POWERUP_TYPES.spread.duration, py); py += 18; }
  if (powerupTimers.slow > 0)   { drawPowerupTimer('T', '#ffff44', powerupTimers.slow,   POWERUP_TYPES.slow.duration,   py); py += 18; }
  if (powerupTimers.rapid > 0)  { drawPowerupTimer('R', '#66ff66', powerupTimers.rapid,  POWERUP_TYPES.rapid.duration,  py); py += 18; }
  if (hasShield) {
    ctx.textAlign = 'right'; ctx.fillStyle = '#66ddff';
    ctx.font = 'bold 11px "Courier New"';
    ctx.fillText('S SHIELD READY', W - 10, py);
  }

  // 音樂指示 + 難度
  ctx.textAlign = 'left';
  if (state !== 'start') {
    const ch = chapterCfg();
    ctx.fillStyle = ch.ui; ctx.font = 'bold 11px "Courier New"';
    ctx.fillText('CH.' + (chapterIdx() + 1) + '  ' + ch.zh + ' ' + ch.name, 10, H - 36);
  }
  ctx.fillStyle = diffCfg().color;
  ctx.font = '11px "Courier New"';
  ctx.fillText(diffCfg().label, 10, H - 22);
  if (shotsFired > 0 && state !== 'start') {
    ctx.textAlign = 'right'; ctx.fillStyle = '#8899aa';
    ctx.font = '11px "Courier New"';
    ctx.fillText('ACC ' + Math.round(accuracy() * 100) + '%', W - 10, H - 8);
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = music.enabled ? '#aad8ff' : '#555';
  ctx.fillText(music.enabled ? `♪ ${music.patternKey.toUpperCase()}` : '♪ OFF', 10, H - 8);
  if (player.dual) {
    ctx.fillStyle = '#ffff66'; ctx.textAlign = 'center';
    ctx.font = 'bold 11px "Courier New"';
    ctx.fillText('★ DUAL FIGHTER ★', W / 2, H - 8);
  }
}

function drawPowerupTimer(label, color, t, total, py) {
  ctx.textAlign = 'right';
  ctx.fillStyle = color; ctx.font = 'bold 11px "Courier New"';
  ctx.fillText(`${label} ${t.toFixed(1)}s`, W - 10, py);
  const w = 60, h = 2;
  ctx.fillStyle = '#444'; ctx.fillRect(W - 70, py + 2, w, h);
  ctx.fillStyle = color; ctx.fillRect(W - 70, py + 2, w * (t / total), h);
}

function drawShipIcon(x, y) {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(x, y - 6); ctx.lineTo(x - 6, y + 4); ctx.lineTo(x + 6, y + 4);
  ctx.closePath(); ctx.fill();
}


// 標題畫面的個人紀錄列（各難度分開存）
function drawBestLine(y) {
  ctx.textAlign = 'center';
  ctx.fillStyle = '#4a5a6a'; ctx.font = '9px "Courier New"';
  ctx.fillText(APP_VERSION, W / 2, y - 13);
  ctx.font = 'bold 11px "Courier New"';
  ctx.fillStyle = '#ffd86b';
  ctx.fillText('最佳 ' + hiScore + '（' + diffCfg().zh + '）', W / 2, y);
  ctx.fillStyle = '#7fa8c9'; ctx.font = '10px "Courier New"';
  const acc = stats.bestAcc > 0 ? Math.round(stats.bestAcc * 100) + '%' : '—';
  ctx.fillText('最遠 STAGE ' + (stats.maxStage || 1) + '　最佳命中 ' + acc +
               '　Boss ' + stats.bossKills + '　遊玩 ' + stats.plays, W / 2, y + 15);
}


// ===== 主迴圈 =====
function loop(t) {
  if (needFit) { needFit = false; fitCanvas(); }
  const dt = Math.min(0.05, (t - lastTime) / 1000 || 0);
  lastTime = t;
  update(dt);
  render();
  afterFrame();
  requestAnimationFrame(loop);
}
// 平台層（index.html／mobile.html 的 inline script）寫在 game.js 後面；要等整頁解析完才開迴圈。
// 一載入就開的話，第一格可能在平台層還沒定義 layoutCanvas 等 hook 時就跑 → 丟錯 → loop 沒排到下一格 → 整個卡住
// （2026-10-24 線上實測：手機版開 10 次卡 1 次，網路慢時幾乎每次都卡）
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(loop));
else requestAnimationFrame(loop);

// PWA：離線快取（需 https 或 localhost，LAN http 下自動跳過）
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // updateViaCache:'none' 不能省 —— 少了它，sw.js 自己會被瀏覽器快取，
  // 新版 service worker 永遠裝不上，玩家會一直被舊版服務
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) location.reload();
        });
      });
    })
    .catch(() => {});
}
