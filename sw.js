/* Columbia County Live — service worker (X20 Round 4: "It works out there")
// v93 = Kneeland Brothers LLC takes Founding Sponsor Spot 2 (Matt Kneeland said yes Nov 16): Spot 2 panel cell with logo, FS medallion and Malarkey Certified Contractor line, tap-to-open full card (pv-sheet), Local Services directory listing right after Oregon Trail Lanes (no map pin, no verified coordinates), Community Partners wall entry; counts read 2 filled / 1 open; CSS gains the ribbon placement block (directory ribbons over the photo top-left, never crowding a phone number); SW ccl-v272, cache-bust ?v=93
 *
 * Makes the page an offline-capable, instant-return app for a river corridor
 * with real dead zones. Strategy by request kind — live data is NEVER cached:
 *
 *  - Navigations, shell code (CSS/JS), the county GeoJSON, the manifest:
 *    network-first, cache fallback — freshest code wins when there's signal,
 *    the last good copy carries you when there isn't.
 *  - data/*.json snapshots: network-first, cache fallback. What you see
 *    offline is the last real collection, still stamped with its true
 *    collection time; the freshness board shows its real, growing age.
 *    The snapshots are carried forward across version bumps, so an
 *    offline launch right after an update still has them.
 *  - Images and icons: the shell's own art is precached with the shell
 *    and served cache-first; every other image is stale-while-revalidate
 *    — a photo or logo swapped at the same URL shows its last copy once,
 *    then the new one, and can never stay stuck on the old file all
 *    version long.
 *  - Versioned library CDNs (Leaflet, Google Fonts): cache-first, refreshed
 *    in the background.
 *  - Everything else cross-origin (NWS, USGS, ADS-B, the ISS feed, map
 *    tiles, radar): NOT intercepted. Offline, those feeds simply fail and
 *    their panels say so — nothing is faked, nothing pretends to be live.
 */
'use strict';

// v188 = READER SUPPORT LIVE (Travis approved, 2026-12-02): homepage support card in Today directly below the events scroller (Powered by readers like you; Campbell-approved wording + for-profit disclosure; EN+ES strings in LANG_ES) linking to the new support.html page, which carries the live Stripe supporter links (Monthly Supporter $1 + $5, pay-what-you-want one-time). Cache-bust style ?v=208, app ?v=194, SHELL stamps match
// v189 = PREMIUM SUPPORTER TIER (Travis approved, 2026-12-02): support.html monthly row gains the $20 Premium Supporter chip, wired to the new $20/mo Stripe subscription link (full voluntary-contribution description); monthly amount grid 2 -> 3 columns, $5 stays pre-selected as Most popular. support.html + sw.js only; cache-bust stamps unchanged (style ?v=208, app ?v=194)
// v190 = GROUP WATCH BATCH (Travis approved, 2026-12-02): 9 community-events records from the Dec 2 evening group watch (SHHS Safe and Sober Holiday Bazaar & Bake Sale Dec 5, Christmas Bingo at Crooked Creek Brewery Dec 6, Teddy Bear Tea Party Dec 19, Iron Sides Animal Rescue $500 Visa Card Raffle, Pokemon TCG Open Play Wednesdays x5) with openly licensed Wikimedia photos and credits on the cards, plus two Community Help entries (free medical supplies offer in Family & health; Busy Bee Community Crew free store in Money & housing) with EN+ES strings dirfh25desc/dirfh26desc. Cache-bust app ?v=195, style stays ?v=208
// v191 = LITTLE SPROUTS (Travis approved, 2026-12-02): Creekside Junior Academy Little Sprouts winter classes record (series starts Tue Jan 12, 2027, runs through Mar 17) added with the house paper-cutout illustration as placeholder (separate-agent verified before publish; organizer photo ask prepared, swaps in on arrival). Held back from v190 pending that verification. Cache-bust unchanged (app ?v=195, style ?v=208)
// v192 = LANDGREN SANTA PHOTOS (Travis approved, 2026-12-03): Santa Photos at Landgren Tree Farm record (Sat Dec 5, 12-2 PM, Warren) added from the Dec 3 group watch, with a public-domain U.S. Navy Santa photo from Wikimedia Commons, credit carried on the card. Cache-bust app ?v=196, style ?v=209
var VERSION = 'ccl-v304'; // Events & News order (add-event, news scroller, sponsor spot 1, Featured Local, events) + one 16px neighbour rhythm on Today/Events & News incl. newsletter card (Travis Dec 29, 2026); cache-bust style/app ?v=304, tab-news ?v=22
// var VERSION = 'ccl-v274'; // v252 = Dec 21 editor copy fixes (Travis authorized): support scale line, school winter-break board, em-dash sweep of visible copy; cache-bust style/app ?v=252 // v240 = Best Coast Heating free directory listing Dec 18, 2026 (owner Jacob Prickett asked in Columbia County Businesses; photo from his own site; cache-bust style/app ?v=241) // v239 = 10 small original stories sprint Dec 18, 2026 (Travis approved all 10); tab-news sort by published_at, cache-bust style/app ?v=239, tab-news ?v=14 // v229 = aggregated news removal Dec 17, 2026: 26 aggregated records removed, own originals only; cache-bust style/app ?v=229, tab-news ?v=11 // v222 = news merge index-0 dedupe fix (Watchdog Dec 13); cache-bust ?v=223 // // v221 = tab-news loads after its section (desktop parser-block fix, Watchdog Dec 13); cache-bust ?v=221 // // v220 = Watchdog Dec 13 QC fixes: exclusive featured-flag merge, caps headline normalization, story-cluster dedupe, fundraising label, sponsor-logo/empty-src/icon fixes; cache-bust ?v=220 // // v219 = GABLE ROAD ODOT UPDATE (Travis approved Dec 11, 2026): ODOT answers added to the Dec 5 Gable Road story with Updated Dec. 11 line, stale non-response text removed, dek/body relative dates fixed to early December. Cache-bust style/app ?v=219, SHELL stamps aligned  // v218 = EVENT EXPIRY FIXES (Travis approved, Dec 11, 2026): featured-event slot now skips past/undated events (today-or-later Pacific, matching every other list); community-events.json pruned 65->26 past entries removed with recurring fail-soft fetcher prune. Cache-bust style/app ?v=218, SHELL stamps aligned // v217 = GABLE READER RULE-LINE CLEANUP (Dec 5, 2026): stripped the trailing markdown horizontal-rule line from the Gable record summary in data/news-extra.json and its news.json mirror, so the in-site reader no longer renders a stray --- paragraph after the final text paragraph (the per-story page generator already dropped it); data-only fix, no story words changed // v216 = GABLE DOC PLACEMENT (Travis, Dec 5, 2026): the six document figures no longer stack - the two dense passages were split at claim boundaries (paragraph breaks only, story text verbatim) and each figure re-anchored to the paragraph carrying its own claim, so the story reads text, its document, text, its document in the in-site reader and on the story page // v215 = GABLE ROAD DOCUMENTARY EVIDENCE (Travis, Dec 5, 2026): the featured story now carries six verified document crops inline, each with caption + source line, in the in-site reader (tab-news.js doc figures) and on the per-story page (generator docs support): Memo #2 Table 4 with the 45 total highlighted, the crash-rate passage + Table 5 (0.862 highlighted), the SPIS Top 5% bullet, the NWACT $500,000/$3,500,000 listing, and the city's 2023 application passages (most heavily used / over 400 low-income residents / dangerous stretch of road / need immediate safety improvements). Highlights sit on the claim lines only, drawn on the render layer; two rounds of separate-agent verification PASS. Cache-bust style ?v=225, tab-news ?v=6 // v214 = GABLE ROAD HERO TITLE FIX (Travis, Dec 5, 2026): live QC of the v211 hero showed the desktop story reader (max-width 1200px views, .news-story-img capped at 340px, cover-cropped) slicing the baked title band in half - the band moved down into the crop-safe zone (y 242-380 of 900) and the Safeway and high-school pills re-seated below it; title and subline now survive BOTH the 16/9 featured card and the desktop reader crop, verified from live screenshots at 390 and 1280. Fresh separate-agent verification PASS on the revised graphic. // v213 = SHARE BUTTON POLISH (phase 1 follow-up): the scroller-card Share pill hugs its content (align-self:flex-start) instead of stretching across the card. Cache-bust style ?v=224 // v212 = PER-STORY PAGES (Travis approved, Dec 5, 2026): every story gets a pre-rendered page at /stories/<slug>/ (Patch-style article page, NewsArticle JSON-LD, full OG/Twitter head), generated from the news data by tools/generate_story_pages.py inside the fetcher cycle; share buttons now point at the story page and a ?s=<slug> link forwards to it; sitemap.xml covers the story pages, sitemap-news.xml + feed.xml (RSS) join it; index gains the RSS alternate link. Cache-bust tab-news ?v=5
var STATIC_CACHE = VERSION + '-static';
var DATA_CACHE = VERSION + '-data';
var LIB_CACHE = VERSION + '-lib';

var SHELL = [
  './',
  'index.html',
  'style.css?v=304',
  'app.js?v=304',
  'img/ccl-white-menu.png',
  'tab-news.js?v=22',
  'offline-map/offline-map.css',
  'offline-map/offline-map.js',
  'offline-map/vendor/maplibre-gl.css',
  'offline-map/vendor/maplibre-gl.js',
  'offline-map/vendor/pmtiles.js',
  'offline-map/glyphs/Noto Sans Regular/0-255.pbf',
  'offline-map/glyphs/Noto Sans Regular/256-511.pbf',
  'offline-map/glyphs/Noto Sans Regular/512-767.pbf',
  'offline-map/glyphs/Noto Sans Regular/768-1023.pbf',
  'offline-map/glyphs/Noto Sans Regular/1024-1279.pbf',
  'offline-map/glyphs/Noto Sans Regular/1280-1535.pbf',
  'offline-map/glyphs/Noto Sans Regular/1536-1791.pbf',
  'offline-map/glyphs/Noto Sans Regular/1792-2047.pbf',
  'offline-map/glyphs/Noto Sans Regular/2048-2303.pbf',
  'offline-map/glyphs/Noto Sans Regular/8192-8447.pbf',
  'offline-map/glyphs/Noto Sans Regular/8448-8703.pbf',
  'offline-map/glyphs/Noto Sans Medium/0-255.pbf',
  'offline-map/glyphs/Noto Sans Medium/256-511.pbf',
  'offline-map/glyphs/Noto Sans Medium/512-767.pbf',
  'offline-map/glyphs/Noto Sans Medium/768-1023.pbf',
  'offline-map/glyphs/Noto Sans Medium/1024-1279.pbf',
  'offline-map/glyphs/Noto Sans Medium/1280-1535.pbf',
  'offline-map/glyphs/Noto Sans Medium/1536-1791.pbf',
  'offline-map/glyphs/Noto Sans Medium/1792-2047.pbf',
  'offline-map/glyphs/Noto Sans Medium/2048-2303.pbf',
  'offline-map/glyphs/Noto Sans Medium/8192-8447.pbf',
  'offline-map/glyphs/Noto Sans Medium/8448-8703.pbf',
  'manifest.webmanifest',
  'county.geojson',
  'img/hero-vernonia.jpg',
  'img/card-bridge-pano.jpg',
  'img/card-ship.jpg',
  'img/card-ferry.jpg',
  'img/card-courthouse.jpg',
  'img/card-dock.jpg',
  'img/card-fish.jpg',
  'img/card-pier.jpg',
  'img/featured-vintage.jpg',
  'img/cascade-thumb.jpg',
  'img/cascade-thumb-mobile.jpg',
  'img/tillamook-lighthouse.jpg',
  'preview-fish-jump.jpg',
  'preview-icon-anchor.jpg',
  'preview-icon-plunk.jpg',
  'preview-icon-steel.jpg',
  'preview-icon-troll.jpg',
  'img/icon-192.png',
  'img/icon-512.png',
  'img/icon-maskable-512.png',
  'img/icons/icon-logo-courthouse.png',
  'img/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(function (cache) {
        // One missing file must never block the whole install.
        return Promise.all(SHELL.map(function (u) {
          // cache:'reload' — the precache must come from the network, not
          // the HTTP cache (GitHub Pages serves everything max-age=600):
          // on a fast redeploy, the previous version's files could
          // otherwise be filed under this version's cache name.
          return cache.add(new Request(u, { cache: 'reload' }))
            .catch(function () { /* shell fills in lazily too */ });
        }));
      })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    carryDataForward()
      .then(function () { return caches.keys(); })
      .then(function (keys) {
        return Promise.all(keys
          .filter(function (k) {
            return k.indexOf('ccl-') === 0 &&
              [STATIC_CACHE, DATA_CACHE, LIB_CACHE].indexOf(k) === -1;
          })
          .map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

/* The data cache holds the last real snapshots — the offline lifeline.
 * A version bump must not wipe it: before the old caches are deleted,
 * copy the newest old data cache's entries into this version's data
 * cache, without overwriting anything this version already collected. */
function carryDataForward() {
  return caches.keys().then(function (keys) {
    var old = keys.filter(function (k) {
      return /^ccl-v\d+-data$/.test(k) && k !== DATA_CACHE;
    }).sort(function (a, b) { return versionNum(b) - versionNum(a); });
    if (!old.length) return null;
    return Promise.all([caches.open(old[0]), caches.open(DATA_CACHE)])
      .then(function (pair) {
        var from = pair[0], to = pair[1];
        return from.keys().then(function (reqs) {
          return Promise.all(reqs.map(function (req) {
            return to.match(req).then(function (hit) {
              if (hit) return null;
              return from.match(req).then(function (res) {
                return res ? to.put(req, res) : null;
              });
            });
          }));
        });
      })
      .catch(function () { /* a failed carry costs freshness, never the update */ });
  });
}

function versionNum(cacheName) {
  var m = /ccl-v(\d+)/.exec(cacheName);
  return m ? parseInt(m[1], 10) : 0;
}

function networkFirst(request, cacheName, navFallback) {
  return caches.open(cacheName).then(function (cache) {
    return fetch(request).then(function (fresh) {
      if (fresh && fresh.ok) cache.put(request, fresh.clone());
      return fresh;
    }).catch(function (err) {
      return cache.match(request).then(function (hit) {
        if (hit) return hit;
        if (navFallback) return cache.match('index.html');
        throw err;
      });
    });
  });
}

function cacheFirst(request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (fresh) {
        if (fresh && fresh.ok) cache.put(request, fresh.clone());
        return fresh;
      });
    });
  });
}

function staleWhileRevalidate(request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (hit) {
      var network = fetch(request).then(function (fresh) {
        if (fresh && fresh.ok) cache.put(request, fresh.clone());
        return fresh;
      }).catch(function () { return hit; });
      return hit || network;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  if (url.origin === self.location.origin) {
    if (url.pathname.indexOf('/data/') !== -1 && /\.json$/.test(url.pathname)) {
      event.respondWith(networkFirst(request, DATA_CACHE, false));
    } else if (/\.(?:png|jpe?g|gif|svg|webp|ico)$/.test(url.pathname)) {
      // Shell art is precached with the shell and changes only on a
      // version bump: cache-first. Every other image (background photos,
      // sponsor logos, directory photos — anything swapped in place)
      // revalidates in the background, so a same-URL swap lands on the
      // next view instead of staying stuck for the whole version.
      if (SHELL.indexOf(url.pathname.slice(1)) !== -1) {
        event.respondWith(cacheFirst(request, STATIC_CACHE));
      } else {
        event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
      }
    } else {
      // The cached index.html fallback is for the app itself only. A
      // failed navigation to any other page falls back to that page's
      // own cached copy, or fails honestly — never to the app shell.
      var shellNav = request.mode === 'navigate' &&
        (url.pathname === '/' || url.pathname === '/index.html');
      event.respondWith(networkFirst(request, STATIC_CACHE, shellNav));
    }
  } else if (url.hostname === 'unpkg.com' ||
             url.hostname === 'fonts.googleapis.com' ||
             url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request, LIB_CACHE));
  }
  /* Every other cross-origin request — NWS, USGS, ADS-B, ISS, map tiles,
     radar — goes straight to the network, uncached and unfaked. */
});
