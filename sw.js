const CACHE = 'shakhes-planner-v1.22.5';
const FILES = [
  './manifest.json',
  './icon.svg',
  './apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    // v1.22.4: صفحه اجباری است؛ اگر نرسد نصب ناموفق می‌شود و نسخه‌ی قبلی با کش سالمش می‌ماند.
    // بقیه‌ی فایل‌ها اختیاری‌اند. cache:'reload' تا فایل کهنه از کش HTTP (۱۰ دقیقه در GitHub Pages) وارد نشود.
    fetch(new Request('./index.html', { cache: 'reload' })).then(res => {
      if (!res.ok) throw new Error('index.html ' + res.status);
      return caches.open(CACHE).then(cache => Promise.all([cache.put('./', res.clone()), cache.put('./index.html', res)])
        .then(() => Promise.all(FILES.map(f => cache.add(new Request(f, { cache: 'reload' })).catch(() => null)))));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    // فقط کش‌های قدیمی همین اپ؛ دامنه با اپ‌های دیگر مشترک است
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith('shakhes-planner-') && k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// v1.22.2 — کار با اینترنت مختل (همان درس PFM v1.38.2/v1.38.3): اگر اینترنت وصل باشد ولی سایت یا
// فونت گوگل جواب ندهد (نه پاسخ، نه خطا)، قبلاً صفحه تا ابد سفید می‌ماند. حالا حداکثر NET_TIMEOUT_MS
// منتظر شبکه می‌مانیم و بعد نسخه‌ی کش‌شده نشان داده می‌شود؛ دریافت از شبکه در پس‌زمینه ادامه دارد.
const NET_TIMEOUT_MS = 4000;

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  const host = new URL(url).hostname;
  if (new URL(url).search.startsWith('?u=')) return;   // دریافت نسخه‌ی تازه (fetchNewVersion): همیشه مستقیم از شبکه، نه از کش و نه در کش

  // version.json: همیشه شبکه، بدون کش (قبلاً هر ?t= تازه جدا در کش ذخیره می‌شد و کش را پر می‌کرد)
  if (new URL(url).pathname.endsWith('/version.json')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }));
    return;
  }

  // فونت Vazirmatn از Google Fonts: اول کش؛ اگر کش نبود، شبکه تا NET_TIMEOUT_MS و بعد CSS خالی (فونت پیش‌فرض).
  // درخواست با mode:'cors' تا پاسخ opaque نباشد و واقعاً کش شود (قبلاً هرگز کش نمی‌شد).
  if (host === 'fonts.googleapis.com' || host === 'fonts.gstatic.com') {
    const orig = e.request;
    const net = fetch(new Request(url, { mode: 'cors', credentials: 'omit' }))
      .catch(() => fetch(orig))
      .then(r => {
        if (r && r.status === 200) { const c = r.clone(); caches.open(CACHE).then(cache => cache.put(url, c)); }
        return r;
      });
    e.respondWith(caches.match(url).then(cached => cached || new Promise(resolve => {
      let done = false;
      const giveUp = () => {
        if (done) return; done = true;
        resolve(host === 'fonts.googleapis.com'
          ? new Response('', { headers: { 'Content-Type': 'text/css' } })
          : Response.error());
      };
      net.then(r => { if (!done) { done = true; resolve(r); } }, giveUp);
      setTimeout(giveUp, NET_TIMEOUT_MS);
    })));
    e.waitUntil(net.catch(() => {}));
    return;
  }

  // صفحه: اول شبکه (تا آپدیت فوراً دیده شود)، ولی حداکثر NET_TIMEOUT_MS؛ بعد از آن یا با خطای شبکه، نسخه‌ی کش‌شده.
  if (e.request.mode === 'navigate' || e.request.destination === 'document') {
    const req = e.request;
    const net = fetch(req).then(res => {
      if (res && res.status === 200) { const copy = res.clone(); caches.open(CACHE).then(cache => cache.put(req, copy)); }
      return res;
    });
    const fromCache = () => caches.match(req).then(c => c || caches.match('./index.html')).then(c => c || caches.match('./'));
    e.respondWith(new Promise(resolve => {
      let settled = false;
      net.then(r => {
                 if (settled) return;
                 if (r.status < 400) { settled = true; resolve(r); return; }
                 // v1.22.5: خطای سرور (مثل 503) هم مثل قطع شبکه است؛ اگر کش سالم هست همان باز شود
                 fromCache().then(c => { if (!settled) { settled = true; resolve(c || r); } });
               },
               () => fromCache().then(c => { if (!settled) { settled = true; resolve(c || Response.error()); } }));
      setTimeout(() => {
        if (settled) return;
        fromCache().then(c => { if (c && !settled) { settled = true; resolve(c); } });
      }, NET_TIMEOUT_MS);
    }));
    e.waitUntil(net.catch(() => {}));
    return;
  }

  // Cache-first for everything else (icons, manifest, etc.),
  // storing successful responses so they are actually available offline.
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(networkResponse => {
        if (networkResponse && networkResponse.ok && networkResponse.type !== 'opaque') {
          const copy = networkResponse.clone();
          caches.open(CACHE).then(cache => cache.put(e.request, copy));
        }
        return networkResponse;
      });
    })
  );
});
