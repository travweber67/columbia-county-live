/* Columbia County Live — service worker (X20 Round 4: "It works out there")
// v93 = Kneeland Brothers LLC takes Founding Sponsor Spot 2 (Matt Kneeland said yes Nov 16): Spot 2 panel cell with logo, FS medallion and Malarkey Certified Contractor line, tap-to-open full card (pv-sheet), Local Services directory listing right after Oregon Trail Lanes (no map pin, no verified coordinates), Community Partners wall entry; counts read 2 filled / 1 open; CSS gains the ribbon placement block (directory ribbons over the photo top-left, never crowding a phone number); SW ccl-v93, cache-bust ?v=93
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
var VERSION = 'ccl-v211'; // v211 = GABLE ROAD HERO (Travis, Dec 5, 2026): the featured Gable Road story map rebuilt as a thumbnail-style hero per Travis's concept - zoomed-out Esri/Maxar satellite frame, Gable Road highlighted in house orange from St. Helens High School past Walmart to its Old Portland Road junction, Highway 30 in blue across the full frame, the two crossing in an X at the ringed intersection, baked title THE COUNTY'S MOST DANGEROUS INTERSECTION / A $4 Million Fix. Just Sitting There. Separate-agent verification: first pass REJECTED (orange line stopped short of the right edge - OSM Gable Road truly ends at the Old Portland Rd junction), fixed by reframing the east edge to that junction; second pass PASS. Prior gable-road-map.jpg kept in place as fallback. // v210 = SHARE BUTTONS + STORY DEEP LINKS (Travis, Dec 5, 2026): every story card (featured, scroller, grid) gains a Share button in the house pill style - navigator.share with headline, dek and the story's deep link, clipboard fallback that flips the label to 'Link copied'; every story carries a stable slug kept in data/news-extra.json (hand-kept, fetcher-preserved; news-feed-only stories hold slug stubs there) - the Gable Road exclusive is /?s=gable-road-light - and /?s=<slug> loads the Events & News tab with that story open in the reader (featured story opens its reader); unknown slugs load the site normally. Cache-bust style ?v=223, tab-news ?v=4 // v209 = GABLE ROAD IMAGE SWAP (Travis, Dec 5, 2026): the featured Gable Road story trades the honest-but-generic Famartin file photo (a New Jersey signal) for a rung-3 map graphic of the actual intersection - annotated Esri/Maxar satellite view of US 30 & Gable Rd with Safeway, Walmart and the rail crossing labeled, road data (c) OpenStreetMap contributors; two rounds of separate-agent (Lens) verification - v3 rejected for swapped road labels, v4 passed. img_origin licensed, credit on the page. Old gable-road-signal.jpg file kept in place, unreferenced by this story. // v208 = CALENDAR COMPACT (Travis, Dec 5, 2026): the Events calendar list groups its cards by day and flows the day groups two-across on desktop (a day group never splits), and event photos shrink from full-width heroes to 140px thumbnails beside the card text with the credit under the thumb; the phone list is unchanged. Cache-bust style ?v=222, app ?v=209 // v207 = FEATURED CARD FIX: the v206 underglow rule (class-only) lost to the view-scoped house .card shadow and the template's .btn-gold class does not exist in the live stylesheet - the underglow is now ID-scoped (#home-news-feature / #tab-news-card) and the Read button carries its own gold pill styling in the founding badge gold family. Cache-bust style ?v=221 // v206 = FIRST FEATURED EXCLUSIVE (Travis approved, Dec 5, 2026): the Gable Road signal story (CCL original, full text in data/news-extra.json, flagged featured) leads via the featured card ported from the approved template - mounted up front on the home screen and at the head of the Events & News tab Local News section, pulled out of the scroller pool, wearing the Exclusive badge + orange underglow; its button opens the in-place reader with the full story and the honest file-photo credit (Famartin, CC BY-SA 4.0, Wikimedia Commons - a New Jersey signal, NOT Gable Road). Cache-bust style ?v=220, tab-news ?v=3 // v205 = NEWS SECTION FIX PASS (Travis review, Dec 5, 2026): desktop top-stories arrows are always-visible round buttons inside the rail (the v144 gutter glyphs were clipped by the section card); the More local news grid opens at 3 rows behind a See more button; the section drops its giant container card and whole-section hover lift - story cards float on the page background, each wearing the marbled paint; own-source originals get an Exclusive badge + orange underglow. Cache-bust style ?v=219, tab-news ?v=2 // v204 = LOCAL NEWS SECTION, EVENTS AND NEWS TAB (Travis approved Dec 5, 2026): the tab gains a Local News card - top-5 arrow scroller + picture-card grid with See more, rendered by new tab-news.js from data/news.json + data/news-extra.json; the featured-story card from the approved template is deliberately NOT mounted (banked for the gated-woods launch). New tab-news.js ?v=1 joins SHELL; cache-bust app ?v=208, style ?v=218 // v203 = EVENTS & NEWS RENAME, missed-string fix: one rendered app.js string (pin-yours hint, EN + ES) still carried the old Events & More name; cache-bust app ?v=207 // v202 = EVENTS & NEWS RENAME (Travis, 2026-12-05): the Events & More tab/view is renamed Events & News everywhere it renders (tab bar, drawer, view heading, section-sponsor copy; EN + ES) now that the view carries the news stories alongside the events; app.js changed, cache-bust app ?v=206 // v200 = SERIES KEY FIX (2026-12-04): v199 grouped the Grange Santa series but split library series in two - the municipal feed leaves location empty while community records carry the full address, so one series wore two keys. The key is now normalized title + venue (location's name part, source as fallback). SW ccl-v200, cache-bust app ?v=204, style ?v=216
var STATIC_CACHE = VERSION + '-static';
var DATA_CACHE = VERSION + '-data';
var LIB_CACHE = VERSION + '-lib';

var SHELL = [
  './',
  'index.html',
  'style.css?v=208',
  'app.js?v=194',
  'tab-news.js?v=4',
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
