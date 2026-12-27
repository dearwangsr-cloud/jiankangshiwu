/* 健康食物库 Service Worker
 * 页面采用 Network First：联网时直接请求 Netlify 最新 index.html；
 * 网络不可用时回退至上次成功缓存的页面。
 */
'use strict';

const CACHE_PREFIX = 'healthy-food-library-';
const CACHE_VERSION = 'v1';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const APP_SHELL_URL = new URL('./', self.registration.scope).href;
const INDEX_URL = new URL('index.html', self.registration.scope).href;
const MANIFEST_URL = new URL('manifest.json', self.registration.scope).href;
const ICON_URL = new URL('icon.svg', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // 单个资源缓存失败不应阻止 Worker 安装；首次正常联网打开时会尽力缓存页面。
    const urls = [APP_SHELL_URL, INDEX_URL, MANIFEST_URL, ICON_URL];
    await Promise.all(urls.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response && response.ok) await cache.put(url, response.clone());
      } catch (_) {
        // 忽略单项缓存错误，保留 Worker 安装流程。
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) return caches.delete(key);
      return Promise.resolve(false);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;
  if (!requestUrl.href.startsWith(self.registration.scope)) return;

  // HTML 页面：网络优先，且使用 no-store 避免浏览器 HTTP 缓存遮蔽 Netlify 新部署。
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const networkResponse = await fetch(request, { cache: 'no-store' });
        if (!networkResponse || !networkResponse.ok) throw new Error('Network response was not OK');

        // 更新根路径与 index.html 两个离线入口，便于不同浏览器的启动 URL 命中缓存。
        await Promise.all([
          cache.put(APP_SHELL_URL, networkResponse.clone()),
          cache.put(INDEX_URL, networkResponse.clone())
        ]);
        return networkResponse;
      } catch (_) {
        const cached = await cache.match(request) || await cache.match(APP_SHELL_URL) || await cache.match(INDEX_URL);
        if (cached) return cached;
        return new Response('当前处于离线状态，且尚无可用的页面缓存。请联网后重新打开健康食物库。', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  // 图标与清单使用缓存优先，缺失时请求网络并缓存。
  if (requestUrl.href === MANIFEST_URL || requestUrl.href === ICON_URL) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok) await cache.put(request, response.clone());
        return response;
      } catch (_) {
        return new Response('', { status: 504, statusText: 'Offline' });
      }
    })());
  }
});
