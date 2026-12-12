'use strict';
// 離線快取：HTML 走「網路優先」（有網拿最新版），其餘「快取優先」
// 改版時把 VER +1（＝build 號；game.js 的 APP_VERSION 與兩檔 HTML 的 game.js?v= 也要一起），
// 舊快取會自動清掉
const VER = 9;
const CACHE = 'bee-v' + VER;
const ASSETS = [
  './',
  './index.html',
  './mobile.html',
  './game.js?v=' + VER,     // URL 帶版本：HTTP 快取不可能拿舊 game.js 配新 HTML
  './manifest.json',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    // cache:'reload' 繞過 HTTP 快取（GitHub Pages 的 max-age=600），裝進去的一定是這一版
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

// 同一個網域（garychiang23-creator.github.io）還有家裡其他網頁（行程、帳本、其他遊戲），
// Cache Storage 是整個網域共用的：只刪自己的舊版，別人的快取不碰。
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('bee-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const isHtml = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (isHtml) {
    e.respondWith(
      // 一定要用 cache:'reload'：GitHub Pages 對 HTML 送 max-age=600，
      // 單純 fetch(req) 會吃 HTTP 快取，network-first 就形同虛設
      fetch(new Request(req.url, { cache: 'reload', credentials: 'same-origin' }))
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req).then(r => r || caches.match('./mobile.html')))
    );
  } else {
    e.respondWith(
      caches.match(req).then(r => r || fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }))
    );
  }
});
