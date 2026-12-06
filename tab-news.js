/* LIVE renderer (Dec 5, 2026) for the Local News section in the
   Events & News tab — Columbia County Live. Travis approved the template
   from the ccl-previews build the same day; the featured-story card
   is deliberately NOT part of this build (banked for the
   first featured exclusive (the Gable Road signal story, Dec 5, 2026):
   the story flagged "featured" in the data is pulled out of the
   scroller/grid pool and leads via the featured card, mounted up front
   on the home screen (#home-news-feature) and at the head of this
   section (#tab-news-feature); its button opens the in-place reader
   with the full text. Ported from the approved ccl-news-tab-preview
   template onto this live renderer (fix-pass machinery preserved).
   Data: merges data/news.json (the live feed) with data/news-extra.json
   (Byline's chosen-story records), dedupes by headline, sorts newest
   first. Top 5 go to the arrow scroller; the rest go to the grid.
   A story "has the full story" when its summary carries more text than
   the deck shows — multi-paragraph originals expand in place, exactly
   like the News view's See more rows. Gathered stories also keep
   their outbound "Read at …" link to the publisher.
   Share + deep links (Travis, Dec 5, 2026): every story carries a
   stable slug (kept in data/news-extra.json, which the fetcher
   preserves; headline slugify is the runtime fallback) and every card
   wears a Share button - navigator.share where available, else the
   deep link (/?s=<slug>) is copied to the clipboard. Loading the site
   with ?s=<slug> switches to this tab and opens that story in the
   reader; an unknown slug loads the site normally.
   Fix pass (Travis review, Dec 5, 2026): the grid opens collapsed to
   its first 3 rows behind a section-level See more button, and the
   site's own originals (source === OWN_SOURCE) wear an Exclusive
   badge — the marbled cards, desktop arrows and underglow live in
   style.css. */
(function () {
  'use strict';
  var TOP_N = 5;
  var OWN_SOURCE = 'Columbia County Live';
  var OWN_SHORT = 'CCL';
  var track = document.getElementById('tab-news-track');
  var grid = document.getElementById('tab-news-grid');
  if (!track || !grid) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function whenLabel(dateStr) {
    var d = new Date((dateStr || '') + 'T12:00:00');
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var days = Math.round((a - b) / 86400000);
    if (days <= 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function splitStory(s) {
    var text = (s.summary || '').trim();
    var paras = text.split(/\n\s*\n/).map(function (t) { return t.trim(); }).filter(Boolean);
    if (paras.length > 1) return { deck: paras[0], rest: paras.slice(1) };
    if (text.length > 220) {
      var cut = text.lastIndexOf(' ', 220);
      if (cut < 80) cut = 220;
      return { deck: text.slice(0, cut) + '…', rest: [text.slice(cut + 1)] };
    }
    return { deck: text, rest: [] };
  }
  function hasMore(sp) { return sp.rest.join(' ').length > 30; }
  function isExternal(s) { return s.source && s.source !== OWN_SOURCE && s.url; }
  function srcLine(s) {
    return 'Story from ' + (s.source || '') + ', gathered by the Oregon Civic Newsstand.';
  }
  function isOwn(s) { return !!s && s.source === OWN_SOURCE; }
  function longDate(dateStr) {
    var d = new Date((dateStr || '') + 'T12:00:00');
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  function pickFeatured(list) {
    /* THE featured story is the one flagged featured:true in the data
       (set by hand for the lead exclusive); fall back to the strongest
       own-source original with full text, then to nothing. */
    for (var i = 0; i < list.length; i++) { if (list[i].featured) return list[i]; }
    for (var j = 0; j < list.length; j++) {
      var s = list[j];
      if (isOwn(s) && (s.summary || '').length > 600) return s;
    }
    return null;
  }
  function featureHtml(s, onHome) {
    var sp = splitStory(s);
    var dek = s.dek || sp.deck;
    if (dek.length > 320) dek = dek.slice(0, dek.lastIndexOf(' ', 320)) + '\u2026';
    return '<article class="card nwsx-feature nwsx-exclusive' + (onHome ? ' nwsx-feature-home' : '') + '">'
      + (s.img ? '<div class="nwsx-feature-media"><img src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">'
        + badgeHTML()
        + '</div>'
        + (s.img_credit ? '<p class="news-photo-credit nwsx-feature-credit">' + esc(s.img_credit) + '</p>' : '') : '')
      + '<div class="nwsx-feature-body">'
      + (!s.img ? badgeHTML() : '')
      + '<h3 class="nwsx-feature-title">' + esc(s.title) + '</h3>'
      + (dek ? '<p class="nwsx-feature-dek">' + esc(dek) + '</p>' : '')
      + '<p class="nwsx-feature-meta">' + esc(s.byline || (s.source ? 'By ' + s.source : '')) + (s.date ? ' &middot; ' + esc(longDate(s.date)) : '') + '</p>'
      + '<button class="btn-gold nwsx-feature-btn" type="button" data-feature-open="' + (onHome ? 'home' : 'tab') + '">Read the story</button>' + shareBtnHtml(s)
      + '</div></article>';
  }
  function wireFeature(root, s) {
    if (!root) return;
    var btn = root.querySelector('[data-feature-open]');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (btn.getAttribute('data-feature-open') === 'home' && typeof cclShowView === 'function') {
        cclShowView('more');
        setTimeout(function () { openReader(s); }, 500);
      } else {
        openReader(s);
      }
    });
  }
  function badgeHTML() {
    return '<span class="nwsx-xbadge"><span class="nwsx-xlong">' + esc(OWN_SOURCE) + ' Exclusive</span><span class="nwsx-xshort">' + OWN_SHORT + ' Exclusive</span></span>';
  }

  function slugify(t) {
    return String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');
  }
  function storyUrl(s) {
    return location.protocol + '//' + location.host + '/stories/' + encodeURIComponent(s.slug || slugify(s.title)) + '/';
  }
  var SHARE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="10.7" x2="15.4" y2="6.3"/><line x1="8.6" y1="13.3" x2="15.4" y2="17.7"/></svg>';
  function shareBtnHtml(s) {
    return '<button class="nwsx-sharebtn" type="button" data-share-slug="' + esc(s.slug || slugify(s.title)) + '" aria-label="Share this story">' + SHARE_SVG + '<span class="nwsx-share-label">Share</span></button>';
  }
  function legacyCopy(text, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta); done(!!ok);
    } catch (e) { done(false); }
  }
  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { legacyCopy(text, done); });
    } else { legacyCopy(text, done); }
  }
  function doShare(s, btn) {
    if (!s) return;
    var url = storyUrl(s);
    var text = splitStory(s).deck || '';
    if (text.length > 160) {
      var cut = text.lastIndexOf(' ', 160);
      text = text.slice(0, cut > 40 ? cut : 160) + '\u2026';
    }
    if (navigator.share) {
      navigator.share({ title: s.title || '', text: text, url: url }).catch(function () {});
      return;
    }
    copyText(url, function (ok) {
      if (!ok || !btn) return;
      var label = btn.querySelector('.nwsx-share-label');
      if (!label || label.getAttribute('data-busy')) return;
      label.setAttribute('data-busy', '1');
      var orig = label.textContent;
      label.textContent = 'Link copied';
      setTimeout(function () { label.textContent = orig; label.removeAttribute('data-busy'); }, 1600);
    });
  }
  function wireShare(root) {
    if (!root) return;
    root.querySelectorAll('[data-share-slug]').forEach(function (btn) {
      if (btn.getAttribute('data-share-wired')) return;
      btn.setAttribute('data-share-wired', '1');
      var slug = btn.getAttribute('data-share-slug');
      btn.addEventListener('click', function (e) {
        e.stopPropagation(); e.preventDefault();
        for (var i = 0; i < stories.length; i++) {
          if ((stories[i].slug || slugify(stories[i].title)) === slug) { doShare(stories[i], btn); return; }
        }
      });
      btn.addEventListener('keydown', function (e) { e.stopPropagation(); });
    });
  }

  var stories = [];
  function render() {
    var upd = document.getElementById('tab-news-updated');
    if (upd && stories.length) upd.textContent = 'Updated ' + whenLabel(stories[0].date);
    var featured = pickFeatured(stories);
    var pool = featured ? stories.filter(function (s) { return s !== featured; }) : stories.slice();
    var top = pool.slice(0, TOP_N);
    var rest = pool.slice(TOP_N);

    var fslot = document.getElementById('tab-news-feature');
    if (fslot && featured) { fslot.innerHTML = featureHtml(featured, false); wireFeature(fslot, featured); }
    var hslot = document.getElementById('home-news-feature');
    if (hslot && featured) { hslot.innerHTML = featureHtml(featured, true); wireFeature(hslot, featured); }
    if (featured) { wireShare(fslot); wireShare(hslot); }

    track.innerHTML = top.map(function (s, i) {
      var sp = splitStory(s);
      return '<article class="nws-card nwsx-topcard' + (isOwn(s) ? ' nwsx-exclusive' : '') + '" data-top-idx="' + i + '" tabindex="0" role="button" aria-label="Read: ' + esc(s.title) + '">'
        + (s.img ? '<img class="nws-img" src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">' : '')
        + '<span class="nws-body">' + (isOwn(s) ? badgeHTML() : '') + '<span class="nws-when">' + esc(whenLabel(s.date)) + (s.source ? ' · ' + esc(s.source) : '') + '</span>'
        + '<span class="nws-title nwsx-clamp3">' + esc(s.title) + '</span>'
        + (sp.deck ? '<span class="nwsx-sum">' + esc(sp.deck) + '</span>' : '')
        + shareBtnHtml(s)
        + '</span></article>';
    }).join('');
    track.querySelectorAll('.nwsx-topcard').forEach(function (card) {
      var open = function () { openReader(top[parseInt(card.getAttribute('data-top-idx'), 10)]); };
      card.addEventListener('click', open);
      card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });

    grid.innerHTML = rest.map(function (s, i) {
      var sp = splitStory(s);
      var more = hasMore(sp);
      return '<article class="nwsx-gcard' + (s.img ? '' : ' nwsx-gcard-text') + (isOwn(s) ? ' nwsx-exclusive' : '') + '" data-gidx="' + i + '">'
        + (s.img ? '<div class="nwsx-gmedia"><img class="nwsx-gimg" src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">'
          + (s.img_credit ? '<p class="news-photo-credit nwsx-gcredit">' + esc(s.img_credit) + '</p>' : '')
          + (isOwn(s) ? badgeHTML() : '') + '</div>' : '')
        + '<div class="nwsx-gbody">'
        + (isOwn(s) && !s.img ? badgeHTML() : '')
        + '<p class="nwsx-meta">' + esc(whenLabel(s.date)) + (s.source ? ' · ' + esc(s.source) : '') + '</p>'
        + '<h4 class="nwsx-gtitle">' + esc(s.title) + '</h4>'
        + (sp.deck ? '<p class="nwsx-deck">' + esc(sp.deck) + '</p>' : '')
        + (more ? '<div class="nwsx-rest" hidden>' + sp.rest.map(function (p) { return '<p class="news-story-summary">' + esc(p) + '</p>'; }).join('')
          + '<p class="news-story-credit">' + esc(srcLine(s)) + '</p></div>' : '')
        + '<div class="nwsx-actions">'
        + (more ? '<button class="nwsx-morebtn" type="button" data-more="' + i + '" aria-expanded="false">See more</button>' : '')
        + (isExternal(s) ? '<a class="nwsx-readlink" href="' + esc(s.url) + '" target="_blank" rel="noopener">Read at ' + esc(s.source) + ' &rarr;</a>' : '')
        + shareBtnHtml(s)
        + '</div></div></article>';
    }).join('');
    grid.querySelectorAll('[data-more]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var card = btn.closest('.nwsx-gcard');
        var restEl = card ? card.querySelector('.nwsx-rest') : null;
        if (!restEl) return;
        var openNow = restEl.hidden;
        restEl.hidden = !openNow;
        btn.setAttribute('aria-expanded', openNow ? 'true' : 'false');
        btn.textContent = openNow ? 'See less' : 'See more';
      });
    });

    wireShare(track); wireShare(grid);

    /* Section-level collapse (Travis, Dec 5): the grid opens at its
       first 3 rows (CSS .nwsx-collapsed) so the events below stay a
       short scroll away; the button reveals the rest in place. */
    var gridBtn = document.getElementById('tab-news-gridbtn');
    if (gridBtn) {
      if (rest.length > 9) {
        grid.classList.add('nwsx-collapsed');
        gridBtn.hidden = false;
        gridBtn.textContent = 'See more';
        gridBtn.setAttribute('aria-expanded', 'false');
      } else {
        grid.classList.remove('nwsx-collapsed');
        gridBtn.hidden = true;
      }
    }
  }

  function docFigHtml(d) {
    if (!d || !d.img) return '';
    return '<figure class="news-doc-fig"><a href="' + esc(d.img) + '" target="_blank" rel="noopener">'
      + '<img src="' + esc(d.img) + '" alt="' + esc(d.alt || '') + '" loading="lazy" decoding="async"></a>'
      + '<figcaption>' + (d.caption ? '<span class="news-doc-cap">' + esc(d.caption) + '</span>' : '')
      + (d.source ? '<span class="news-doc-src">' + esc(d.source) + ' Tap the image to see it full size.</span>' : '')
      + '</figcaption></figure>';
  }
  function storyBodyHtml(s, paras) {
    var docs = (s && s.docs) || [];
    return paras.map(function (p) {
      var h = '<p class="news-story-summary">' + esc(p) + '</p>';
      docs.forEach(function (d) { if (d.after && p.indexOf(d.after) !== -1) h += docFigHtml(d); });
      return h;
    }).join('');
  }

  function openReader(s) {
    if (!s) return;
    var box = document.getElementById('tab-news-reader');
    if (!box) return;
    var img = document.getElementById('tab-news-reader-img');
    if (s.img) { img.src = s.img; img.hidden = false; } else { img.hidden = true; img.removeAttribute('src'); }
    document.getElementById('tab-news-reader-title').textContent = s.title || '';
    document.getElementById('tab-news-reader-meta').textContent =
      whenLabel(s.date) + (s.source ? ' · ' + s.source : '') + (s.byline ? ' · ' + s.byline : '');
    var sp = splitStory(s);
    var all = [sp.deck].concat(sp.rest).filter(Boolean);
    document.getElementById('tab-news-reader-body').innerHTML = storyBodyHtml(s, all);
    var credit = document.getElementById('tab-news-reader-credit');
    credit.textContent = s.img_credit || '';
    credit.style.display = s.img_credit ? '' : 'none';
    document.getElementById('tab-news-reader-srcline').textContent = srcLine(s);
    var full = document.getElementById('tab-news-reader-full');
    if (isExternal(s)) {
      full.href = s.url;
      full.textContent = 'Read the full story at ' + s.source + ' →';
      full.hidden = false;
    } else { full.hidden = true; }
    box.hidden = false;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  var closeBtn = document.getElementById('tab-news-reader-close');
  if (closeBtn) closeBtn.addEventListener('click', function () {
    var box = document.getElementById('tab-news-reader');
    if (box) box.hidden = true;
    var sec = document.getElementById('tab-news-card');
    if (sec) sec.scrollIntoView({ block: 'start' });
  });

  var gridBtnEl = document.getElementById('tab-news-gridbtn');
  if (gridBtnEl) gridBtnEl.addEventListener('click', function () {
    var collapsed = grid.classList.toggle('nwsx-collapsed');
    gridBtnEl.textContent = collapsed ? 'See more' : 'See less';
    gridBtnEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  });

  function openFromQuery() {
    var slug = null;
    try { slug = new URLSearchParams(location.search).get('s'); } catch (e) { slug = null; }
    if (!slug) return;
    var target = null;
    for (var i = 0; i < stories.length; i++) { if (stories[i].slug === slug) { target = stories[i]; break; } }
    if (!target) return;
    /* Story pages (Dec 5, 2026): a ?s=<slug> deep link now forwards to
       the story's own pre-rendered page at /stories/<slug>/, which
       carries the full story. Unknown slugs load the site normally. */
    location.replace('/stories/' + encodeURIComponent(target.slug) + '/');
  }

  function load(url) {
    return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }
  Promise.all([load('data/news.json'), load('data/news-extra.json')]).then(function (res) {
    var seen = {};
    var slugMap = {};
    var docsMap = {};
    var merged = [];
    [res[0], res[1]].forEach(function (d) {
      ((d && d.stories) || []).forEach(function (s) {
        var key = (s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (!key) return;
        if (s.slug) slugMap[key] = s.slug;
        if (s.docs) docsMap[key] = s.docs;
        if (seen[key]) {
          var prev = merged[seen[key]];
          if ((s.summary || '').length > (prev.summary || '').length) merged[seen[key]] = s;
          return;
        }
        seen[key] = merged.length;
        merged.push(s);
      });
    });
    merged.forEach(function (s) {
      var key = (s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!s.slug && slugMap[key]) s.slug = slugMap[key];
      if (!s.docs && docsMap[key]) s.docs = docsMap[key];
      if (!s.slug) s.slug = slugify(s.title);
    });
    merged.sort(function (a, b) {
      var da = a.date || '', db = b.date || '';
      if (da !== db) return da < db ? 1 : -1;
      return (b.summary || '').length - (a.summary || '').length;
    });
    stories = merged;
    if (!stories.length) {
      track.innerHTML = '<p class="loading">No stories right now.</p>';
      grid.innerHTML = '';
      return;
    }
    render();
    openFromQuery();
  });
})();
