'use strict';
// 小蜜蜂 —— 遊戲本體（桌機 index.html 與手機 mobile.html 共用）
//
// ===== 平台契約 =====
// 兩個 HTML 都是 <script src="game.js?v=N"></script> 之後接一段自己的 inline script，
// 必須提供下列 hook（smoke_test 的平台契約閘門會擋：缺一個不行、
// 定義了與本檔同名的函式也不行 —— 後載入的 script 會靜默蓋掉本檔的版本）：
//   movePlayer(step)   輸入層：把鍵盤/滑鼠/觸控轉成 player.x 的變化
//   layoutCanvas()     決定 canvas 的 CSS 尺寸；下方要放按鈕就設 viewPad.bottom（CSS px）
//   afterFrame()       每幀畫完之後（手機用來更新 CHARGE 鈕的 DOM）
//   drawTitle()        標題畫面（叫 paintTitle，只給操作提示的字）
//   drawGameOver()     結束畫面（叫 paintOver）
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
const GONE = 1e5;                 // 把 y 設成這個＝已經用掉的子彈、道具，下一輪會被清走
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
  { name: 'HIVE', tip: '', zh: '蜂巢', star: '#8899aa', ui: '#ffe23a', form: 'classic', rows: 3,
    pal: { boss: ['#ff3060', '#ffaa44'], flagger: ['#ff85b2', '#ffd0e0'], bee: ['#ffe23a', '#ffffff'] },
    dives: ['swoop'], variants: [] },
  { name: 'SWARM', tip: '有的打掉會變兩隻', zh: '蜂群', star: '#88aa88', ui: '#9dff6a', form: 'wedge', rows: 4,
    pal: { boss: ['#ff6b2b', '#ffd08a'], flagger: ['#ffc247', '#fff0c0'], bee: ['#b6ff5c', '#ffffff'] },
    dives: ['swoop', 'zigzag'], variants: ['split'] },
  { name: 'IRONGUARD', tip: '前排帶盾，要打兩下', zh: '鐵衛', star: '#8899cc', ui: '#9fd8ff', form: 'wall', rows: 4,
    pal: { boss: ['#5b6bff', '#c8d0ff'], flagger: ['#3fd0b8', '#c8fff0'], bee: ['#6fd8ff', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop'], variants: ['split', 'shield'] },
  { name: 'HORNET', tip: '會追人；紅圈的會爆', zh: '黃蜂', star: '#bb9977', ui: '#ff8a3d', form: 'arrow', rows: 5,
    pal: { boss: ['#ff2f6d', '#ffb0c8'], flagger: ['#ff8a3d', '#ffd8b0'], bee: ['#ffe066', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase'], variants: ['split', 'shield', 'kami'] },
  { name: 'QUEENSGATE', tip: '有準心的會放冷槍', zh: '蜂后禁區', star: '#cc88aa', ui: '#ff6fae', form: 'twin', rows: 5,
    pal: { boss: ['#c44bff', '#e8c0ff'], flagger: ['#ff6fae', '#ffd0e4'], bee: ['#66e0d0', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase', 'flank'], variants: ['split', 'shield', 'kami', 'sniper'] },
  { name: 'OMEGA', tip: '全部一起來', zh: '終焉', star: '#cc7788', ui: '#ff4444', form: 'omega', rows: 5,
    pal: { boss: ['#ff2020', '#ffcc66'], flagger: ['#ff7a00', '#ffd28a'], bee: ['#ffee55', '#ffffff'] },
    dives: ['swoop', 'zigzag', 'loop', 'chase', 'flank'], variants: ['split', 'shield', 'kami', 'sniper'] },
];
const STATS_KEY = 'bee_stats';
const APP_VERSION = 'v8';   // 與 sw.js 的 CACHE 版本同步；標題畫面會顯示，
                             // 「玩家說還是舊版」才有辦法判斷是哪一層卡住

const POWERUP_TYPES = {
  spread: { color: '#ff66aa', label: '散', desc: '散射',     duration: 12 },
  rapid:  { color: '#66ff66', label: '快', desc: '連射',     duration: 8 },
  homing: { color: '#b18cff', label: '追', desc: '追蹤飛彈', duration: 10 },
  drone:  { color: '#5ff0c0', label: '伴', desc: '僚機',     duration: 14 },
  slow:   { color: '#ffe14a', label: '慢', desc: '慢動作',   duration: 6 },
  shield: { color: '#66ddff', label: '盾', desc: '護盾',     duration: 0 },
  bomb:   { color: '#ff8c1a', label: '炸', desc: '炸彈',     duration: 0 },
  life:   { color: '#ff6688', label: '♥',  desc: '多一條命', duration: 0 },
};

const CHALLENGE_PATTERNS = [
  (i, t) => ({ x: -40 + (W + 80) * t, y: 120 + i * 20 - Math.sin(t * Math.PI) * 30 }),
  (i, t) => {
    const side = i < 4 ? -1 : 1; const k = i < 4 ? i : 7 - i;
    return { x: W / 2 + side * (40 + k * 30), y: VY - 30 + t * (VH + 60) + Math.sin(t * Math.PI * 2) * 20 };
  },
  (i, t) => {
    const a = t * Math.PI * 2 + i * 0.4;
    const cx = -40 + (W + 80) * t;
    return { x: cx + Math.cos(a) * 60, y: 200 + Math.sin(a) * 60 + i * 8 };
  },
  (i, t) => ({ x: W * (i % 2 === 0 ? t : 1 - t), y: 100 + i * 25 + Math.sin(t * Math.PI * 4) * 30 }),
  (i, t) => {
    const r = 100 - t * 80; const a = t * Math.PI * 6 + i * 0.8;
    return { x: W / 2 + Math.cos(a) * r, y: VY - 30 + t * (VH + 60) };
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
// 遊戲場固定 W×H。畫面比 3:4 長（手機直立）或寬（電腦）時不留黑邊，多出來的地方一樣畫天空：
// (VX, VY)＝看得到的左上角、VW×VH＝看得到的大小、VB＝下方按鈕上緣，都是遊戲座標（VX、VY 是負的＝場外）
let VX = 0, VY = 0, VW = W, VH = H, VB = H;
const viewPad = { bottom: 0, touch: false };
function fitCanvas() {
  layoutCanvas();
  const cssW = cv.clientWidth || W, cssH = cv.clientHeight || H;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const pw = Math.max(1, Math.round(cssW * dpr)), ph = Math.max(1, Math.round(cssH * dpr));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const s = Math.min(cssW / W, (cssH - viewPad.bottom) / H);
  VW = cssW / s; VH = cssH / s;
  VX = (W - VW) / 2;
  VY = -(VH - H - viewPad.bottom / s) * 0.62;      // 上下多出來的：六成給上面（分數放那裡）、四成給下面（手指不會蓋住飛機）
  VB = VY + VH - viewPad.bottom / s;
  ctx.setTransform(pw / VW, 0, 0, ph / VH, -VX * pw / VW, -VY * ph / VH);
  ctx.imageSmoothingEnabled = false;
}
// 畫面上的點（CSS px）→ 遊戲座標
function toGame(cx, cy) {
  const r = cv.getBoundingClientRect();
  return { x: VX + (cx - r.left) / r.width * VW, y: VY + (cy - r.top) / r.height * VH };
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
const noTimers = () => ({ spread: 0, slow: 0, rapid: 0, homing: 0, drone: 0 });
let powerupTimers = noTimers();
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
let missiles = [];                        // 追蹤飛彈
let grazeCount = 0;                       // 擦彈
let gim = null;                           // 場地機關（每章第 2 關）
let slowmo = 0;                           // 慢動作的餘韻（打倒頭目、自己爆炸的那一下）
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
const MODES = [{ key: 'story', zh: '闖關' }, { key: 'rush', zh: '頭目連戰', desc: '六隻頭目接著打，比誰快' }];
let mode = 'story';
let rushTime = 0, rushKills = 0, rushWin = false, rushRecord = false;
// 闖關可以從打到過的任何一章開始，不用每次都從頭
let startCh = 0;
const maxCh = () => Math.min(CHAPTERS.length - 1, chapterIdx(Math.max(1, stats.maxStage)));
function setStartCh(i) { if (i >= 0 && i <= maxCh()) startCh = i; }
function setMode(k) { if (MODES.some(m => m.key === k)) mode = k; }
const rushKey = () => 'bee_rush_' + difficulty;
function bestRush() { const t = parseFloat(localStorage.getItem(rushKey())); return t > 0 ? `最快 ${t.toFixed(1)} 秒` : '還沒全破過'; }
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
function showBanner(text, sub, color, warn) { stageBanner = { text, sub, color, warn: !!warn, timer: 1.8 }; }
function addScore(n) {
  score += n;
  while (score >= nextLifeScore) {
    nextLifeScore += EXTRA_LIFE_EVERY;
    lives += 1;
    sfx.oneUp();
    comboPopups.push({ x: player.x, y: player.y - 40, text: '多一條命！', life: 1.5, big: true, color: '#ff9ab0' });
  }
}

for (let i = 0; i < 120; i++) {   // 三層：遠的小又慢
  const far = i % 3;
  stars.push({ x: Math.random(), y: Math.random(), s: .7 + far * .5 + Math.random() * .4, v: (.25 + far * .4) * (.8 + Math.random() * .4) });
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
// 聲音走兩條：音效、音樂；最後過一個壓縮器，同時很多聲音也不會破
let bus = null;
function sndBus() {
  const a = audio();
  if (!a || !a.createGain || !a.createBuffer) return null;
  if (bus && bus.a === a) return bus;
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 6;
  comp.connect(a.destination);
  const mk = v => { const g = a.createGain(); g.gain.value = v; g.connect(comp); return g; };
  const fx = mk(3.2), mus = mk(0.5);      // 音效要壓得過音樂，不然打中、被打都沒感覺
  // 一點回音，主旋律和亮晶晶的音效會用到
  const dl = a.createDelay(1), fb = a.createGain(), lp = a.createBiquadFilter();
  dl.delayTime.value = 0.21; fb.gain.value = 0.32; lp.type = 'lowpass'; lp.frequency.value = 2400;
  dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(comp);
  const nb = a.createBuffer(1, Math.floor(a.sampleRate * 0.8), a.sampleRate), d = nb.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return (bus = { a, fx, mus, echo: dl, nb });
}
// 一個音。o：type 波形、vol 音量、to 滑到哪個頻率、at 幾秒後、time 指定時間、atk 起音、lp 低通、echo 回音量、bus 走哪條
function tone(f, dur, o = {}) {
  const B = sndBus(); if (!B) return;
  const a = B.a, t = o.time !== undefined ? o.time : a.currentTime + (o.at || 0), osc = a.createOscillator(), g = a.createGain(), vol = o.vol || 0.06, atk = Math.min(dur * 0.5, o.atk || 0.004);
  osc.type = o.type || 'square';
  osc.frequency.setValueAtTime(f, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + dur);
  if (o.det) osc.detune.setValueAtTime(o.det, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let out = g;
  osc.connect(g);
  if (o.lp) { out = a.createBiquadFilter(); out.type = 'lowpass'; out.frequency.value = o.lp; g.connect(out); }
  out.connect(o.bus || B.fx);
  if (o.echo) { const e = a.createGain(); e.gain.value = o.echo; out.connect(e); e.connect(B.echo); }
  osc.start(t); osc.stop(t + dur + 0.03);
}
// 一團雜音：爆炸、打擊樂
function noise(dur, o = {}) {
  const B = sndBus(); if (!B) return;
  const a = B.a, t = o.time !== undefined ? o.time : a.currentTime + (o.at || 0), src = a.createBufferSource(), g = a.createGain(), flt = a.createBiquadFilter();
  src.buffer = B.nb; src.loop = true;
  flt.type = o.type || 'lowpass'; flt.Q.value = o.q || 0.8;
  flt.frequency.setValueAtTime(o.f || 1800, t);
  if (o.to) flt.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  g.gain.setValueAtTime(o.vol || 0.1, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(flt); flt.connect(g); g.connect(o.bus || B.fx);
  src.start(t, Math.random() * 0.3); src.stop(t + dur + 0.03);
}
function beep(freq, dur, type = 'square', vol = 0.06, slide = 0) { tone(freq, dur, { type, vol, to: slide ? Math.max(50, freq + slide) : 0 }); }
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const seq = (notes, step, o = {}) => notes.forEach((m, i) => { if (m) tone(mtof(m), o.len || step * 1.7, Object.assign({}, o, { at: (o.at || 0) + i * step })); });
// 同一種聲音太密會糊成一團：隔不到 gap 毫秒就跳過
const sfxLast = {};
function sfxGap(name, gap) { const n = performance.now(); if (n - (sfxLast[name] === undefined ? -1e9 : sfxLast[name]) < gap) return false; sfxLast[name] = n; return true; }
const sfx = {
  shoot:     () => { if (!sfxGap('shoot', 45)) return; tone(1180, 0.075, { vol: 0.03, to: 460, lp: 5200 }); tone(590, 0.05, { type: 'triangle', vol: 0.035, to: 300 }); },
  enemyHit:  () => { if (!sfxGap('hit', 35)) return; noise(0.2, { f: 3200, to: 260, vol: 0.2 }); tone(300, 0.13, { vol: 0.06, to: 80, lp: 2600 }); },
  enemyFire: () => { if (!sfxGap('efire', 70)) return; tone(560, 0.13, { type: 'triangle', vol: 0.035, to: 170 }); },
  playerHit: () => { noise(0.9, { f: 2400, to: 70, vol: 0.3 }); tone(330, 0.7, { type: 'sawtooth', vol: 0.075, to: 36, lp: 1500 }); tone(90, 0.6, { type: 'sine', vol: 0.2, to: 30 }); },
  cleared:   () => seq([72, 76, 79, 84, 79, 84, 88], 0.085, { vol: 0.035, echo: 0.35, lp: 5200 }),
  capture:   () => seq([69, 73, 76, 80, 83], 0.17, { type: 'triangle', vol: 0.08, echo: 0.4 }),
  rescue:    () => seq([76, 79, 84, 88, 91], 0.09, { vol: 0.045, echo: 0.4 }),
  bonus:     () => { if (!sfxGap('bonus', 40)) return; tone(1320, 0.14, { vol: 0.04, echo: 0.2 }); tone(1760, 0.16, { type: 'triangle', vol: 0.05, at: 0.05 }); },
  powerup:   () => seq([72, 79, 84, 91], 0.06, { vol: 0.045, echo: 0.35 }),
  shield:    () => { tone(700, 0.35, { type: 'sine', vol: 0.09, to: 1500, echo: 0.4 }); tone(1050, 0.3, { type: 'triangle', vol: 0.04, at: 0.06 }); },
  bossHit:   () => { if (!sfxGap('bhit', 55)) return; tone(210, 0.1, { vol: 0.05, to: 110, lp: 1800 }); noise(0.07, { type: 'bandpass', f: 2600, vol: 0.07 }); },
  bossDie:   () => { for (let i = 0; i < 9; i++) { noise(0.35, { f: 2200, to: 120, vol: 0.2, at: i * 0.12 }); tone(140 - i * 8, 0.3, { type: 'sawtooth', vol: 0.05, to: 40, at: i * 0.12, lp: 1200 }); } noise(1.6, { f: 1600, to: 50, vol: 0.34, at: 1.1 }); },
  combo:     () => { if (!sfxGap('combo', 30)) return; tone(mtof(76 + Math.min(12, combo)), 0.07, { vol: 0.03, lp: 5000 }); },
  oneUp:     () => seq([72, 76, 79, 84, 88, 91], 0.085, { vol: 0.05, echo: 0.4 }),
  bomb:      () => { noise(1.1, { f: 2600, to: 45, vol: 0.4 }); tone(120, 0.9, { type: 'sine', vol: 0.3, to: 28 }); },
  pause:     () => tone(520, 0.09, { type: 'triangle', vol: 0.06, to: 660 }),
  charged:   (k) => { tone(220 + k * 880, 0.28, { type: 'sawtooth', vol: 0.07, to: 1500, lp: 4200, echo: 0.25 }); noise(0.3, { f: 5200, to: 700, vol: 0.12 }); tone(110, 0.3, { type: 'sine', vol: 0.14, to: 60 }); },
  graze:     () => { if (!sfxGap('graze', 60)) return; tone(2300, 0.06, { type: 'triangle', vol: 0.03, to: 3000 }); },
  missile:   () => { if (!sfxGap('missile', 90)) return; noise(0.22, { type: 'bandpass', f: 900, to: 3200, vol: 0.07 }); },
  needle:    () => { if (!sfxGap('needle', 60)) return; noise(0.12, { type: 'highpass', f: 5200, vol: 0.09 }); tone(1500, 0.09, { type: 'sawtooth', vol: 0.025, to: 500 }); },
  clang:     () => { if (!sfxGap('clang', 60)) return; tone(1900, 0.11, { type: 'triangle', vol: 0.05, to: 1500 }); tone(2843, 0.08, { vol: 0.012 }); },
  splat:     () => { noise(0.25, { f: 900, to: 200, vol: 0.2 }); tone(240, 0.2, { type: 'sine', vol: 0.12, to: 90 }); },
  swoop:     () => { noise(0.6, { type: 'bandpass', f: 500, to: 1900, vol: 0.16 }); tone(160, 0.6, { type: 'sawtooth', vol: 0.05, to: 420, lp: 1300 }); },
  warn:      () => { for (let i = 0; i < 3; i++) { tone(440, 0.22, { type: 'sawtooth', vol: 0.06, at: i * 0.55, lp: 1800 }); tone(330, 0.22, { type: 'sawtooth', vol: 0.06, at: i * 0.55 + 0.25, lp: 1800 }); } },
};

// ===== 音樂 =====
// 每首四小節循環：ch＝四個和弦（根音、大小調）、lead＝主旋律（一小節 8 格，0＝休息）、drum＝鼓的熱鬧程度
const SONGS = {
  normal:    { bpm: 130, ch: [[45, 'm'], [41, 'M'], [48, 'M'], [43, 'M']], drum: 1,
    lead: [69, 0, 72, 76, 74, 72, 0, 69, 65, 0, 69, 72, 0, 72, 74, 72, 67, 0, 76, 0, 74, 72, 0, 67, 71, 0, 74, 79, 0, 77, 76, 74] },
  energetic: { bpm: 150, ch: [[38, 'm'], [46, 'M'], [48, 'M'], [45, 'm']], drum: 2,
    lead: [74, 0, 77, 81, 0, 79, 77, 74, 70, 0, 74, 77, 0, 79, 77, 74, 72, 0, 76, 79, 0, 84, 83, 79, 81, 79, 76, 72, 69, 0, 76, 0] },
  boss:      { bpm: 142, ch: [[40, 'm'], [40, 'm'], [36, 'M'], [47, 'M']], drum: 3,
    lead: [64, 0, 0, 63, 64, 0, 67, 0, 71, 0, 70, 0, 67, 0, 64, 0, 64, 0, 0, 67, 72, 0, 71, 0, 71, 0, 69, 0, 66, 0, 63, 0] },
  challenge: { bpm: 164, ch: [[48, 'M'], [43, 'M'], [45, 'm'], [41, 'M']], drum: 2,
    lead: [72, 76, 79, 84, 79, 76, 72, 0, 71, 74, 79, 83, 79, 74, 71, 0, 69, 72, 76, 81, 76, 72, 69, 0, 65, 69, 72, 77, 76, 74, 72, 71] },
};
const music = {
  enabled: localStorage.getItem('bee_music') !== '0', playing: false, step: 0, next: 0,
  patternKey: 'normal',
  start() { this.playing = true; this.step = 0; this.next = 0; },
  stop() { this.playing = false; },
  setPattern(key) { if (SONGS[key] && key !== this.patternKey) { this.patternKey = key; this.step = 0; } },
  toggle() { this.enabled = !this.enabled; try { localStorage.setItem('bee_music', this.enabled ? '1' : '0'); } catch (err) {} },
  tick() {   // 每一幀叫一次，把接下來 0.14 秒的音先排好（用音訊自己的時鐘，拍子才穩）
    if (!this.playing || !this.enabled) return;
    const B = sndBus(); if (!B) return;
    const S = SONGS[this.patternKey], sd = 60 / S.bpm / 4, now = B.a.currentTime;   // sd＝十六分音符
    if (this.next < now - 0.25 || this.next > now + 1) this.next = now + 0.06;       // 剛開始、或分頁睡著回來
    while (this.next < now + 0.14) { this.play(S, this.step, this.next, sd, B.mus); this.next += sd; this.step = (this.step + 1) % 64; }
  },
  play(S, step, t, sd, out) {
    const bar = step >> 4, q = step & 15, root = S.ch[bar][0], third = S.ch[bar][1] === 'm' ? 3 : 4, D = S.drum;
    // 低音：切分的八度跳
    if ([0, 3, 6, 8, 11, 14].includes(q)) tone(mtof(root - (q === 6 || q === 14 ? 0 : 12)), sd * 2.2, { type: 'sawtooth', vol: 0.15, lp: 620, time: t, bus: out });
    // 琶音：小小聲鋪底
    tone(mtof(root + 24 + [0, third, 7, 12][(q + bar) % 4]), sd * 1.3, { vol: 0.016, lp: 3200, time: t, bus: out, echo: 0.15 });
    // 主旋律
    if (q % 2 === 0) {
      const m = S.lead[bar * 8 + q / 2];
      if (m) { tone(mtof(m), sd * 2.6, { vol: 0.04, lp: 3600, time: t, bus: out, echo: 0.28 }); tone(mtof(m), sd * 2.4, { type: 'triangle', vol: 0.07, det: 7, time: t, bus: out }); }
    }
    // 鼓
    if (D >= 3 ? q % 4 === 0 : (q === 0 || q === 8 || (D === 2 && q === 10))) tone(150, 0.14, { type: 'sine', vol: 0.42, to: 40, time: t, bus: out });
    if (q === 4 || q === 12) { noise(0.13, { type: 'bandpass', f: 1900, q: 0.6, vol: 0.2, time: t, bus: out }); tone(190, 0.08, { type: 'triangle', vol: 0.1, to: 120, time: t, bus: out }); }
    if (D >= 2 || q % 2 === 0) noise(q % 4 === 2 ? 0.07 : 0.03, { type: 'highpass', f: 7500, vol: q % 4 === 2 ? 0.055 : 0.03, time: t, bus: out });
  },
};

// ===== 流程 =====
function startGame() {
  state = 'playing';
  stage = mode === 'rush' ? CHAPTER_LEN : Math.min(startCh, maxCh()) * CHAPTER_LEN + 1; score = 0; lives = diffCfg().startLives;
  rushTime = 0; rushKills = 0; rushWin = false; rushRecord = false; grazeCount = 0; slowmo = 0;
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
  powerupTimers = noTimers(); hasShield = false;
  chargeKey = false; chargeHoldTime = 0;
  shotsFired = 0; shotsHit = 0; perfectCount = 0;
  onslaught = null; bossLaser = null;
  if (mode !== 'rush' && stage > 1) { hasShield = true; powerupTimers.spread = POWERUP_TYPES.spread.duration; }   // 從後面的章節開始：帶一點裝備
  stats.plays += 1; saveStats();
  music.setPattern('normal');
  music.start();
  spawnStage();
}

// 下一關；頭目連戰＝直接跳到下一隻頭目，六隻打完就贏
function nextStage() {
  if (mode !== 'rush') { stage += 1; spawnStage(); return; }
  if (stage < CHAPTER_LEN * BOSSES.length) { stage += CHAPTER_LEN; lives += 1; spawnStage(); return; }   // 每打倒一隻補一條命
  rushWin = true;
  const best = parseFloat(localStorage.getItem(rushKey())) || 0;
  if (!best || rushTime < best) { rushRecord = true; try { localStorage.setItem(rushKey(), rushTime.toFixed(2)); } catch (err) {} }
  state = 'gameover'; stateTimer = 0; music.stop(); sfx.oneUp();
}
function isBossStage(s)      { return stageSlot(s) === CHAPTER_LEN; }
function isChallengeStage(s) { return stageSlot(s) === 3; }
function isOnslaughtStage(s) { return stageSlot(s) === 4 && chapterIdx(s) >= 1; }

function spawnStage() {
  stageFired = 0; stageHit = 0; stageDamaged = false; stageT = 0;
  stageResult = null;
  onslaught = null; bossLaser = null; gim = null; missiles = [];
  if (mode !== 'rush' && stage > stats.maxStage) { stats.maxStage = stage; saveStats(); }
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
  const slot = stageSlot(stage);
  if (slot === 2) startGim(CH_GIM[chapterIdx() % CH_GIM.length]);
  else if (slot === 1 && chapterLoop() > 0) startGim(CH_GIM[Math.floor(Math.random() * CH_GIM.length)]);   // 第二輪起，每章第 1 關也有
  if (slot === 1) showBanner('第 ' + (chapterIdx() + 1) + ' 章　' + ch.zh, ch.tip || '第 ' + stage + ' 關', ch.ui);
  else if (gim) showBanner('第 ' + stage + ' 關　' + gim.zh, GIMS[gim.kind].tip, ch.ui);
  else showBanner('第 ' + stage + ' 關', ch.zh, ch.ui);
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
  showBanner('加分關', '全部打下來 +10000', '#ffaa44');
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
  showBanner('殲滅戰', '撐過 ' + Math.round(onslaught.dur) + ' 秒', '#ff66cc');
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
  e.y = fromSide ? 40 + Math.random() * 100 : VY - 25;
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
  showBanner('頭目出現', bossCfg().name, '#ff5577', true);
  sfx.warn();
  const hp = 60 + chapterIdx() * 16 + chapterLoop() * 40;
  boss = {
    x: W / 2, y: VY - 110, w: 128, h: 98,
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
  for (const s of stars) { s.y += s.v * 60 * rawDt / VH; if (s.y > 1) { s.y -= 1; s.x = Math.random(); } }
  skyY += 16 * rawDt;
  updateRings(rawDt);
  if (stageBanner.timer > 0) stageBanner.timer -= rawDt;
  if (shake > 0) shake = Math.max(0, shake - 40 * rawDt);
  if (bombFlash > 0) bombFlash = Math.max(0, bombFlash - rawDt * 1.5);

  if (state === 'start' || state === 'gameover') { stateTimer += rawDt; return; }

  // Slow-mo 影響敵人/敵彈的時間步進，但玩家輸入、子彈、UI 不變
  const slowMult = powerupTimers.slow > 0 ? 0.4 : 1.0;
  const dt = rawDt;          // 玩家層用真實時間
  const edt = rawDt * slowMult;
  const step = rawDt * 60;   // 幀率無關化：per-frame 速度以 60fps 為基準

  stateTimer += dt;
  if (state === 'playing' || state === 'boss' || state === 'onslaught') stageT += dt;
  if (mode === 'rush' && state === 'boss') rushTime += dt;

  if (state === 'tally') {
    if (stateTimer > 3.2) nextStage();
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
  for (const k in powerupTimers) if (powerupTimers[k] > 0) powerupTimers[k] -= dt;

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
      if (bullets.filter(b => !b.sub).length < limit) {     // 僚機的子彈不佔額度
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
        if (powerupTimers.drone > 0) for (const d of [-1, 1]) bullets.push({ x: player.x + d * droneGap(), y: player.y - 4, dx: 0, dy: -BULLET_SPEED, vol, sub: true });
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
  bullets = bullets.filter(b => b.y > VY - 20 && b.x > -20 && b.x < W + 20);

  // 敵人子彈 + boss 子彈
  for (const b of enemyBullets) { b.x += b.dx * slowMult * step; b.y += b.dy * slowMult * step; }
  enemyBullets = enemyBullets.filter(b => b.y < VY + VH + 20 && b.y > VY - 40 && b.x > -20 && b.x < W + 20);
  for (const b of bossBullets) { b.x += b.dx * slowMult * step; b.y += b.dy * slowMult * step; }
  const burst = [];
  for (const b of bossBullets) {
    if (!b.honey) continue;
    b.fuse -= edt;
    if (b.fuse > 0) continue;
    const spd = enemyBulletSpeed() * 0.72, a0 = Math.random() * 6.28;
    for (let i = 0; i < 10; i++) burst.push({ x: b.x, y: b.y, dx: Math.cos(a0 + i * 0.628) * spd, dy: Math.sin(a0 + i * 0.628) * spd });
    spawnExplosion(b.x, b.y, '#ffb62e', 14);
    b.y = GONE; sfx.splat();
  }
  if (burst.length) bossBullets.push(...burst);
  bossBullets = bossBullets.filter(b => b.y < VY + VH + 20 && b.y > VY - 40 && b.x > -20 && b.x < W + 20);

  // 道具
  for (const p of powerups) { p.y += p.vy * dt; p.wob += dt * 5; p.x = p.baseX + Math.sin(p.wob) * 10; }
  powerups = powerups.filter(p => p.y < VY + VH + 20);
  // 接道具
  if (player.alive) {
    for (const p of powerups) {
      if (hitPlayer(p.x, p.y, 12)) { applyPowerup(p.type); p.y = GONE; }
    }
  }

  updateMissiles(dt);
  if (gim) updateGim(dt, step);

  // 牽引光束
  if (tractorBeam) handleTractorBeam(edt);

  // 一般敵人 update（boss 關時沒這些）
  let allInFormation = true;
  for (const e of enemies) {
    if (!e.alive) continue;
    if (e.flash > 0) e.flash -= dt;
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
  const plates = bossPlates();
  for (const b of bullets) {
    if (b.y === -GONE) continue;
    if (gim && gimHit(b)) continue;
    if (!b.charged && plates.some(p => Math.abs(b.x - p.x) < 18 && Math.abs(b.y - p.y) < 13)) {   // 鐵甲蟲的盾：蓄力砲打得穿
      spawnExplosion(b.x, b.y, '#cfe4ff', 5); sfx.clang(); b.y = -GONE; continue;
    }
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
          if (b.penetrate <= 0) b.y = -GONE;
        } else {
          b.y = -GONE;
          countHit(b);
          damageEnemy(e, 1, false);
          break;
        }
      }
    }
    if (b.y === -GONE) continue;
    // Boss
    if (boss && boss.alive && boss.phase !== 'entrance' && boss.phase !== 'dying') {
      if (Math.abs(b.x - boss.x) < boss.w / 2 && Math.abs(b.y - boss.y) < boss.h / 2) {
        const dmg = b.charged ? (b.damage || 2) : 1;
        countHit(b);
        hurtBoss(dmg, b.x, b.y, b.charged);
        if (b.charged) {
          b.penetrate -= 1;
          if (b.penetrate <= 0) b.y = -GONE;
        } else b.y = -GONE;
      }
    }
  }

  // 敵人 / Boss 子彈 vs 玩家
  if (player.alive && respawnInvuln <= 0 && state !== 'challenge') {
    for (const b of enemyBullets) { if (hitPlayer(b.x, b.y, 4)) { b.y = GONE; playerHit(); break; } else graze(b); }
    const safe = () => player.alive && respawnInvuln <= 0;      // 同一幀已經被打到一次，就不再算第二次
    if (safe()) for (const b of bossBullets) { if (hitPlayer(b.x, b.y, b.mine ? 9 : b.honey ? 10 : 5)) { b.y = GONE; playerHit(); break; } else graze(b); }
    if (safe()) for (const e of (gim ? gim.rocks : [])) if (Math.hypot(e.x - player.x, e.y - player.y) < e.r + 10) { breakRock(e); playerHit(); break; }
    if (safe() && bossLaser && bossLaser.fire > 0 && player.alive &&
        (Math.abs(player.x - bossLaser.x) < 18 + (player.dual ? 14 : 0) ||
         (bossLaser.x2 !== undefined && Math.abs(player.x - bossLaser.x2) < 18 + (player.dual ? 14 : 0)))) {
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
      if (Math.abs(boss.x - player.x) < 50 + (player.dual ? 14 : 0) && Math.abs(boss.y - player.y) < 50) {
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
    nextStage();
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

  if (mode !== 'rush' && score > hiScore) { hiScore = score; localStorage.setItem(hiKey(), String(hiScore)); }
}

// ===== 追蹤飛彈 =====
let missileT = 0;
function updateMissiles(dt) {
  if (powerupTimers.homing > 0 && player.alive && (state === 'playing' || state === 'boss' || state === 'onslaught')) {
    missileT -= dt;
    if (missileT <= 0) {
      missileT = 0.6;
      for (const d of [-1, 1]) missiles.push({ x: player.x + d * 12, y: player.y - 4, a: -Math.PI / 2 + d * 0.7, life: 2.4 });
      sfx.missile();
    }
  }
  for (const m of missiles) {
    m.life -= dt;
    let best = null, bd = 1e9;
    for (const e of enemies) {
      if (!e.alive || e.x < -20 || e.x > W + 20 || (e.state === 'entering' && e.entryT < 0)) continue;
      const d = Math.hypot(e.x - m.x, e.y - m.y);
      if (d < bd) { bd = d; best = e; }
    }
    if (!best && bossHittable()) { best = boss; bd = Math.max(Math.abs(boss.x - m.x) - boss.w / 2, Math.abs(boss.y - m.y) - boss.h / 2) + 18; }
    if (best) {
      let da = Math.atan2(best.y - m.y, best.x - m.x) - m.a;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      m.a += Math.max(-6 * dt, Math.min(6 * dt, da));
    }
    m.x += Math.cos(m.a) * 400 * dt; m.y += Math.sin(m.a) * 400 * dt;
    if (Math.random() < 0.6) particles.push({ x: m.x, y: m.y, dx: 0, dy: 0.6, life: 0.25, color: '#9a7cff', sz: 2 });
    if (best && bd < 18) {
      m.life = 0;
      spawnExplosion(m.x, m.y, '#b18cff', 8);
      if (best === boss) hurtBoss(1, m.x, m.y, false); else damageEnemy(best, 1, false);
    }
  }
  missiles = missiles.filter(m => m.life > 0 && m.y > VY - 30 && m.y < VY + VH + 30);
}

// ===== 場地機關（每章第 2 關）=====
const GIMS = {
  honey: { zh: '蜂蜜罐', tip: '打破罐子，會掉道具' },
  rock:  { zh: '隕石帶', tip: '石頭會裂開，別撞到' },
  plate: { zh: '鐵板', tip: '擋子彈；蓄力砲打得穿' },
  night: { zh: '夜戰', tip: '只看得到燈照的地方' },
  wind:  { zh: '強風', tip: '子彈會被吹歪' },
  storm: { zh: '隕石＋鐵板', tip: '兩種一起來' },
};
const CH_GIM = ['honey', 'rock', 'plate', 'night', 'wind', 'storm'];   // 六章各一種
function startGim(kind) {
  gim = { kind, zh: GIMS[kind].zh, t: 0, pots: [], rocks: [], plates: [], night: kind === 'night', windy: kind === 'wind', wind: 0, blow: 0, rocky: kind === 'rock' || kind === 'storm', rockT: 3 };
  if (kind === 'honey') for (let i = 0; i < 3; i++) gim.pots.push({ x0: W * (0.2 + 0.3 * i), x: -99, y: 300, hp: 4, hit: 0, ph: i * 2.1 });
  if (kind === 'plate' || kind === 'storm') for (let i = 0; i < 2; i++) gim.plates.push({ x: W / 2, y: 330 + i * 62, w: 130 - i * 26, sp: i ? -0.75 : 0.55, ph: i * 2, hit: 0 });
}
function addRock(x, y, r, vx, vy) {
  const pts = [];
  for (let i = 0; i < 9; i++) pts.push(0.8 + Math.random() * 0.3);
  gim.rocks.push({ x, y, r, vx, vy, a: 0, va: (Math.random() - 0.5) * 3, hp: r > 18 ? 3 : 1, hit: 0, pts });
}
function breakRock(r) {
  if (r.hp <= -9) return;
  r.hp = -9;
  spawnExplosion(r.x, r.y, '#b9aecb', 14); sfx.enemyHit();
  addScore(Math.round((r.r > 18 ? 120 : 60) * diffCfg().scoreMult));
  if (r.r > 18) for (const d of [-1, 1]) addRock(r.x + d * 10, r.y, 13, d * 70, r.vy * 1.1);
  else if (Math.random() < 0.08) dropPowerup(r.x, r.y, randomDrop());
}
function updateGim(dt, step) {
  const g = gim;
  g.t += dt;
  for (const p of g.pots) { p.hit -= dt; p.x = p.x0 + Math.sin(g.t * 0.7 + p.ph) * 40; p.y = 300 + Math.sin(g.t * 1.3 + p.ph) * 8; }
  for (const p of g.plates) {
    p.hit -= dt; p.x = W / 2 + Math.sin(g.t * p.sp + p.ph) * (W - p.w) / 2;
    for (const b of enemyBullets) if (Math.abs(b.x - p.x) < p.w / 2 && Math.abs(b.y - p.y) < 10) { b.y = GONE; p.hit = 0.06; sfx.clang(); }   // 敵人的子彈也擋
  }
  if (g.windy) {
    g.wind = Math.sin(g.t * 0.55) * 1.7;
    g.blow += g.wind * step * 3;
    for (const b of bullets) if (!b.charged) b.x += g.wind * step;
    if (player.alive) player.x += g.wind * 0.5 * step;
  }
  if (g.rocky && state === 'playing') {
    g.rockT -= dt;
    if (g.rockT <= 0 && g.rocks.length < 7) { g.rockT = 1.1 + Math.random() * 0.8; addRock(40 + Math.random() * (W - 80), VY - 40, 24, (Math.random() - 0.5) * 60, 85 + Math.random() * 60); }
  }
  for (const r of g.rocks) {
    r.hit -= dt; r.x += r.vx * dt; r.y += r.vy * dt; r.a += r.va * dt;
    if (r.x < r.r) r.vx = Math.abs(r.vx); else if (r.x > W - r.r) r.vx = -Math.abs(r.vx);
  }
  g.rocks = g.rocks.filter(r => r.hp > 0 && r.y < VY + VH + 40);
  g.pots = g.pots.filter(p => p.hp > 0);
}
// 玩家的子彈打到場地上的東西：回傳 true＝這顆子彈用掉了（蓄力砲會穿過去）
function gimHit(b) {
  const once = o => !b.hitSet || (!b.hitSet.has(o) && !!b.hitSet.add(o));
  const spend = () => { if (b.charged) return false; b.y = -GONE; return true; };
  for (const p of gim.pots) {
    if (p.hp <= 0 || Math.abs(b.x - p.x) > 19 || Math.abs(b.y - p.y) > 18 || !once(p)) continue;
    countHit(b); p.hp -= b.charged ? 4 : 1; p.hit = 0.08; sfx.splat();
    spawnExplosion(b.x, b.y, '#ffd84a', 6);
    if (p.hp <= 0) { spawnExplosion(p.x, p.y, '#ffb02e', 26); addScore(Math.round(300 * diffCfg().scoreMult)); dropPowerup(p.x, p.y, randomDrop()); }
    if (spend()) return true;
  }
  for (const r of gim.rocks) {
    if (r.hp <= 0 || Math.hypot(b.x - r.x, b.y - r.y) > r.r + (b.charged ? 10 : 3) || !once(r)) continue;
    countHit(b); r.hp -= b.charged ? 3 : 1; r.hit = 0.06;
    spawnExplosion(b.x, b.y, '#cfc4de', 5);
    if (r.hp <= 0) breakRock(r); else sfx.clang();
    if (spend()) return true;
  }
  if (!b.charged) for (const p of gim.plates) {
    if (Math.abs(b.x - p.x) > p.w / 2 || Math.abs(b.y - p.y) > 10) continue;
    p.hit = 0.06; b.y = -GONE; sfx.clang(); spawnExplosion(b.x, p.y + 8, '#ffe2a0', 4);
    return true;
  }
  return false;
}

// ===== Boss 邏輯 =====
// Boss 移動：暴走後改成左右衝刺、上下起伏，不再是慢慢晃
function bossMove(edt) {
  const k = 1 - Math.exp(-4 * edt), r = boss.enraged;   // 慢慢靠過去：俯衝、放雷射之後才不會瞬間跳回來
  const tx = W / 2 + Math.sin(boss.wobble * (r ? 1.6 : 0.6)) * (r ? 130 : 80);
  const ty = r ? 170 + Math.abs(Math.sin(boss.wobble * 1.1)) * 55 : 180 + Math.sin(boss.wobble * 0.8) * 20;
  boss.x += (tx - boss.x) * k;
  boss.y += (ty - boss.y) * k;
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
    showBanner(bossCfg().name + ' 暴走', '剩一半血，招式變多', '#ff2244', true);
  }

  if (boss.phase === 'entrance') {
    const y0 = VY - 110;
    boss.y = y0 + Math.min(1, boss.phaseTime / 2) * (180 - y0);
    if (boss.phaseTime >= 2) { boss.phase = 'idle'; boss.phaseTime = 0; }
  } else if (boss.phase === 'idle') {
    bossMove(edt);
    if (boss.phaseTime > (boss.enraged ? 0.8 : 1.5)) {
      // 每隻頭目有自己的招式（見 BOSSES）；半血暴走或打到第二輪，再多幾招。不連續出同一招
      const B = bossCfg(), pool = B.kit.concat(boss.enraged || chapterLoop() > 0 ? B.rage : []).filter(p => p !== boss.lastAtk);
      boss.attackPattern = boss.lastAtk = pool[Math.floor(Math.random() * pool.length)];
      boss.phase = 'attack';
      boss.phaseTime = 0;
      boss.attackTime = 0;
      boss.kids = 0;
    }
  } else if (boss.phase === 'attack') {
    // 放雷射時定住不動，預警線才不會騙人
    if (!['laser', 'twin', 'charge'].includes(boss.attackPattern)) bossMove(edt);
    boss.attackTime += edt;
    const beat = T => Math.floor(boss.attackTime / T) > Math.floor((boss.attackTime - edt) / T);   // 每 T 秒一次
    const shoot = (a, spd, o) => bossBullets.push(Object.assign({ x: boss.x, y: boss.y + 24, dx: Math.cos(a) * spd, dy: Math.sin(a) * spd }, o));
    const toPlayer = () => Math.atan2(player.y - boss.y, player.x - boss.x);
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
      if ((boss.kids || 0) < 3 && boss.attackTime >= (boss.kids || 0) * 0.6) {
        boss.kids = (boss.kids || 0) + 1;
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
    } else if (boss.attackPattern === 'laser' || boss.attackPattern === 'twin') {
      // 垂直光柱：預警 0.9 秒 → 發射 1.1 秒，柱心碰到即死
      if (!bossLaser) bossLaser = { x: boss.x, warn: 0.9, fire: 0 };
      if (boss.attackPattern === 'twin' && bossLaser.x2 === undefined) {   // 兩道：中間和兩邊各留一條路
        bossLaser.x = Math.max(40, boss.x - 95); bossLaser.x2 = Math.min(W - 40, boss.x + 95);
      }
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
    } else if (boss.attackPattern === 'needle') {
      // 毒針：先抖半秒，再連射四排又快又細的針
      if (boss.attackTime > 0.5 && beat(0.45)) {
        const a = toPlayer(), spd = enemyBulletSpeed() * 1.55;
        for (const off of [-0.2, 0, 0.2]) shoot(a + off, spd, { needle: true });
        sfx.needle();
      }
      if (boss.attackTime > 2.4) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'charge') {
      // 俯衝：0.45 秒對準、0.3 秒鎖定（亮預警線），衝到底再飛回來。鎖定之後就不會再轉向
      const t = boss.attackTime, floor = PLAYER_Y - 4;
      if (t < 0.45) {
        const tx = Math.max(60, Math.min(W - 60, player.x));
        boss.x += (tx - boss.x) * (1 - Math.exp(-7 * edt)); boss.cy = boss.y;
      } else if (t < 0.75) {
        boss.y = boss.cy - Math.sin((t - 0.45) / 0.3 * Math.PI / 2) * 22;   // 先往後縮一下
        if (beat(0.6)) sfx.swoop();
      } else if (t < 1.25) {
        const k = (t - 0.75) / 0.5;
        boss.y = boss.cy - 22 + (floor - boss.cy + 22) * k * k;
      } else if (t < 1.4) {
        if (boss.y !== floor) { boss.y = floor; shake = 12; spawnExplosion(boss.x, floor + 40, '#ffb07a', 24); sfx.bomb(); }
      } else {
        const k = Math.min(1, (t - 1.4) / 0.9);
        boss.y = floor + (180 - floor) * k * k * (3 - 2 * k);
      }
      if (t > 2.3) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'spiral') {
      // 螺旋：兩條手臂（暴走三條）一直轉，縫隙也跟著轉
      if (beat(0.085)) {
        const arms = boss.enraged ? 3 : 2, spd = enemyBulletSpeed() * 0.78;
        for (let i = 0; i < arms; i++) shoot(boss.attackTime * 2.3 + i / arms * Math.PI * 2, spd);
        sfx.enemyFire();
      }
      if (boss.attackTime > 3.2) { boss.phase = 'idle'; boss.phaseTime = 0; }
    } else if (boss.attackPattern === 'honey') {
      // 蜂蜜彈：慢慢飛過來一大團，時間到裂成一圈小的
      if (boss.attackTime < 2.2 && beat(0.7)) {
        shoot(toPlayer() + (Math.random() - 0.5) * 0.5, enemyBulletSpeed() * 0.62, { honey: true, fuse: 1 + Math.random() * 0.35 });
        sfx.splat();
      }
      if (boss.attackTime > 2.8) { boss.phase = 'idle'; boss.phaseTime = 0; }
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
      dropPowerup(boss.x + 45, boss.y, Math.random() < 0.5 ? 'homing' : 'drone');
      dropPowerup(boss.x, boss.y + 30, Math.random() < 0.6 ? 'bomb' : 'life');
      // 25% 機率送一發預蓄力彈（自動掛在玩家身上）
      if (Math.random() < 0.25) {
        chargeHoldTime = CHARGE_FULL_TIME;
        chargeKey = true;
        comboPopups.push({ x: player.x, y: player.y - 30, text: '蓄力砲好了！', life: 1.5 });
      }
    }
  }
}

function bossHittable() { return !!boss && boss.alive && boss.phase !== 'entrance' && boss.phase !== 'dying' && boss.phase !== 'dead'; }
function hurtBoss(dmg, x, y, big) {
  boss.hp -= dmg;
  boss.hitFlash = 0.07;
  sfx.bossHit();
  spawnExplosion(x, y, '#ffaaaa', big ? 11 : 4);
  if (boss.hp <= 0) onBossKilled();
}

function onBossKilled() {
  boss.phase = 'dying'; boss.phaseTime = 0;
  slowmo = 0.5; rushKills += 1;
  bossLaser = null;
  for (const b of bossBullets.concat(enemyBullets)) particles.push({ x: b.x, y: b.y, dx: 0, dy: -1, life: 0.5, color: '#ffe86a' });
  bossBullets = []; enemyBullets = [];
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
  e.flash = 0.09;
  if (e.hp <= 0) { onEnemyKilled(e); return true; }
  sfx.enemyHit();
  spawnExplosion(e.x, e.y, e.accent, 6);
  return false;
}

function randomDrop() {
  const r = Math.random();
  if (r < 0.06) return 'life';
  if (r < 0.20) return 'bomb';
  const types = ['spread', 'shield', 'slow', 'rapid', 'homing', 'drone'];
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
  sfx.charged(level);
}

function applyPowerup(type) {
  sfx.powerup();
  if (type === 'spread')      powerupTimers.spread = POWERUP_TYPES.spread.duration;
  else if (type === 'shield') { hasShield = true; sfx.shield(); }
  else if (type === 'slow')   powerupTimers.slow = POWERUP_TYPES.slow.duration;
  else if (type === 'rapid')  powerupTimers.rapid = POWERUP_TYPES.rapid.duration;
  else if (type === 'homing') powerupTimers.homing = POWERUP_TYPES.homing.duration;
  else if (type === 'drone')  powerupTimers.drone = POWERUP_TYPES.drone.duration;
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

// 擦彈：子彈從身邊飛過沒打到，加一點分
function graze(b) {
  if (b.gz || Math.abs(b.x - player.x) > 36 || Math.abs(b.y - player.y) > 30) return;
  b.gz = true;
  grazeCount += 1;
  addScore(Math.round(30 * diffCfg().scoreMult));
  for (let i = 0; i < 4; i++) particles.push({ x: b.x, y: b.y, dx: (b.x < player.x ? -1 : 1) * (1 + Math.random()), dy: (Math.random() - .5) * 2, life: .3, color: '#bff3ff', sz: 1.6 });
  sfx.graze();
  if (grazeCount % 10 === 0) {
    addScore(Math.round(500 * diffCfg().scoreMult));
    comboPopups.push({ x: player.x, y: player.y - 34, text: '擦彈 ' + grazeCount + ' 次 +500', life: 1.4, big: true, color: '#9fe8ff' });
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
  slowmo = 0.3;
  spawnExplosion(player.x, player.y, '#88ddff', 30);
  shake = 10;
  sfx.playerHit();
  lives -= 1;
  if (lives < 0) pendingGameover = 1.2;
  else pendingRespawn = 1.2;
}

// ===== 美術：像素精靈 =====
// 每張圖只畫左半邊（字串），右半邊鏡射；一個字＝一格。
//   1 主色　2 副色　3 主色暗　4 主色亮　w 翅膀　k 黑　e 白　r 紅　c 青　y 黃
// 畫好的圖快取在小畫布上（測試環境沒有 createElement，就直接一格一格畫）。
const SPR = {
  bee: { cell: 2, f: [
    ['.....k..', '......k.', '.....111', '....1ee1', '.ww.1ek1', 'wwww1111', 'wwwwkkkk', '.ww.1111', '....kkkk', '.....111', '......kk', '.......1', '.......k'],
    ['ww...k..', 'www...k.', 'wwww.111', '.www1ee1', '..ww1ek1', '....1111', '....kkkk', '....1111', '....kkkk', '.....111', '......kk', '.......1', '.......k']] },
  flagger: { cell: 2, f: [
    ['.22...k.', '2112...k', '21112.44', '.1r11244', '.1111243', '..1112k4', '...11243', '..21124k', '.2111.43', '.212...k', '..2.....'],
    ['......k.', '..22...k', '.2112.44', '.21r1244', '..211243', '..2112k4', '...21243', '...2124k', '...21.43', '....2..k', '........']] },
  boss: { cell: 2, f: [
    ['..2......', '..22..2..', '...22.222', '....21111', 'w..211111', 'ww.211ee1', 'www211ek1', '.ww211111', '..w.21131', '....22133', '....21111', '...2.2.22', '..2..2..2'],
    ['..2......', '..22..2..', '...22.222', 'w...21111', 'ww.211111', 'www211ee1', '.ww211ek1', '..w211111', '....21131', '....22133', '....21111', '...2.2.22', '...2.2..2']] },
  ship: { cell: 2, f: [
    ['.......e', '.......e', '......ee', '......4e', '.....4ec', '.....4ec', '....44ee', '2...4441', '2..44441', '24444411', '24444111', '.44..113', '.4....33']] },
  // ----- 六章的 Boss（格子大、左半 14 欄）-----
  bossHive: { cell: 4, f: [
    ['......k.......', '.......k......', '........k.1111', '.........11111', '........111111', '.......1111111', '.......1eee111', '.ww....1ekk111', 'wwww...1ekk111', 'wwwwww.1111111', 'wwwwwww11111kk', '.wwwwwwkkkkkkk', '..wwwww2222222', '....ww11111111', '......11111111', '......kkkkkkkk', '.......2222222', '.......1111111', '........kkkkkk', '.........11111', '..........kkkk', '............kk', '.............k'],
    ['ww....k.......', 'wwww...k......', 'wwwwww..k.1111', 'wwwwwww..11111', '.wwwwww.111111', '..wwwww1111111', '....ww.1eee111', '.......1ekk111', '.......1ekk111', '.......1111111', '.......11111kk', '.......kkkkkkk', '.......2222222', '......11111111', '......11111111', '......kkkkkkkk', '.......2222222', '.......1111111', '........kkkkkk', '.........11111', '..........kkkk', '............kk', '.............k']] },
  bossNest: { cell: 4, f: [
    ['......wwwwwwww', '.............k', '..........3333', '........331111', '.......3144111', '.......3111111', '......33333333', '.....311111111', '....3144111111', '....3111111111', '...33333333333', '...31111111kkk', 'ww.3144111kkkk', 'wwww111111kkyk', 'wwww111111kkyk', 'ww.3333333kkkk', '...31111111kkk', '...31441111111', '....3111111111', '....3333333333', '.....311111111', '.......3311111', '.........33333', '..........y..y', '..........y...'],
    ['...........www', '.............k', '..........3333', '........331111', '.......3144111', '.......3111111', '......33333333', '.....311111111', '....3144111111', '....3111111111', 'w..33333333333', 'www31111111kkk', 'wwww144111kkkk', '.www111111kkyk', '..ww111111kkyk', '...3333333kkkk', '...31111111kkk', '...31441111111', '....3111111111', '....3333333333', '.....311111111', '.......3311111', '.........33333', '.............y', '..........y..y']] },
  bossBeetle: { cell: 4, f: [
    ['.............2', '............22', '...2........22', '...22......222', '....222...1111', '.....2221111r1', '......111111k1', '..k...11111111', '.kk..333333333', 'kk..3444111113', '...34441111113', '..344411111113', '..344111111113', 'k.341111111113', 'kk311111111113', '.k311111111113', '..311111111113', '..331111111113', '.k.33111111113', 'kk..3311111113', 'k.....33311113', '........333333'],
    ['.............2', '............22', '...2........22', '...22......222', '....222...1111', '.....2221111r1', '......111111k1', 'k.....11111111', 'kkk..333333333', '..k.3444111113', '...34441111113', '..344411111113', '.k344111111113', 'kk341111111113', 'k.311111111113', '..311111111113', '..311111111113', '.k331111111113', 'kk.33111111113', 'k...3311111113', '......33311113', '........333333']] },
  bossHornet: { cell: 4, f: [
    ['w.............', 'ww............', '.www.......k..', '.wwww.......k1', '..wwww...11111', '..wwwww.111111', '...wwww.1rrr11', '...wwwww.1rrr1', '....wwww21111k', '.....www2222kk', '......ww222222', '.......2111111', '........kkkkkk', '........111111', '.........11111', '.........kkkkk', '..........1111', '..........kkkk', '...........111', '...........kkk', '............11', '............kk', '.............r', '.............r'],
    ['..............', '..............', '...........k..', '............k1', '.........11111', '........111111', '.....w..1rrr11', '...www...1rrr1', '.wwwww..21111k', 'wwwwwww.2222kk', 'wwwwwww.222222', '.wwwwww2111111', '..wwww..kkkkkk', '...w....111111', '.........11111', '.........kkkkk', '..........1111', '..........kkkk', '...........111', '...........kkk', '............11', '............kk', '.............r', '.............r']] },
  bossQueen: { cell: 4, f: [
    ['........y....y', '........yy..yy', '.........yyyyy', '.........yryyy', '........yyyyyy', '.........11111', '........111111', '........1eek11', '.......11ekk11', '.ww....1111111', 'wwww....1111kk', 'wwwww....11111', 'wwwwww.2222222', '.wwwww22222222', '..wwww11111111', '....w.22222222', '......11111111', '.....222222222', '.....111111111', '....2222222222', '....1111111111', '...2.22.22.222'],
    ['........y....y', '........yy..yy', '.........yyyyy', 'ww.......yryyy', 'wwww....yyyyyy', 'wwwww....11111', 'wwwwww..111111', '.wwwww..1eek11', '..wwww.11ekk11', '....w..1111111', '........1111kk', '.........11111', '.......2222222', '......22222222', '......11111111', '......22222222', '......11111111', '.....222222222', '.....111111111', '....2222222222', '....1111111111', '....22.22.22.2']] },
  bossOmega: { cell: 4, f: [
    ['.............2', '......2.....22', '......22...222', '...2...22.1111', '...22..2111111', '....2211133333', '.....113333333', '2...113333eeee', '22..13333eeeee', '.2211333eeeeee', '..113333eeeeee', '..11333eeeeeee', '..11333eeeeeee', '..113333eeeeee', '.2211333eeeeee', '22..13333eeeee', '2...113333eeee', '.....113333333', '....2211133333', '...22..2111111', '...2...22.1111', '......22...222', '......2.....22', '.............2']] },
  iris: { cell: 4, f: [['..33', '.3rr', '3rrk', '3rkk', '3rkk', '3rrk', '.3rr', '..33']] },
  pot: { cell: 2, f: [['....2222', '...22222', '..333333', '...11111', '..111111', '.1411111', '14111111', '14111122', '11111222', '11111222', '31111122', '.3111111', '..333333']] },
};
const SPR_WHITE = { 1: '#fff', 2: '#fff', 3: '#fff', 4: '#fff', w: 'rgba(255,255,255,.8)', k: '#fff', e: '#fff', r: '#fff', c: '#fff', y: '#fff' };
function hexRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function mixHex(h, to, k) { const a = hexRgb(h); return 'rgb(' + a.map(v => Math.round(v + (to - v) * k)).join(',') + ')'; }
const palCache = {};
function palOf(main, accent) {
  const key = main + accent;
  return palCache[key] || (palCache[key] = { 1: main, 2: accent, 3: mixHex(main, 0, .5), 4: mixHex(main, 255, .55), w: 'rgba(206, 238, 255, .8)', k: mixHex(main, 8, .8), e: '#ffffff', r: '#ff3b4a', c: '#5fe3ff', y: '#ffd84a' });
}
function mkCanvas(w, h) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const c = document.createElement('canvas');
  if (!c || !c.getContext) return null;
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return c;
}
// 在 g 上把一張圖畫出來（中心在 0,0）：先一層深色描邊，再畫格子，最上緣亮一點、最下緣暗一點
function paintSprite(g, name, frame, pal, plain) {
  const S = SPR[name], rows = S.f[frame % S.f.length], c = S.cell, W2 = rows[0].length, Hh = rows.length;
  const at = (x, y) => { if (y < 0 || y >= Hh) return '.'; const i = x < W2 ? x : 2 * W2 - 1 - x; return rows[y][i] || '.'; };
  const x0 = -W2 * c, y0 = -Hh * c / 2, o = Math.max(1, c * .4);
  if (!plain) {
    g.fillStyle = 'rgba(4, 5, 14, .85)';
    for (let y = 0; y < Hh; y++) for (let x = 0; x < 2 * W2; x++) { const k = at(x, y); if (k !== '.' && k !== 'w') g.fillRect(x0 + x * c - o, y0 + y * c - o, c + 2 * o, c + 2 * o); }
  }
  for (let y = 0; y < Hh; y++) for (let x = 0; x < 2 * W2; x++) {
    const k = at(x, y);
    if (k === '.') continue;
    g.fillStyle = pal[k] || '#f0f';
    g.fillRect(x0 + x * c, y0 + y * c, c, c);
    if (plain || k === 'w' || k === 'k') continue;
    if (at(x, y - 1) === '.') { g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(x0 + x * c, y0 + y * c, c, c * .34); }
    else if (at(x, y + 1) === '.') { g.fillStyle = 'rgba(0,0,0,.32)'; g.fillRect(x0 + x * c, y0 + (y + .62) * c, c, c * .38); }
  }
}
const sprCache = {};
const SPR_SS = 4;   // 小畫布放大四倍：手機 DPR 3 也不糊
function blit(name, frame, main, accent, white) {
  const S = SPR[name], fr = frame % S.f.length;
  const key = name + fr + (white ? 'W' : main + accent);
  let im = sprCache[key];
  if (im === undefined) {
    const w = S.f[fr][0].length * 2 * S.cell + 8, h = S.f[fr].length * S.cell + 8, c = mkCanvas(w * SPR_SS, h * SPR_SS);
    if (c) {
      const g = c.getContext('2d');
      g.setTransform(SPR_SS, 0, 0, SPR_SS, c.width / 2, c.height / 2);
      paintSprite(g, name, fr, white ? SPR_WHITE : palOf(main, accent), white);
    }
    im = sprCache[key] = c ? { c, w, h } : null;
  }
  if (!im) { paintSprite(ctx, name, fr, white ? SPR_WHITE : palOf(main, accent), white); return; }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(im.c, -im.w / 2, -im.h / 2, im.w, im.h);
}
// 一團光（疊加）：敵人、子彈、爆炸都用它
const glowCache = {};
function glow(x, y, r, color, a) {
  let c = glowCache[color];
  if (c === undefined) {
    c = mkCanvas(64, 64);
    if (c) {
      const g = c.getContext('2d'), [cr, cg, cb] = hexRgb(color), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, `rgba(${cr},${cg},${cb},1)`); gr.addColorStop(.35, `rgba(${cr},${cg},${cb},.45)`); gr.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    }
    glowCache[color] = c || null;
  }
  if (!c) return;
  const a0 = ctx.globalAlpha;
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = a0 * a;
  ctx.drawImage(c, x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = a0;
  ctx.globalCompositeOperation = 'source-over';
}
const F = (px, w = 700) => `${w} ${px}px "Avenir Next", "Futura", "PingFang TC", "Noto Sans TC", system-ui, sans-serif`;

// ===== 背景：每一章一片星雲，慢慢往下捲；三層星星、一顆大星球 =====
const SKY = [   // 每一章：底色上、底色下、星雲兩色、星球色
  ['#0b0718', '#170d12', '#ffb02e', '#7a3cff', '#d98a2e'],
  ['#04120f', '#0c1a08', '#7dff5c', '#12b8a8', '#5f9c3a'],
  ['#050a1c', '#0a1428', '#4a8dff', '#8fd8ff', '#4d6fb8'],
  ['#160808', '#1c0f06', '#ff6a2e', '#ff2f6d', '#b8472e'],
  ['#130618', '#1d0818', '#ff4fb0', '#a24bff', '#a83a80'],
  ['#0c0406', '#1a0408', '#ff2a2a', '#ffb13d', '#7c1f24'],
];
const skyCache = {};
let skyY = 0;
function skyFor(i) {
  if (skyCache[i] !== undefined) return skyCache[i];
  const c = mkCanvas(W, H);
  if (!c) return (skyCache[i] = null);
  const g = c.getContext('2d'), p = SKY[i], gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, p[0]); gr.addColorStop(.5, p[1]); gr.addColorStop(1, p[0]);   // 上下接得起來
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  let seed = i * 977 + 13;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  g.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 9; k++) {
    const x = rnd() * W, y = rnd() * H, r = 100 + rnd() * 180, [cr, cg, cb] = hexRgb(p[2 + k % 2]), a = .05 + rnd() * .07;
    for (const oy of [-H, 0, H]) {
      const q = g.createRadialGradient(x, y + oy, 0, x, y + oy, r);
      q.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`); q.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      g.fillStyle = q; g.fillRect(x - r, y + oy - r, 2 * r, 2 * r);
    }
  }
  return (skyCache[i] = c);
}
function drawStars(near) {   // 遠的兩層在星球後面，最近的一層從前面飄過
  const dim = state === 'start' ? '#9aa4c8' : chapterCfg().star, tw = performance.now() / 400;
  for (let i = 0; i < stars.length; i++) {
    if ((i % 3 === 2) !== !!near) continue;
    const s = stars[i];
    ctx.globalAlpha = near ? .55 + .3 * Math.sin(tw + i) : .6;
    ctx.fillStyle = near ? '#fff' : dim;
    ctx.fillRect(VX + s.x * VW, VY + s.y * VH, s.s, s.s * (1 + s.v * 1.6));
  }
  ctx.globalAlpha = 1;
}
function drawSky() {
  const ci = state === 'start' ? 0 : chapterIdx() % CHAPTERS.length, im = skyFor(ci), p = SKY[ci];
  if (im) {
    const y = VY + skyY % VH;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(im, VX, y - VH, VW, VH + 1); ctx.drawImage(im, VX, y, VW, VH + 1);
  } else { ctx.fillStyle = p[0]; ctx.fillRect(VX, VY, VW, VH); }
  drawStars(0);
  // 一顆大星球：亮的一邊朝左上，慢慢往下走
  const R = 74 + ci * 9, px = ci % 2 ? W * .16 : W * .86, py = VY + ((skyY * .35 + ci * 130 + 200) % (VH + R * 4)) - R * 2;
  const [r, g, b] = hexRgb(p[4]), q = ctx.createRadialGradient(px - R * .45, py - R * .45, R * .1, px, py, R);
  q.addColorStop(0, `rgba(${r},${g},${b},1)`); q.addColorStop(.6, `rgba(${r >> 1},${g >> 1},${b >> 1},1)`); q.addColorStop(1, `rgba(${r >> 3},${g >> 3},${b >> 3},1)`);
  ctx.globalAlpha = .55;
  ctx.fillStyle = q;
  ctx.beginPath(); ctx.arc(px, py, R, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  drawStars(1);
}

// ===== 爆炸 =====
let rings = [];
function spawnExplosion(x, y, color, n = 16) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 3.5;
    particles.push({ x, y, dx: Math.cos(a) * s, dy: Math.sin(a) * s, life: 0.4 + Math.random() * 0.45, color, sz: i % 3 ? 1.6 : 3.2 });
  }
  if (n >= 12) rings.push({ x, y, r: 4, v: n >= 30 ? 150 : 80, t: 0, T: n >= 30 ? .5 : .32, color, big: n >= 30 });
}
function updateRings(dt) {
  for (const r of rings) { r.t += dt; r.r += r.v * dt * (1 - r.t / r.T * .6); }
  if (rings.length) rings = rings.filter(r => r.t < r.T);
}
function drawRings() {
  for (const r of rings) {
    const k = 1 - r.t / r.T;
    glow(r.x, r.y, (r.big ? 60 : 28) * (.6 + .4 * k), '#ffffff', k * .8);
    ctx.globalAlpha = k;
    ctx.strokeStyle = r.color; ctx.lineWidth = 1 + 3 * k;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ===== 繪製 =====
let shipTilt = 0, shipLastX = W / 2;
function render() {
  ctx.save();
  if (shake > 0.5) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  drawSky();
  if (powerupTimers.slow > 0) fillView('rgba(70, 90, 170, 0.2)');   // 慢動作
  if (state === 'start') { drawTitle(); ctx.restore(); return; }

  if (gim) drawGim();
  for (const e of enemies) {
    if (!e.alive) continue;
    if (e.state === 'entering' && e.entryT < 0) continue;
    if (e.state === 'challenge' && e.challengeT < 0) continue;
    drawEnemy(e);
  }
  if (tractorBeam) drawTractorBeam();
  if (boss && boss.alive) drawBoss();
  if (gim && gim.night) drawNight();
  if (bossLaser) drawBossLaser();

  if (player.alive) {
    shipTilt += (Math.max(-1, Math.min(1, (player.x - shipLastX) / 5)) - shipTilt) * .25;
    shipLastX = player.x;
    const blink = respawnInvuln > 0 && (Math.floor(respawnInvuln * 12) % 2 === 0);
    if (!blink) {
      // 兩台並排，中心是 player.x —— 子彈、碰撞、左右邊界都用 x±14，畫的也要一樣
      if (player.dual) { drawShip(player.x - 14, player.y, shipTilt); drawShip(player.x + 14, player.y, shipTilt); }
      else drawShip(player.x, player.y, shipTilt);
      if (powerupTimers.drone > 0) for (const s of [-1, 1]) drawDrone(player.x + s * droneGap(), player.y + 6);
      if (hasShield) drawShield(player.x, player.y, player.dual);
      if (chargeKey && chargeHoldTime > 0.05) drawCharge();
    }
  }
  if (rescueAnim) drawShip(rescueAnim.x, rescueAnim.y, 0);
  for (const p of powerups) drawPowerup(p);
  drawShots();
  drawRings();

  // 粒子：疊加的火花
  ctx.globalCompositeOperation = 'lighter';
  for (const p of particles) {
    ctx.fillStyle = p.color;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
    const z = p.sz || 2;
    ctx.fillRect(p.x - z / 2, p.y - z / 2, z, z);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  for (const p of comboPopups) {
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.font = F(p.big ? 18 : 13, 800);
    ctx.fillStyle = p.color || '#ffe86a';
    ctx.fillText(p.text, Math.max(40, Math.min(W - 40, p.x)), p.y);
  }
  ctx.globalAlpha = 1;

  drawSides();
  drawHud();

  const sy = VY + (VY < -40 ? 78 : 92);   // 分數下面那一排（加分關、殲滅戰的進度）
  if (state === 'wavecleared') drawStageResult();
  else if (state === 'challenge') {
    ctx.fillStyle = '#ffc04a'; ctx.font = F(15, 800); ctx.textAlign = 'center';
    ctx.fillText('加分關', W / 2, sy);
    ctx.fillStyle = '#fff'; ctx.font = F(13, 600);
    ctx.fillText(`打下 ${challengeHits} / ${challengeTotal}`, W / 2, sy + 20);
  } else if (state === 'onslaught' && onslaught) {
    const o = onslaught;
    ctx.fillStyle = '#ff8fd6'; ctx.font = F(15, 800); ctx.textAlign = 'center';
    ctx.fillText('殲滅戰', W / 2, sy);
    bar(W / 2 - 110, sy + 9, 220, 6, Math.min(1, o.t / o.dur), '#ff66cc');
    ctx.fillStyle = '#fff'; ctx.font = F(12, 600);
    ctx.fillText('剩 ' + Math.max(0, o.dur - o.t).toFixed(1) + ' 秒　打下 ' + o.kills, W / 2, sy + 32);
  } else if (state === 'tally') {
    const perfect = challengeHits === challengeTotal;
    ctx.textAlign = 'center';
    ctx.fillStyle = perfect ? '#ffe86a' : '#aaffaa'; ctx.font = F(24, 800);
    ctx.fillText(`打下 ${challengeHits} / ${challengeTotal}`, W / 2, H / 2 - 30);
    ctx.fillStyle = perfect ? '#ffb04a' : '#fff'; ctx.font = F(18, 800);
    ctx.fillText(perfect ? '全部打下來！ +10000' : `加分 +${challengeHits * 100}`, W / 2, H / 2 + 8);
  } else if (state === 'gameover') drawGameOver();
  else if (state === 'boss' && boss) drawBossHpBar();

  if (stageBanner.timer > 0 && state !== 'gameover') drawStageBanner();
  if (bombFlash > 0) fillView(`rgba(255, 255, 255, ${Math.min(0.75, bombFlash)})`);
  ctx.restore();
  if (paused) drawPauseOverlay();
}
function fillView(c) { ctx.fillStyle = c; ctx.fillRect(VX - 20, VY - 20, VW + 40, VH + 40); }
// 畫面比較寬（電腦）時，遊戲場兩側蓋上深色的邊，左邊寫操作、右邊列道具
function drawSides() {
  if (VX > -4) return;
  const w = -VX, ch = chapterCfg();
  for (const x of [VX, W]) { ctx.fillStyle = 'rgba(4, 5, 16, .94)'; ctx.fillRect(x - 20 * (x < 0), VY - 20, w + 20, VH + 40); }
  ctx.globalAlpha = .55; ctx.fillStyle = ch.ui;
  ctx.fillRect(-2, VY - 20, 2, VH + 40); ctx.fillRect(W, VY - 20, 2, VH + 40);
  ctx.globalAlpha = 1;
  if (w < 170 || viewPad.touch) return;
  const lx = Math.max(VX + 28, -230), rx = W + Math.min(w - 190, 34);
  ctx.textAlign = 'left';
  ctx.fillStyle = ch.ui; ctx.font = F(13, 800); ctx.fillText('操作', lx, 120);
  ctx.font = F(13, 500);
  [['滑鼠、← →', '移動'], ['空白、按住滑鼠', '連射'], ['按住 Z 再放開', '蓄力砲'], ['P', '暫停'], ['M', '音樂']].forEach(([k, t], i) => {
    ctx.fillStyle = '#e6ecff'; ctx.fillText(k, lx, 148 + i * 24);
    ctx.fillStyle = '#8f9bbb'; ctx.fillText(t, lx + 116, 148 + i * 24);
  });
  ctx.fillStyle = ch.ui; ctx.font = F(13, 800); ctx.fillText('道具', rx, 120);
  Object.keys(POWERUP_TYPES).forEach((k, i) => {
    const t = POWERUP_TYPES[k], y = 148 + i * 30;
    ctx.save(); ctx.translate(rx + 13, y - 4); ctx.scale(.78, .78); hexIcon(t); ctx.restore();
    ctx.fillStyle = '#c4d0ec'; ctx.textAlign = 'left'; ctx.font = F(13, 500); ctx.fillText(t.desc, rx + 34, y);
  });
}
function bar(x, y, w, h, k, color) {   // 圓角的計量條
  ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, k)), h);
}

// 子彈、飛彈
function drawShots() {
  for (const b of bullets) {
    if (b.charged) {
      const sz = b.size || 16;
      glow(b.x, b.y + 10, sz * 1.5, '#6fd8ff', .7);
      glow(b.x, b.y, sz * 1.9, '#9fe6ff', .9);
      ctx.fillStyle = '#fff'; ctx.fillRect(b.x - sz / 4, b.y - 22, sz / 2, 44);
    } else {
      glow(b.x, b.y, b.sub ? 7 : 11, b.sub ? '#7df0c8' : '#57c8ff', .8);
      ctx.fillStyle = b.sub ? '#d6fff0' : '#f2fbff'; ctx.fillRect(b.x - 1.4, b.y - 8, 2.8, b.sub ? 9 : 14);
    }
  }
  for (const m of missiles) {
    glow(m.x, m.y, 12, '#b18cff', .8);
    ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(m.a + Math.PI / 2);
    ctx.fillStyle = '#efe6ff'; ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(3.4, 4); ctx.lineTo(-3.4, 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b18cff'; ctx.fillRect(-4.5, 2, 9, 3);
    ctx.restore();
  }
  for (const b of enemyBullets) { glow(b.x, b.y, 12, '#ff3f9a', .85); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(b.x, b.y, 2.6, 0, Math.PI * 2); ctx.fill(); }
  const pulse = .5 + Math.sin(performance.now() / 100) * .4;
  for (const b of bossBullets) {
    if (b.mine) {
      glow(b.x, b.y, 22, '#ff7a2e', .7);
      ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.arc(b.x, b.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ff5522'; ctx.lineWidth = 2; ctx.globalAlpha = pulse;
      ctx.beginPath(); ctx.arc(b.x, b.y, 11, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    } else if (b.honey) {   // 蜂蜜彈：一團會漲大，時間到裂成一圈小的
      const r = 10 + (b.fuse < .4 ? Math.sin(b.fuse * 40) * 2.5 : 0);
      glow(b.x, b.y, 30, '#ffb02e', .8);
      ctx.fillStyle = '#ffb62e'; ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath(); ctx.arc(b.x - 3, b.y - 3.5, 3, 0, Math.PI * 2); ctx.fill();
    } else if (b.needle) {
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(Math.atan2(b.dy, b.dx));
      glow(0, 0, 13, '#ff5a3c', .8);
      ctx.fillStyle = '#fff'; ctx.fillRect(-9, -1.5, 18, 3);
      ctx.restore();
    } else { glow(b.x, b.y, 16, '#ff7a3c', .85); ctx.fillStyle = '#fff3e0'; ctx.beginPath(); ctx.arc(b.x, b.y, 3.8, 0, Math.PI * 2); ctx.fill(); }
  }
}
function drawCharge() {
  const level = Math.min(1, chargeHoldTime / CHARGE_FULL_TIME), r = 18 + level * 14, cx = player.x, ready = chargeHoldTime >= CHARGE_MIN_TIME;
  glow(cx, player.y - 8, 14 + 26 * level, '#6fd8ff', .25 + .5 * level);
  ctx.strokeStyle = ready ? (level >= 1 ? '#ffffff' : '#aaeeff') : '#667';
  ctx.lineWidth = 2; ctx.globalAlpha = 0.6 + Math.sin(performance.now() / 50) * 0.3;
  ctx.beginPath(); ctx.arc(cx, player.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * level); ctx.stroke();
  ctx.globalAlpha = 1;
  if (level >= 1) {
    ctx.fillStyle = '#fff';
    for (let k = 0; k < 6; k++) { const a = performance.now() / 200 + k * Math.PI / 3; ctx.fillRect(cx + Math.cos(a) * r - 1.5, player.y + Math.sin(a) * r - 1.5, 3, 3); }
  }
}

function drawStageBanner() {
  const t = stageBanner.timer, a = Math.min(1, t / 0.4), k = Math.min(1, (1.8 - t) / .25), y = H / 2 - 44, warn = stageBanner.warn;
  ctx.globalAlpha = a * .55;
  ctx.fillStyle = warn ? '#5c0816' : '#05060f';
  ctx.fillRect(VX, y - 40 * k, VW, 78 * k);
  ctx.globalAlpha = a;
  ctx.fillStyle = stageBanner.color;
  ctx.fillRect(VX, y - 40 * k, VW, 2); ctx.fillRect(VX, y + 38 * k, VW, 2);
  if (warn) {   // 警告：上下兩排斜紋一直跑
    const off = (performance.now() / 18) % 24;
    ctx.save(); ctx.beginPath(); ctx.rect(VX, y - 40, VW, 8); ctx.rect(VX, y + 30, VW, 8); ctx.clip();
    ctx.beginPath();
    for (let x = VX - 48 + off; x < VX + VW + 24; x += 24) { ctx.moveTo(x, y - 40); ctx.lineTo(x + 12, y - 40); ctx.lineTo(x + 4, y + 38); ctx.lineTo(x - 8, y + 38); ctx.closePath(); }
    ctx.fill();
    ctx.restore();
  }
  ctx.textAlign = 'center';
  ctx.font = F(30, 800);
  ctx.fillText(stageBanner.text, W / 2, y + 4);
  if (stageBanner.sub) { ctx.fillStyle = '#fff'; ctx.font = F(14, 600); ctx.fillText(stageBanner.sub, W / 2, y + 26); }
  ctx.globalAlpha = 1;
}
function drawPauseOverlay() {
  fillView('rgba(4, 6, 18, 0.66)');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe86a'; ctx.font = F(34, 800); ctx.fillText('暫停', W / 2, H / 2 - 6);
  ctx.fillStyle = '#b8c2dc'; ctx.font = F(14, 500); ctx.fillText(PAUSE_HINT, W / 2, H / 2 + 24);
}

function drawShip(x, y, tilt = 0) {
  const f = .75 + Math.random() * .5;
  glow(x, y + 15, 13 * f, '#4aa8ff', .8);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt * .16);
  ctx.scale(1 - Math.abs(tilt) * .16, 1);
  ctx.fillStyle = '#9fe0ff'; ctx.beginPath(); ctx.moveTo(-4, 11); ctx.lineTo(0, 13 + 9 * f); ctx.lineTo(4, 11); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(-2, 11); ctx.lineTo(0, 12 + 4 * f); ctx.lineTo(2, 11); ctx.closePath(); ctx.fill();
  blit('ship', 0, '#3f7bff', '#ff4a5c');
  ctx.restore();
}
const droneGap = () => (player.dual ? 46 : 32);
function drawDrone(x, y) {
  glow(x, y, 12, '#7df0c8', .7);
  ctx.fillStyle = '#d6fff0'; ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 6, y + 5); ctx.lineTo(x, y + 2); ctx.lineTo(x - 6, y + 5); ctx.closePath(); ctx.fill();
}
function drawShield(x, y, dual) {
  const r = dual ? 34 : 24;
  glow(x, y, r * 1.5, '#4ac8ff', .28);
  ctx.strokeStyle = '#8be6ff'; ctx.lineWidth = 2;
  ctx.globalAlpha = 0.65 + Math.sin(performance.now() / 100) * 0.2;
  ctx.beginPath();
  for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI * 2 + performance.now() / 1600; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); }
  ctx.stroke();
  ctx.globalAlpha = 1;
}
function drawCapturedShipIcon(x, y) { ctx.save(); ctx.translate(x, y); ctx.scale(.62, -.62); blit('ship', 0, '#7a86a8', '#b0555f'); ctx.restore(); }

function drawEnemy(e) {
  const frame = Math.sin(e.wobble * 2.4) > 0 ? 0 : 1, dive = e.state === 'attacking';
  glow(e.x, e.y, (e.small ? 18 : 26) * (dive ? 1.15 : 1), e.kami ? '#ff3a1e' : e.color, dive ? .42 : .24);
  ctx.save();
  ctx.translate(e.x, e.y);
  if (dive) ctx.rotate(e.attackSide * Math.sin(e.attackT * Math.PI) * 0.3);
  if (e.small) ctx.scale(0.72, 0.72);
  blit(e.type, frame, e.color, e.accent, e.flash > 0);
  if (e.kami) {                                    // 自爆兵：一圈紅光、頭上的引信火花
    ctx.globalAlpha = 0.45 + Math.sin(performance.now() / 90) * 0.3;
    ctx.strokeStyle = '#ff5a3c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = Math.random() < .5 ? '#fff2a0' : '#ff8a3c'; ctx.fillRect(-1.5 + Math.random() * 3 - 1, -17, 3, 3);
  }
  if (e.armor > 0) {                               // 護盾兵：頭頂一道弧（正面擋一般子彈）
    ctx.strokeStyle = '#d6ecff'; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(0, 2, 18, Math.PI * .2, Math.PI * .8); ctx.stroke();
    ctx.globalAlpha = .3; ctx.lineWidth = 6; ctx.stroke(); ctx.globalAlpha = 1;
  }
  if (e.sniper) {                                  // 狙擊兵：身上一個準心
    ctx.strokeStyle = '#ff5566'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 12, 5, 0, Math.PI * 2); ctx.moveTo(-8, 12); ctx.lineTo(8, 12); ctx.moveTo(0, 4); ctx.lineTo(0, 20); ctx.stroke();
  }
  if (e.hasCaptured) drawCapturedShipIcon(0, 22);
  ctx.restore();
}

// ===== 六隻 Boss：名字、長相、招式（rage＝半血暴走後多的） =====
const BOSS_SCALE = 1.3;
const BOSSES = [
  { name: '巨蜂將',   spr: 'bossHive',   kit: ['fan', 'sweep', 'spawn'],           rage: ['laser', 'mine', 'needle'] },
  { name: '飛行蜂巢', spr: 'bossNest',   kit: ['spawn', 'ring', 'fan'],            rage: ['laser', 'spiral', 'spawn'] },
  { name: '鐵甲蟲',   spr: 'bossBeetle', kit: ['aimed', 'mine', 'charge'],         rage: ['charge', 'ring', 'laser'] },
  { name: '大黃蜂',   spr: 'bossHornet', kit: ['needle', 'charge', 'fan'],         rage: ['needle', 'charge', 'laser'] },
  { name: '女王蜂',   spr: 'bossQueen',  kit: ['ring', 'honey', 'spawn', 'sweep'], rage: ['laser', 'honey', 'spiral'] },
  { name: '終焉之眼', spr: 'bossOmega',  kit: ['spiral', 'ring', 'aimed', 'mine'], rage: ['twin', 'spiral', 'twin'] },
];
function bossCfg() { return BOSSES[chapterIdx() % BOSSES.length]; }
function bossPal() { return chapterCfg().pal.boss; }   // [身體色, 眼睛/觸角色]
// 鐵甲蟲身邊轉著兩片盾：擋一般子彈，蓄力彈打得穿
function bossPlates() {
  if (!boss || bossCfg().spr !== 'bossBeetle' || boss.phase === 'dying') return [];
  return [0, 1].map(i => { const a = boss.wobble * .9 + i * Math.PI; return { x: boss.x + Math.cos(a) * 100, y: boss.y + 34 + Math.sin(a) * 34 }; });
}
function drawBoss() {
  const flash = boss.hitFlash > 0, pal = bossPal(), B = bossCfg(), bob = Math.sin(boss.wobble * 1.7) * 2;
  if (boss.phase === 'attack' && boss.attackPattern === 'charge' && boss.attackTime < .75) {   // 要衝下來：一條預警線
    ctx.globalAlpha = .3 + Math.sin(performance.now() / 60) * .2;
    const g = ctx.createLinearGradient(0, boss.y, 0, H);
    g.addColorStop(0, 'rgba(255,70,90,.85)'); g.addColorStop(1, 'rgba(255,70,90,.25)');
    ctx.fillStyle = g; ctx.fillRect(boss.x - 52, boss.y, 104, H - boss.y);
    ctx.globalAlpha = 1;
  }
  glow(boss.x, boss.y, 110 + (boss.enraged ? 18 * Math.abs(Math.sin(boss.wobble * 2)) : 0), boss.enraged ? '#ff2244' : pal[0], boss.enraged ? .5 : .3);
  ctx.save();
  ctx.translate(boss.x, boss.y + bob);
  if (boss.phase === 'dying') ctx.translate((Math.random() - .5) * 5, (Math.random() - .5) * 5);
  ctx.scale(BOSS_SCALE, BOSS_SCALE);
  const fr = Math.sin(boss.wobble * 5) > 0 ? 0 : 1;
  blit(B.spr, fr, pal[0], pal[1]);
  if (B.spr === 'bossOmega') {   // 終焉之眼：眼珠一直跟著你
    ctx.translate(Math.max(-19, Math.min(19, (player.x - boss.x) / 6)), 3);
    blit('iris', 0, '#ff3b4a', '#ffffff');
    ctx.fillStyle = '#fff'; ctx.fillRect(-9, -10, 5, 5);
    ctx.translate(-Math.max(-19, Math.min(19, (player.x - boss.x) / 6)), -3);
  }
  if (flash) { ctx.globalAlpha = .38; blit(B.spr, fr, pal[0], pal[1], true); ctx.globalAlpha = 1; }
  ctx.restore();
  for (const p of bossPlates()) {
    glow(p.x, p.y, 22, '#9fd8ff', .6);
    ctx.fillStyle = '#cfe4ff'; ctx.strokeStyle = '#5b6bff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x - 19, p.y - 10); ctx.lineTo(p.x + 19, p.y - 10); ctx.lineTo(p.x + 14, p.y + 6); ctx.lineTo(p.x, p.y + 14); ctx.lineTo(p.x - 14, p.y + 6); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

function drawBossLaser() {
  const L = bossLaser;
  if (!L) return;
  const y0 = boss ? boss.y + 20 : 200;
  for (const x of L.x2 === undefined ? [L.x] : [L.x, L.x2]) {
    if (L.warn > 0) {
      ctx.globalAlpha = 0.18 + Math.sin(performance.now() / 60) * 0.08;
      ctx.fillStyle = '#ff4466'; ctx.fillRect(x - 17, y0, 34, H - y0);
      ctx.globalAlpha = 0.5 + Math.sin(performance.now() / 60) * 0.3;
      ctx.strokeStyle = '#ff7f95'; ctx.lineWidth = 2; ctx.setLineDash([8, 8]);
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, H); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    } else if (L.fire > 0) {
      const w = 40 * Math.min(1, L.fire / 0.25) * (1 + Math.sin(performance.now() / 25) * .06);
      const grd = ctx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
      grd.addColorStop(0, 'rgba(255, 40, 100, 0)'); grd.addColorStop(.3, 'rgba(255, 70, 120, .85)'); grd.addColorStop(0.5, '#ffffff'); grd.addColorStop(.7, 'rgba(255, 70, 120, .85)'); grd.addColorStop(1, 'rgba(255, 40, 100, 0)');
      ctx.fillStyle = grd; ctx.fillRect(x - w / 2, y0, w, H - y0);
      glow(x, y0, 40, '#ff5a8a', .9); glow(x, H - 10, 50, '#ff5a8a', .7);
    }
  }
}

// 過關結算（命中率 + 無傷加成）
function drawStageResult() {
  ctx.globalAlpha = .6; ctx.fillStyle = '#05060f'; ctx.fillRect(VX, H / 2 - 84, VW, 176); ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe86a'; ctx.font = F(28, 800);
  ctx.fillText(mode === 'rush' ? bossCfg().name + ' 打倒了' : '第 ' + stage + ' 關過了', W / 2, H / 2 - 42);
  const r = stageResult;
  if (!r) return;
  ctx.fillStyle = '#fff'; ctx.font = F(15, 700);
  ctx.fillText('命中率 ' + Math.round(r.acc * 100) + '%　用了 ' + r.time.toFixed(1) + ' 秒', W / 2, H / 2 - 8);
  if (r.perfect) {
    ctx.globalAlpha = 0.7 + Math.sin(performance.now() / 130) * 0.3;
    ctx.fillStyle = '#ffb04a'; ctx.font = F(19, 800); ctx.fillText('完全沒受傷', W / 2, H / 2 + 28);
    ctx.globalAlpha = 1;
  }
  if (r.bonus > 0) { ctx.fillStyle = '#7dffac'; ctx.font = F(16, 800); ctx.fillText('加分 +' + Math.round(r.bonus * diffCfg().scoreMult), W / 2, H / 2 + 62); }
}

function drawBossHpBar() {
  // 連擊、命數在 T+76 以上，道具計時從 T+122 開始，血條夾在中間
  const x = 60, y = VY + 90, w = W - 120, h = 8, pct = Math.max(0, boss.hp / boss.maxHp);
  ctx.textAlign = 'center'; ctx.fillStyle = boss.enraged ? '#ff9aac' : '#fff'; ctx.font = F(13, 800);
  ctx.fillText(bossCfg().name + (boss.enraged ? '　暴走' : ''), W / 2, y - 7);
  ctx.fillStyle = 'rgba(60, 6, 16, .85)'; ctx.fillRect(x, y, w, h);
  const grd = ctx.createLinearGradient(x, y, x + w, y);
  grd.addColorStop(0, bossPal()[0]); grd.addColorStop(1, bossPal()[1]);
  ctx.fillStyle = grd; ctx.fillRect(x, y, w * pct, h);
  ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x, y, w * pct, 2);
  ctx.fillStyle = '#fff'; ctx.fillRect(x + w / 2 - 1, y - 2, 2, h + 4);   // 半血的記號：打到這裡會暴走
  ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
}

function drawTractorBeam() {
  const b = tractorBeam.boss, len = tractorBeam.beamLen;
  if (len <= 0) return;
  const grd = ctx.createLinearGradient(b.x, b.y, b.x, b.y + len);
  grd.addColorStop(0, 'rgba(140, 220, 255, 0.75)'); grd.addColorStop(1, 'rgba(140, 180, 255, 0.12)');
  ctx.fillStyle = grd;
  ctx.beginPath(); ctx.moveTo(b.x - 8, b.y + 8); ctx.lineTo(b.x + 8, b.y + 8); ctx.lineTo(b.x + 46, b.y + 8 + len); ctx.lineTo(b.x - 46, b.y + 8 + len); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(220, 245, 255, 0.7)'; ctx.lineWidth = 2;
  const wob = (performance.now() / 14) % 26;
  for (let yy = wob; yy < len; yy += 26) { const wx = 8 + yy / len * 38; ctx.beginPath(); ctx.moveTo(b.x - wx, b.y + 8 + yy); ctx.quadraticCurveTo(b.x, b.y + 14 + yy, b.x + wx, b.y + 8 + yy); ctx.stroke(); }
}

function hexIcon(t) {   // 六角形的小膠囊（中心在 0,0）
  ctx.fillStyle = '#0b1020'; ctx.strokeStyle = t.color; ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + Math.PI / 6; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 14, Math.sin(a) * 14); }
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = t.color; ctx.font = F(14, 800); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(t.label, 0, 1);
  ctx.textBaseline = 'alphabetic';
}
function drawPowerup(p) {
  const t = POWERUP_TYPES[p.type];
  glow(p.x, p.y, 26, t.color, .55);
  ctx.save(); ctx.translate(p.x, p.y); hexIcon(t); ctx.restore();
}

function drawHud() {
  const T = VY, B = VB;   // 上緣、下緣（手機上面多出來的天空放分數，不佔遊戲場）
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(170, 196, 236, .85)'; ctx.font = F(10, 700); ctx.fillText('分數', 12, T + 17);
  ctx.fillStyle = '#fff'; ctx.font = F(21, 800); ctx.fillText(score.toLocaleString('en-US'), 12, T + 38);
  ctx.textAlign = 'right';
  const rb = mode === 'rush' ? parseFloat(localStorage.getItem(rushKey())) : 0;
  ctx.fillStyle = 'rgba(170, 196, 236, .85)'; ctx.font = F(10, 700); ctx.fillText(mode === 'rush' ? '最快' : '最高', W - 12, T + 17);
  ctx.fillStyle = mode !== 'rush' && score >= hiScore && score > 0 ? '#ffe86a' : '#cfe0ff'; ctx.font = F(16, 800);
  ctx.fillText(mode === 'rush' ? (rb ? rb.toFixed(1) + ' 秒' : '—') : hiScore.toLocaleString('en-US'), W - 12, T + 36);

  // 第幾關
  let label = '第 ' + stage + ' 關', col = '#8fdcff';
  if (mode === 'rush') { label = `第 ${Math.round(stage / CHAPTER_LEN)} / ${BOSSES.length} 隻　${rushTime.toFixed(1)} 秒`; col = '#ff9aac'; }
  else if (isBossStage(stage)) { label = '第 ' + stage + ' 關　頭目'; col = '#ff9aac'; }
  else if (isChallengeStage(stage)) { label = '第 ' + stage + ' 關　加分'; col = '#ffc04a'; }
  else if (isOnslaughtStage(stage)) { label = '第 ' + stage + ' 關　殲滅戰'; col = '#ff8fd6'; }
  else if (gim) label += '　' + gim.zh;
  ctx.textAlign = 'center'; ctx.fillStyle = col; ctx.font = F(13, 700); ctx.fillText(label, W / 2, T + 20);

  // 連擊
  if (combo >= 2) {
    ctx.textAlign = 'left';
    ctx.fillStyle = combo >= 6 ? '#ff9c5c' : '#ffe86a'; ctx.font = F(13, 800);
    ctx.fillText(`連擊 ×${combo}`, 12, T + 57);
    bar(12, T + 62, 84, 3, comboTimer / COMBO_DECAY, combo >= 6 ? '#ff9c5c' : '#ffe86a');
  }
  // 命
  const shown = Math.max(0, Math.min(lives, 6));
  for (let i = 0; i < shown; i++) drawShipIcon(W - 20 - i * 21, T + 54);
  if (lives > 6) { ctx.textAlign = 'right'; ctx.fillStyle = '#fff'; ctx.font = F(11, 700); ctx.fillText(`×${lives}`, W - 12, T + 76); }

  // 道具計時：右邊一排小圓，外圈倒數
  let py = T + ((state === 'boss' && boss && boss.alive) ? 122 : 92);   // Boss 血條在上面，讓開
  for (const k of ['spread', 'rapid', 'homing', 'drone', 'slow']) {
    if (!(powerupTimers[k] > 0)) continue;
    drawPowerupTimer(POWERUP_TYPES[k].label, POWERUP_TYPES[k].color, powerupTimers[k], POWERUP_TYPES[k].duration, py); py += 31;
  }
  if (hasShield) drawPowerupTimer(POWERUP_TYPES.shield.label, POWERUP_TYPES.shield.color, 1, 1, py);

  // 底下一行：章節、難度
  const ch = chapterCfg();
  ctx.textAlign = 'left'; ctx.font = F(11, 600);
  ctx.fillStyle = ch.ui; ctx.globalAlpha = .85;
  ctx.fillText('第 ' + (chapterIdx() + 1) + ' 章　' + ch.zh, 12, B - 9);
  ctx.fillStyle = diffCfg().color; ctx.textAlign = 'right';
  ctx.fillText(diffCfg().zh, W - 12, B - 9);
  ctx.globalAlpha = 1;
  if (player.dual) { ctx.fillStyle = '#ffe86a'; ctx.textAlign = 'center'; ctx.font = F(12, 800); ctx.fillText('雙機合體', W / 2, B - 9); }
  if (gim && gim.wind) drawWindArrow();
}
function drawPowerupTimer(label, color, t, total, py) {
  const x = W - 24, k = Math.max(0, Math.min(1, t / total));
  ctx.fillStyle = 'rgba(8, 12, 28, .7)'; ctx.beginPath(); ctx.arc(x, py, 12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 2.5;
  ctx.globalAlpha = t < 2 && total > 1 ? .5 + Math.sin(performance.now() / 70) * .5 : 1;
  ctx.beginPath(); ctx.arc(x, py, 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color; ctx.font = F(12, 800); ctx.textAlign = 'center'; ctx.fillText(label, x, py + 4.5);
}
function drawShipIcon(x, y) { ctx.save(); ctx.translate(x, y); ctx.scale(.52, .52); blit('ship', 0, '#3f7bff', '#ff4a5c'); ctx.restore(); }

// ===== 標題、結束畫面（兩個平台共用，平台只管操作提示）=====
let titleRects = [];
function titleButtons() {   // 標題上的按鈕：上排兩種玩法、下排三個難度
  const y1 = H / 2 + 58, y2 = y1 + 62, out = [];
  MODES.forEach((m, i) => out.push({ kind: 'mode', key: m.key, x: W / 2 - 168 + i * 172, y: y1, w: 164, h: 46 }));
  DIFF_KEYS.forEach((k, i) => out.push({ kind: 'diff', key: k, x: W / 2 - 168 + i * 114.5, y: y2, w: 107, h: 40 }));
  if (mode === 'story' && maxCh() > 0) CHAPTERS.forEach((c, i) => out.push({ kind: 'ch', key: i, x: W / 2 - 168 + i * 57, y: y2 + 62, w: 51, h: 36 }));
  return out;
}
function titleTap(x, y) {   // 點到按鈕就切換，回傳 true（不開始遊戲）
  const b = titleButtons().find(r => x >= r.x - 3 && x <= r.x + r.w + 3 && y >= r.y - 5 && y <= r.y + r.h + 5);
  if (!b) return false;
  if (b.kind === 'mode') setMode(b.key); else if (b.kind === 'ch') setStartCh(b.key); else setDifficulty(b.key);
  sfx.pause();
  return true;
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function paintTitle(start, help) {
  const t = performance.now() / 1000, cx = W / 2;
  // 主角：一隻大蜜蜂慢慢飄，後面跟著一小隊
  glow(cx, H / 2 - 176, 130, '#ffb02e', .4);
  ctx.save(); ctx.translate(cx, H / 2 - 176 + Math.sin(t * 1.7) * 7); ctx.rotate(Math.sin(t * .9) * .05); ctx.scale(1.12, 1.12);
  blit('bossHive', Math.floor(t * 9) % 2, '#ffc22e', '#fff0c0'); ctx.restore();
  ['bee', 'flagger', 'boss', 'flagger', 'bee'].forEach((k, i) => {
    const p = CHAPTERS[0].pal[k], x = cx + (i - 2) * 76, y = H / 2 - 292 + Math.abs(i - 2) * 22 + Math.sin(t * 2 + i) * 4;
    glow(x, y, 24, p[0], .3);
    ctx.save(); ctx.translate(x, y); blit(k, Math.floor(t * 5 + i) % 2, p[0], p[1]); ctx.restore();
  });
  ctx.textAlign = 'center';
  ctx.font = F(58, 800);
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(8, 4, 20, .85)'; ctx.lineJoin = 'round'; ctx.strokeText('小蜜蜂', cx, H / 2 - 62);
  const g = ctx.createLinearGradient(0, H / 2 - 110, 0, H / 2 - 56);
  g.addColorStop(0, '#fff6c8'); g.addColorStop(.5, '#ffd43a'); g.addColorStop(1, '#ff8a1e');
  ctx.fillStyle = g; ctx.fillText('小蜜蜂', cx, H / 2 - 62);
  ctx.fillStyle = '#fff'; ctx.font = F(17, 700);
  ctx.globalAlpha = 0.65 + Math.sin(t * 3.4) * 0.35; ctx.fillText(start, cx, H / 2 - 14); ctx.globalAlpha = 1;
  const M = MODES.find(m => m.key === mode), d = diffCfg();
  ctx.fillStyle = '#c4d0ec'; ctx.font = F(12.5, 500);
  const chs = mode === 'story' && maxCh() > 0, from = chs && startCh > 0 ? `從第 ${startCh + 1} 章「${CHAPTERS[startCh].zh}」開始` : d.desc;
  ctx.fillText(mode === 'rush' ? `${M.desc}・${bestRush()}` : `${from}・最高 ${hiScore.toLocaleString('en-US')} 分`, cx, H / 2 + 34);
  for (const b of titleButtons()) {
    const lock = b.kind === 'ch' && b.key > maxCh();
    const on = b.kind === 'mode' ? b.key === mode : b.kind === 'ch' ? b.key === Math.min(startCh, maxCh()) : b.key === difficulty, col = b.kind === 'mode' ? (b.key === 'rush' ? '#ff7f98' : '#ffd84a') : b.kind === 'ch' ? CHAPTERS[b.key].ui : DIFFICULTIES[b.key].color;
    roundRect(b.x, b.y, b.w, b.h, 12);
    ctx.fillStyle = on ? 'rgba(255, 255, 255, .16)' : 'rgba(255, 255, 255, .05)'; ctx.fill();
    ctx.strokeStyle = on ? col : 'rgba(255, 255, 255, .22)'; ctx.lineWidth = on ? 2.5 : 1; ctx.stroke();
    ctx.fillStyle = on ? col : '#9aa6c4'; ctx.font = F(b.kind === 'mode' ? 16 : 15, on ? 800 : 600);
    ctx.globalAlpha = lock ? .4 : 1;
    ctx.fillText(b.kind === 'mode' ? MODES.find(m => m.key === b.key).zh : b.kind === 'ch' ? (lock ? '鎖' : String(b.key + 1)) : DIFFICULTIES[b.key].zh, b.x + b.w / 2, b.y + b.h / 2 + 5.5);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#8f9bbb'; ctx.font = F(12, 500);
  if (chs) ctx.fillText('從哪一章開始', cx, H / 2 + 175);
  help.forEach((s, i) => ctx.fillText(s, cx, H / 2 + (chs ? 246 : 188) + i * 18));
  drawBestLine(H / 2 + (chs ? 288 : 232));
}
function paintOver(again) {
  const win = mode === 'rush' && rushWin;
  ctx.fillStyle = 'rgba(4, 6, 18, 0.76)'; ctx.fillRect(VX, H / 2 - 150, VW, 306);
  ctx.textAlign = 'center';
  ctx.fillStyle = win ? '#ffe86a' : '#ff6f8c'; ctx.font = F(34, 800);
  ctx.fillText(win ? '六隻頭目全破！' : '遊戲結束', W / 2, H / 2 - 98);
  ctx.fillStyle = '#fff'; ctx.font = F(30, 800); ctx.fillText(score.toLocaleString('en-US'), W / 2, H / 2 - 54);
  ctx.fillStyle = '#c4d0ec'; ctx.font = F(14, 500);
  const ch = chapterCfg();
  if (mode === 'rush') ctx.fillText(win ? `總共 ${rushTime.toFixed(1)} 秒` : `打倒 ${rushKills} / ${BOSSES.length} 隻・${rushTime.toFixed(1)} 秒`, W / 2, H / 2 - 24);
  else ctx.fillText('到第 ' + stage + ' 關・' + ch.zh + '・擊落 ' + killCount + ' 隻', W / 2, H / 2 - 24);
  ctx.fillText('命中率 ' + Math.round(accuracy() * 100) + '%・無傷過關 ' + perfectCount + ' 次' + (grazeCount ? '・擦彈 ' + grazeCount : ''), W / 2, H / 2);
  if (score > sessionStartHi || (win && rushRecord)) {
    ctx.globalAlpha = 0.7 + Math.sin(performance.now() / 150) * 0.3;
    ctx.fillStyle = '#ffe86a'; ctx.font = F(20, 800); ctx.fillText('★ 新紀錄 ★', W / 2, H / 2 + 38);
    ctx.globalAlpha = 1;
  }
  const d = diffCfg();
  ctx.fillStyle = d.color; ctx.font = F(14, 700); ctx.fillText('難度　' + d.zh, W / 2, H / 2 + 76);
  ctx.fillStyle = '#c4d0ec'; ctx.font = F(14, 500); ctx.fillText(again, W / 2, H / 2 + 110);
}
function drawBestLine(y) {
  ctx.textAlign = 'center'; ctx.fillStyle = '#7f90b4'; ctx.font = F(11, 500);
  const acc = stats.bestAcc > 0 ? Math.round(stats.bestAcc * 100) + '%' : '—';
  ctx.fillText(`最遠第 ${stats.maxStage || 1} 關　最佳命中 ${acc}　打倒頭目 ${stats.bossKills} 隻　${APP_VERSION}`, W / 2, y);
}

// ===== 場地機關的畫法 =====
function drawGim() {
  for (const p of gim.pots) {
    glow(p.x, p.y, 34, '#ffb02e', .35 + (p.hit > 0 ? .4 : 0));
    ctx.strokeStyle = 'rgba(255, 220, 150, .35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(p.x, p.y - 14); ctx.lineTo(p.x, p.y - 46); ctx.stroke();
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(gim.t * 2 + p.ph) * .12); ctx.scale(1.15, 1.15); blit('pot', 0, '#d98a2e', '#ffd84a', p.hit > 0); ctx.restore();
  }
  for (const r of gim.rocks) {
    ctx.save(); ctx.translate(r.x, r.y); ctx.rotate(r.a);
    ctx.fillStyle = r.hit > 0 ? '#e9e2f5' : '#7d7490'; ctx.beginPath();
    r.pts.forEach((k, i) => { const a = i / r.pts.length * Math.PI * 2; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r.r * k, Math.sin(a) * r.r * k); });
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#2b2436'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.arc(-r.r * .3, -r.r * .35, r.r * .34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(20,14,30,.4)'; ctx.beginPath(); ctx.arc(r.r * .3, r.r * .2, r.r * .24, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(-r.r * .15, r.r * .42, r.r * .15, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  for (const p of gim.plates) {
    const x = p.x - p.w / 2, y = p.y - 8;
    ctx.fillStyle = p.hit > 0 ? '#eaf4ff' : '#63708c'; ctx.fillRect(x, y, p.w, 16);
    ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(x, y, p.w, 3);
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x, y + 12, p.w, 4);
    ctx.save(); ctx.beginPath(); ctx.rect(x + 6, y + 4, p.w - 12, 8); ctx.clip();
    ctx.fillStyle = '#e8b53a';
    for (let k = -1; k < p.w / 18 + 1; k += 2) { ctx.beginPath(); ctx.moveTo(x + k * 18, y + 12); ctx.lineTo(x + k * 18 + 9, y + 4); ctx.lineTo(x + k * 18 + 18, y + 4); ctx.lineTo(x + k * 18 + 9, y + 12); ctx.fill(); }
    ctx.restore();
  }
  if (gim.wind) {   // 風：一條一條的氣流
    ctx.strokeStyle = 'rgba(210, 236, 255, .28)'; ctx.lineWidth = 1.5;
    const span = W + 160;
    for (let i = 0; i < 16; i++) {
      const y = 60 + (i * 97) % 540, x = ((((i * 173 + gim.blow * (1 + (i % 3) * .4)) % span) + span) % span) - 80, len = 26 + Math.abs(gim.wind) * 34;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + len / 2, y - 4, x + len, y); ctx.stroke();
    }
  }
}
function drawNight() {   // 夜戰：只有飛機前面一片光，暗處只看得到眼睛
  const px = player.alive ? player.x : W / 2;
  ctx.save();
  ctx.translate(px, player.y - 170); ctx.scale(1, 1.75);
  const g = ctx.createRadialGradient(0, 0, 50, 0, 0, 190);
  g.addColorStop(0, 'rgba(1, 2, 10, 0)'); g.addColorStop(.5, 'rgba(1, 2, 10, .3)'); g.addColorStop(1, 'rgba(1, 2, 10, .93)');
  ctx.fillStyle = g; ctx.fillRect(-1200, -900, 2400, 1800);
  ctx.restore();
  for (const e of enemies) {
    if (!e.alive || (e.state === 'entering' && e.entryT < 0)) continue;
    glow(e.x - 4, e.y - 3, 7, '#ff5a5a', .8); glow(e.x + 4, e.y - 3, 7, '#ff5a5a', .8);
  }
}
function drawWindArrow() {
  const k = Math.max(-1, Math.min(1, gim.wind / 1.7)), x = W / 2, y = VY + 40;
  ctx.globalAlpha = .4 + .6 * Math.abs(k); ctx.strokeStyle = '#cfeaff'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(x - 26 * k, y); ctx.lineTo(x + 26 * k, y); ctx.lineTo(x + 26 * k - 7 * Math.sign(k), y - 5); ctx.moveTo(x + 26 * k, y); ctx.lineTo(x + 26 * k - 7 * Math.sign(k), y + 5); ctx.stroke();
  ctx.globalAlpha = 1;
}

// ===== 鍵盤（兩個平台都接；在電腦上從島上進來開的是手機版）=====
function releaseCharge() {   // 放開蓄力：夠久就發射
  const ok = state === 'playing' || state === 'boss' || state === 'challenge' || state === 'onslaught';
  if (chargeKey && ok && !paused && player.alive && chargeHoldTime >= CHARGE_MIN_TIME) fireChargedShot(Math.min(1, chargeHoldTime / CHARGE_FULL_TIME));
  chargeKey = false; chargeHoldTime = 0;
}
function bindKeys() {
  window.addEventListener('keydown', e => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'ArrowLeft' || k === 'a') keys.left = true;
    if (k === 'ArrowRight' || k === 'd') keys.right = true;
    if (k === ' ') { keys.fire = true; e.preventDefault(); }
    if (k === 'z' && !chargeKey) { chargeKey = true; chargeHoldTime = 0; }
    if (k === 'm') music.toggle();
    if (k === 'p' || k === 'Escape') togglePause();
    if (e.repeat) return;
    if (state === 'gameover' && (k === 'Enter' || k === ' ') && stateTimer > .4) { state = 'start'; stateTimer = 0; return; }
    if (state !== 'start') return;
    audio();
    const turn = (list, cur, d) => list[(list.indexOf(cur) + d + list.length) % list.length];
    if (k === 'Enter' || (k === ' ' && stateTimer > .3)) { keys.fire = false; startGame(); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { setDifficulty(turn(DIFF_KEYS, difficulty, k === 'ArrowLeft' ? -1 : 1)); sfx.pause(); }
    else if (k >= '1' && k <= '6' && mode === 'story') { setStartCh(+k - 1); sfx.pause(); }
    else if (k === 'ArrowUp' || k === 'ArrowDown') { setMode(turn(MODES.map(m => m.key), mode, 1)); sfx.pause(); }
  });
  window.addEventListener('keyup', e => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'ArrowLeft' || k === 'a') keys.left = false;
    if (k === 'ArrowRight' || k === 'd') keys.right = false;
    if (k === ' ') keys.fire = false;
    if (k === 'z') releaseCharge();
  });
}

// ===== 手指、滑鼠（兩個平台都接）=====
let aimX = null;   // 飛機要去的位置（遊戲座標）；沒有手指／滑鼠時是 null
function pressAt(x, y) {   // 按下去：標題＝選玩法或開始、暫停＝繼續、遊戲中＝移動＋連射
  audio();
  if (paused) { togglePause(); return; }
  if (state === 'gameover') { if (stateTimer > 0.4) { state = 'start'; stateTimer = 0; } return; }
  if (state === 'start') { if (!titleTap(x, y) && stateTimer > 0.25) startGame(); return; }
  aimX = x; keys.fire = true;
}
function bindPointer() {
  const at = t => toGame(t.clientX, t.clientY);
  // targetTouches＝只看落在畫布上的手指（按著「蓄力」的那根不算）
  cv.addEventListener('touchstart', e => { e.preventDefault(); const p = at(e.targetTouches[0]); pressAt(p.x, p.y); }, { passive: false });
  cv.addEventListener('touchmove', e => { e.preventDefault(); if (keys.fire) aimX = at(e.targetTouches[0]).x; }, { passive: false });
  const up = e => {
    e.preventDefault();
    if (e.targetTouches && e.targetTouches.length) { aimX = at(e.targetTouches[0]).x; return; }   // 還有別根手指：改跟它
    aimX = null; keys.fire = false;
  };
  cv.addEventListener('touchend', up, { passive: false });
  cv.addEventListener('touchcancel', up, { passive: false });
  // 滑鼠：移過去飛機就跟過去，按住連射
  cv.addEventListener('mousedown', e => { if (e.button) return; e.preventDefault(); try { window.focus(); } catch (err) {} const p = at(e); pressAt(p.x, p.y); });
  cv.addEventListener('mousemove', e => { if (inGameState() && !paused) aimX = at(e).x; });
  cv.addEventListener('mouseleave', () => { aimX = null; });
  window.addEventListener('mouseup', () => { keys.fire = false; });
}
function steer(step) {
  if (keys.left || keys.right) {   // 用鍵盤就聽鍵盤的
    aimX = null;
    player.x += ((keys.right ? 1 : 0) - (keys.left ? 1 : 0)) * PLAYER_SPEED * 1.2 * step;
  } else if (aimX !== null) {
    const m = PLAYER_SPEED * 2.5 * step;
    player.x += Math.max(-m, Math.min(m, aimX - player.x));
  }
}
function pauseOnBlur() {
  document.addEventListener('visibilitychange', () => { if (document.hidden && inGameState() && !paused) togglePause(); });
  window.addEventListener('blur', () => { if (inGameState() && !paused) togglePause(); });
}

// ===== 主迴圈 =====
function loop(t) {
  if (needFit) { needFit = false; fitCanvas(); }
  const dt = Math.min(0.05, (t - lastTime) / 1000 || 0);
  lastTime = t;
  slowmo = Math.max(0, slowmo - dt);
  update(slowmo > 0 ? dt * 0.3 : dt);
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
