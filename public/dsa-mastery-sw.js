const CACHE_PREFIX = 'dsa-mastery-shell-'
const CACHE = `${CACHE_PREFIX}v3`
const SHELL = [
  '/one-dsa/dsa-mastery/',
  '/one-dsa/dsa-mastery/index.html',
  '/one-dsa/dsa-mastery.webmanifest',
]

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      ),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const requestUrl = new URL(event.request.url)
  if (requestUrl.origin !== self.location.origin) return
  const isMastery = requestUrl.pathname.startsWith('/one-dsa/dsa-mastery/')
  const isAsset = requestUrl.pathname.startsWith('/one-dsa/assets/')
    || requestUrl.pathname === '/one-dsa/dsa-mastery.webmanifest'
  if (!isMastery && !isAsset) return

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE).then((cache) => cache.put(event.request, clone))
          }
          return response
        })
        .catch(async () => {
          const cached = await caches.match(event.request)
          return cached || caches.match('/one-dsa/dsa-mastery/')
        }),
    )
    return
  }

  event.respondWith(
    caches.match(event.request).then(
      (cached) =>
        cached ||
        fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE).then((cache) => cache.put(event.request, clone))
          }
          return response
        }),
    ),
  )
})
