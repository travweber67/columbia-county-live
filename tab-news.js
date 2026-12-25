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

  /* Headline normalization + story-cluster dedupe (Watchdog Dec 13, 2026):
     agency feeds arrive ALL-CAPS and the same developing story arrives
     from three outlets. Normalize casing at render (data is fetcher-
     regenerated), collapse clusters to one item (our exclusive wins),
     label business fundraising so it never reads as straight news. */
  var PROPER = {tillamook:'Tillamook',columbia:'Columbia',pelican:'Pelican',brewing:'Brewing',
    wildlife:'Wildlife',center:'Center',north:'North',coast:'Coast',sheriff:'Sheriff',
    oregon:'Oregon',wilson:'Wilson',river:'River',highway:'Highway',guard:'Guard',
    dept:'Dept',department:'Department',transportation:'Transportation',food:'Food',
    bank:'Bank',communitea:'CommuniTea',winter:'Winter',concert:'Concert',series:'Series',
    kathryn:'Kathryn',claire:'Claire',white:'White',clover:'Clover',grange:'Grange',
    friday:'Friday',saturday:'Saturday',sunday:'Sunday',monday:'Monday',tuesday:'Tuesday',
    wednesday:'Wednesday',thursday:'Thursday',jan:'Jan',feb:'Feb',mar:'Mar',apr:'Apr',
    jun:'Jun',jul:'Jul',aug:'Aug',sep:'Sep',sept:'Sep',oct:'Oct',nov:'Nov',dec:'Dec',
    hwy:'Hwy',st:'St',helens:'Helens',scappoose:'Scappoose',rainier:'Rainier',
    vernonia:'Vernonia',clatskanie:'Clatskanie',garibaldi:'Garibaldi',rockaway:'Rockaway',
    beach:'Beach',manzanita:'Manzanita',nehalem:'Nehalem',wheeler:'Wheeler',bay:'Bay',
    city:'City',pacific:'Pacific',gabel:'Gable',gable:'Gable',road:'Road'};
  var ACRONYM = {us:'US',odot:'ODOT',nws:'NWS',osp:'OSP',fbi:'FBI',ccb:'CCB'};
  function normTitle(t) {
    t = String(t || '');
    var letters = t.replace(/[^A-Za-z]/g, '');
    if (!letters) return t;
    var caps = letters.replace(/[^A-Z]/g, '').length / letters.length;
    var capsPrefix = /^[A-Z][A-Z0-9 '&().,-]{12,}:/.test(t);
    if (caps < 0.6 && !capsPrefix) return t;
    var out = t.replace(/\bu\.s\./gi, 'US').toLowerCase().replace(/[a-z]+(?:'[a-z]+)?/g, function (w) {
      var base = w.replace(/'s$/, '');
      if (ACRONYM[base]) return ACRONYM[base] + (w.slice(base.length) || '');
      if (PROPER[base]) return PROPER[base] + (w.slice(base.length) || '');
      return w;
    });
    out = out.replace(/(^\s*[a-z])|([:;]\s*[a-z])/g, function (m) { return m.toUpperCase(); });
    return out;
  }
  function clusterKey(s) {
    var t = ((s.title || '') + ' ' + (s.summary || '')).toLowerCase();
    if (/(highway 6|hwy\.? 6)/.test(t) && /(wilson river|fell|cliff)/.test(t) &&
        /(found|deceased|search|rescue)/.test(t)) return 'hwy6-mp20';
    if (/pelican/.test(t) && /(wildlife center|rescue)/.test(t)) return 'pelican-rescue';
    return null;
  }
  function clusterRank(s) {
    if (s.featured || isOwn(s)) return 0;
    if (/fundraising/i.test(s.title || '')) return 1;
    return 2;
  }
  function dedupeClusters(list) {
    var best = {}, order = [];
    list.forEach(function (s) {
      s.title = normTitle(s.title);
      if (/fundraising/i.test(s.title || '')) s._label = 'Community fundraising';
      var k = clusterKey(s);
      if (!k) { order.push(s); return; }
      if (!(k in best)) { best[k] = s; order.push(s); return; }
      if (clusterRank(s) < clusterRank(best[k])) {
        order[order.indexOf(best[k])] = s; best[k] = s;
      }
    });
    return order;
  }
  function labelHtml(s) {
    return s._label ? '<span class="nwsx-label">' + esc(s._label) + '</span>' : '';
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
    return 'Story from ' + (s.source || '') + '.';
  }
  function isOwn(s) { return !!s && s.source === OWN_SOURCE; }
  /* Badge system (Travis, Dec 21 2026): small daily originals are
     Original Reporting; only the big weekly story flagged
     exclusive:true wears Exclusive. */
  function isExclusive(s) { return isOwn(s) && s.exclusive === true; }
  function originalBadgeHTML() {
    return '<span class="nwsx-obadge"><span class="nwsx-xlong">' + esc(OWN_SOURCE) + ' Original Reporting</span><span class="nwsx-xshort">' + OWN_SHORT + ' Original</span></span>';
  }
  function anyBadgeHTML(s) { return isExclusive(s) ? badgeHTML() : (isOwn(s) ? originalBadgeHTML() : ''); }
  function longDate(dateStr) {
    var d = new Date((dateStr || '') + 'T12:00:00');
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }

  /* Freshness decay (Dec 21 night): a hand-set rank/featured flag
     leads for 2 days, then yields to newer stories. Without this the
     Dec 18/16 exclusives fronted the site while Dec 21 originals sat
     below them. */
  function storyAgeDays(s) {
    var d = new Date(((s && (s.published_at || s.date)) || '') + (s && s.published_at ? '' : 'T12:00:00'));
    if (isNaN(d.getTime())) return 999;
    return (Date.now() - d.getTime()) / 86400000;
  }
  /* Exclusive placement (Travis, Dec 22 2026): the flagged exclusive
     fronts Today and tops Local News until the next exclusive replaces
     it; freshness decay applies to regular stories only. */
  function effRank(s) { if (s && s.rank >= 90) return 120; return (isExclusive(s) || storyAgeDays(s) <= 2) ? (s.rank || 50) : 99; }
  function freshSort(a, b) {
    var r = effRank(a) - effRank(b);
    if (r) return r;
    var da = a.published_at || a.date || '', db = b.published_at || b.date || '';
    return da < db ? 1 : (da > db ? -1 : 0);
  }
  function pickFeatured(list) {
    /* THE featured story is the one flagged featured:true in the data
       (set by hand for the lead exclusive); fall back to the strongest
       own-source original with full text, then to nothing. */
    for (var i = 0; i < list.length; i++) {
      if (list[i].featured) {
        if (isExclusive(list[i]) || storyAgeDays(list[i]) <= 2) return list[i];
        var fresh = list.filter(function (s) { return storyAgeDays(s) <= 2; }).sort(freshSort);
        if (fresh.length) return fresh[0];
        return list[i];
      }
    }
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
    return '<article class="card nwsx-feature' + (isExclusive(s) ? ' nwsx-exclusive' : '') + (onHome ? ' nwsx-feature-home' : '') + '">'
      + (s.img ? '<div class="nwsx-feature-media"><img src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">'
        + anyBadgeHTML(s)
        + '</div>'
        + (s.img_credit ? '<p class="news-photo-credit nwsx-feature-credit">' + esc(s.img_credit) + '</p>' : '') : '')
      + '<div class="nwsx-feature-body">'
      + (!s.img ? anyBadgeHTML(s) : '')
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
    if (upd && stories.length) upd.textContent = 'Updated ' + whenLabel(stories.map(function(s){return s.date||'';}).sort().pop());
    var featured = pickFeatured(stories);
    /* Travis Dec 21: ALL stories in the news scroller, ranked by
       importance (rank 1 = biggest, first three descending), same
       as the home scroller. Featured card still leads above it. */
    var pool = stories.slice();
    var top = pool;
    var rest = [];
    var sub = document.querySelector('#tab-news-card .nwsx-sub');
    if (sub) sub.style.display = 'none';
    grid.style.display = 'none';

    var fslot = document.getElementById('tab-news-feature');
    if (fslot && featured) { fslot.innerHTML = featureHtml(featured, false); wireFeature(fslot, featured); }
    var hslot = document.getElementById('home-news-feature');
    if (hslot && featured) { hslot.innerHTML = featureHtml(featured, true); wireFeature(hslot, featured); }
    if (featured) { wireShare(fslot); wireShare(hslot); }

    track.innerHTML = top.map(function (s, i) {
      var sp = splitStory(s);
      return '<article class="nws-card nwsx-topcard' + (isExclusive(s) ? ' nwsx-exclusive' : (isOwn(s) ? ' nwsx-original' : '')) + '" data-top-idx="' + i + '" tabindex="0" role="button" aria-label="Read: ' + esc(s.title) + '">'
        + (s.img ? '<img class="nws-img" src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">' : '')
        + '<span class="nws-body">' + anyBadgeHTML(s) + '<span class="nws-when">' + esc(whenLabel(s.date)) + (s.source ? ' · ' + esc(s.source) : '') + '</span>'
        + labelHtml(s) + '<span class="nws-title nwsx-clamp3">' + esc(s.title) + '</span>'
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
      return '<article class="nwsx-gcard' + (s.img ? '' : ' nwsx-gcard-text') + (isExclusive(s) ? ' nwsx-exclusive' : (isOwn(s) ? ' nwsx-original' : '')) + '" data-gidx="' + i + '">'
        + (s.img ? '<div class="nwsx-gmedia"><img class="nwsx-gimg" src="' + esc(s.img) + '" alt="" loading="lazy" decoding="async">'
          + (s.img_credit ? '<p class="news-photo-credit nwsx-gcredit">' + esc(s.img_credit) + '</p>' : '')
          + anyBadgeHTML(s) + '</div>' : '')
        + '<div class="nwsx-gbody">'
        + (!s.img ? anyBadgeHTML(s) : '')
        + '<p class="nwsx-meta">' + esc(whenLabel(s.date)) + (s.source ? ' · ' + esc(s.source) : '') + '</p>'
        + labelHtml(s) + '<h4 class="nwsx-gtitle">' + esc(s.title) + '</h4>'
        + (sp.deck ? '<p class="nwsx-deck">' + esc(sp.deck) + '</p>' : '')
        + (more ? '<div class="nwsx-rest" hidden>' + sp.rest.map(function (p) { return chapterHtml(p) || ('<p class="news-story-summary">' + esc(p) + '</p>'); }).join('')
          + '<p class="news-story-credit">' + esc(srcLine(s)) + '</p></div>' : '')
        + '<div class="nwsx-actions">'
        + (more ? '<button class="nwsx-morebtn" type="button" data-more="' + i + '" aria-expanded="false">See more</button>' : '')
        + (isExternal(s) ? '<a class="nwsx-readlink" href="' + esc(s.url) + '" target="_blank" rel="noopener">Read at ' + esc(s.source) + ' &rarr;</a>' : '')
        + shareBtnHtml(s)
        + '</div></div></article>';
    }).join('');
    grid.querySelectorAll('[data-more]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var gs = rest[parseInt(btn.getAttribute('data-more'), 10)];
        if (gs && isExclusive(gs)) { location.href = storyUrl(gs); return; }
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
  function chapterHtml(p) {
    var m = /^Chapter (\d+):\s*(.+)$/.exec(p || '');
    if (!m) return null;
    return '<h3 class="news-chapter-title"><span class="chapter-kicker">Chapter ' + esc(m[1]) + '</span>' + esc(m[2]) + '</h3>';
  }
  function storyBodyHtml(s, paras) {
    var docs = (s && s.docs) || [];
    return paras.map(function (p) {
      var h = chapterHtml(p) || ('<p class="news-story-summary">' + esc(p) + '</p>');
      docs.forEach(function (d) { if (d.after && p.indexOf(d.after) !== -1) h += docFigHtml(d); });
      return h;
    }).join('');
  }

  function openReader(s) {
    if (!s) return;
    /* Travis Dec 25 2026: any Exclusive always links straight to the
       full story page with all pictures, never an inline summary. */
    if (isExclusive(s)) { location.href = storyUrl(s); return; }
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

  function load(url, tries) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (d) {
        if (d || (tries || 0) >= 2) return d;
        return new Promise(function (res) { setTimeout(res, 1500); })
          .then(function () { return load(url, (tries || 0) + 1); });
      });
  }
  Promise.all([load('data/news.json'), load('data/news-extra.json')]).then(function (res) {
    var seen = {};
    var slugMap = {};
    var docsMap = {};
    var featMap = {};
    var rankMap = {};
    var merged = [];
    [res[0], res[1]].forEach(function (d) {
      ((d && d.stories) || []).forEach(function (s) {
        var key = (s.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        if (!key) return;
        if (s.slug) slugMap[key] = s.slug;
        if (s.docs) docsMap[key] = s.docs;
        if (s.featured) featMap[key] = true;
        if (s.rank) rankMap[key] = s.rank;
        if (key in seen) { /* index 0 is falsy: first story duplicated otherwise */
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
      if (featMap[key]) s.featured = true;
      if (rankMap[key]) s.rank = rankMap[key];
      if (!s.slug) s.slug = slugify(s.title);
    });
    merged.sort(function (a, b) {
      var da = a.published_at || a.date || '', db = b.published_at || b.date || '';
      if (da !== db) return da < db ? 1 : -1;
      return (b.summary || '').length - (a.summary || '').length;
    });
    stories = dedupeClusters(merged); stories.sort(freshSort);
    if (!stories.length) {
      track.innerHTML = '<p class="loading">No stories right now.</p>';
      grid.innerHTML = '';
      return;
    }
    render();
    openFromQuery();
  });
})();

/* St. Helens waterfront rich reader (Travis approved Dec 24, 2026).
   Persistent enrichment: manual tap, late open, and reopen all render
   the 12-placement rich story; no auto-open on the live site. */
(function(){
 var SLUG="st-helens-waterfront-cleanup-files-homes"; var TITLE="The Waterfront Sign Tells Half the Story. The Cleanup Files Tell the Rest.";
 var DEK="St. Helens has five old industrial properties along the water, each with its own cleanup file, price tag, and answer to a simple question: what can actually go here? Homes are possible on one parcel, under three conditions. Another is waiting on a cleanup that could top $30 million. Columbia County Live read the files parcel by parcel, asked DEQ, the Port, and the City what happens next, and, as of Dec. 19, 2026, was still waiting on all three answers."; var RICH="<div class=\"wf-story\"><h2>Seven stops on a sign, five files in a drawer</h2>\n<p>Stand at South 1st and Tualatin streets and St. Helens will tell you its waterfront story first. A city history sign walks through the McCormick Mills years in seven stops: a sawmill bought from the Muckle family in 1910, a shipyard that launched <em>The Multnomah</em> in 1912, a creosote plant treating railroad ties, piling, and utility poles, an island mill built in 1917 and burned in 1935, paper in 1926, insulating board in 1930. Even the sawmill scraps had a job: broom handles. Nothing went to waste back then, which is a lovely thought, and not quite the whole story.</p>\n<figure class=\"wf-fig wf-photo\"><img src=\"/img/news/waterfront-01-street-hero-s1st-tualatin-travis-weber.webp\" width=\"1200\" height=\"800\" alt=\"The corner of S 1st and Tualatin streets in St. Helens on Dec. 23, 2026, with the city&#x27;s waterfront history sign and the open waterfront lan\" loading=\"lazy\"><figcaption>The corner of S 1st and Tualatin streets in St. Helens on Dec. 23, 2026, with the city&#x27;s waterfront history sign and the open waterfront land behind it. Photo by Travis Weber / Columbia County Live.</figcaption></figure>\n<figure class=\"wf-fig wf-photo\"><img src=\"/img/news/waterfront-02-creosote-sign-travis-exact.webp\" width=\"1176\" height=\"953\" alt=\"No. 3 on the waterfront history sign was the creosote plant, treating railroad ties, piling and utility poles. Photo by Travis Weber / Colum\" loading=\"lazy\"><figcaption>No. 3 on the waterfront history sign was the creosote plant, treating railroad ties, piling and utility poles. Photo by Travis Weber / Columbia County Live. Historic aerial credit on the sign: Columbia County Museum Association.</figcaption></figure>\n<p>A second caption carries it forward: the riverfront circa 1951, then Boise Cascade buying the former St. Helens Lumber Co. site in 1969 and building the veneer mill that ran until 2008. The sign&#x27;s historic photos are credited there to the Columbia County Museum Association. That is the waterfront as heritage: true as far as it goes, just not the whole map.</p>\n<p>The other map is drawn in Oregon Department of Environmental Quality cleanup files. It covers five former industrial properties along Scappoose Bay and the Multnomah Channel, each with its own contaminants, cleanup stage, and answer to the question now in front of St. Helens: what can this ground actually be used for? DEQ&#x27;s Armstrong fact sheet cites more than 15 years of investigations and significant contamination at the Armstrong fiberboard plant, the former Pope &amp; Talbot creosote facility, and the Boise Cascade paper mill, cleanup ongoing at each. Add the former Boise veneer ground beside the Riverwalk and the Port&#x27;s Multnomah Plywood property: five. And one confusion to clear up: &quot;the old Boise mill&quot; can mean two places, and the homes answer belongs to only one.</p>\n<figure class=\"wf-fig wf-map\"><img src=\"/img/news/waterfront-03-regional-map-deq-cropped-highlighted.webp\" width=\"1200\" height=\"1502\" alt=\"DEQ&#x27;s overview of the Scappoose Bay cleanup area, cropped with highlights added by Columbia County Live. Boise on this map means the paper m\" loading=\"lazy\"><figcaption>DEQ&#x27;s overview of the Scappoose Bay cleanup area, cropped with highlights added by Columbia County Live. Boise on this map means the paper mill on Kaster Road. The downtown veneer mill has its own cleanup file. Source: Oregon DEQ.<span class=\"wf-hint\">Tap image to enlarge</span></figcaption></figure>\n<p>Columbia County Live read the records parcel by parcel, and put written questions to DEQ, the Port of Columbia County, and the City of St. Helens on Dec. 6, 2026, with a Dec. 18 deadline in each. None had replied when the inbox was last swept on Dec. 19, 2026: 0 of 3. Silence is not agreement, confirmation, denial, or refusal. It is three unanswered emails, laid out in full below.</p>\n<h2>The ground under the Riverwalk, and the word that does all the work</h2>\n<p>Start downtown, where the housing argument lives: the former Boise veneer mill on South 1st Street, operated until 2008. The city calls the Riverfront property about 24 acres; a 2015 state notice called the cleanup site about 22. Different boundaries, so both figures stay with their sources.</p>\n<p>DEQ&#x27;s file, ECSI 3283, found petroleum, primarily hydraulic oil, around the lathe machinery that peeled logs into veneer, now capped in concrete, plus lead in soil and localized groundwater contamination. In June 2015 DEQ issued a Conditional No Further Action letter. &quot;Conditional&quot; carries all the weight, and its three conditions are the whole ballgame for anyone picturing apartments here.</p>\n<p>First, leave groundwater alone: extraction for drinking or other beneficial use is prohibited. Second, maintain the impermeable lathe-area cap, in DEQ&#x27;s words, &quot;to prevent potential future exposure by Site workers or residents.&quot; Third, dug-up contaminated soil or groundwater must be managed under a DEQ-approved Contaminated Media Management Plan, which matters whenever a project involves a shovel, roughly always.</p>\n<figure class=\"wf-fig wf-graphic\"><img src=\"/img/news/waterfront-04-veneer-under-the-concrete-cutaway.webp\" width=\"1200\" height=\"1312\" alt=\"Cutaway of the capped lathe area: concrete slab above soil with shallow and deep pockets of petroleum contamination. Graphic prepared for Co\" loading=\"lazy\"><figcaption>Cutaway of the capped lathe area: concrete slab above soil with shallow and deep pockets of petroleum contamination. Graphic prepared for Columbia County Live from the cleanup records. Conceptual illustration, not to scale and not a survey of the ground.</figcaption></figure>\n<figure class=\"wf-fig wf-map\"><img src=\"/img/news/waterfront-05-veneer-restricted-areas-fig3-cropped-highlighted.webp\" width=\"1200\" height=\"659\" alt=\"The one veneer map kept: restricted areas including the Lathe Pit and Northern Removal Area, cropped with highlights added by Columbia Count\" loading=\"lazy\"><figcaption>The one veneer map kept: restricted areas including the Lathe Pit and Northern Removal Area, cropped with highlights added by Columbia County Live. Maul Foster &amp; Alongi Figure 3, 2015 plan sheet 23.<span class=\"wf-hint\">Tap image to enlarge</span></figcaption></figure>\n<p>Part of the mill foundation still had a job in 2015, annual review included: the city&#x27;s plan called for the owner to inspect and photograph the cap every year. If redevelopment removes it, a replacement cap is required unless cleanup reaches acceptable levels. DEQ can also reconsider if development or uses change, new information appears, or more contamination turns up. The letter approves no building project; it sets the terms any project must live with.</p>\n<p>Then the paperwork, never small here. DEQ&#x27;s letter says the restrictions &quot;should be memorialized in an Easement and Equitable Servitudes recorded on the Property deed.&quot; The May 1, 2015 Oregon Bulletin notice said &quot;will be.&quot; Neither proves the recorded instrument exists. We have not obtained a recorded veneer easement from the County Clerk, and the county has no public online deed search in the records checked, so this story never calls the letter &quot;the deed restriction.&quot; Whether recording happened is an open, checkable question in a St. Helens filing cabinet.</p>\n<figure class=\"wf-fig wf-record\"><img src=\"/img/news/waterfront-07-record-oregon-bulletin-may2015-cropped-highlighted.webp\" width=\"1160\" height=\"1209\" alt=\"May 1, 2015, Oregon Bulletin, page 5, detail cropped with the important parts highlighted by Columbia County Live. The notice said the venee\" loading=\"lazy\"><figcaption>May 1, 2015, Oregon Bulletin, page 5, detail cropped with the important parts highlighted by Columbia County Live. The notice said the veneer restrictions &quot;will be&quot; memorialized in a recorded easement. It is not itself a recorded deed restriction.<span class=\"wf-hint\">Tap image to enlarge</span></figcaption></figure>\n<figure class=\"wf-fig wf-record\"><img src=\"/img/news/waterfront-08-record-deq-conditional-nfa-june8-2015-cropped-highlighted.webp\" width=\"1115\" height=\"978\" alt=\"June 8, 2015, DEQ Conditional No Further Action letter, page 2, detail cropped with the three conditions and &quot;should be memorialized&quot; highli\" loading=\"lazy\"><figcaption>June 8, 2015, DEQ Conditional No Further Action letter, page 2, detail cropped with the three conditions and &quot;should be memorialized&quot; highlighted by Columbia County Live. This letter is not a recorded deed restriction.<span class=\"wf-hint\">Tap image to enlarge</span></figcaption></figure>\n<p>DEQ did answer part of the housing question. Its May 1, 2015 notice &quot;determined that the site is protective for future uses, including urban residential development provided the following conditions and restrictions are implemented.&quot; That condition is the determination: homes if the groundwater prohibition, cap, and media plan are implemented and kept.</p>\n<p>The file records a City Prospective Purchaser Agreement dated May 2, 2016, from a work-plan summary, not the agreement itself; a recorded copy is unproven. Business Oregon loan records in the source list put the original waterfront loan at $14,677,678, about $14.7 million, an original figure from a secondary summary, not a current balance. The City did not answer the loan question by Dec. 19.</p>\n<p>So this ground is neither sealed off nor ordinary clean ground. It is usable, with conditions on the water under it, the cap over part of it, and any digging into it. For a crew digging a water line, the first question is not &quot;can we build?&quot; It is &quot;what is under the shovel, and who has the plan?&quot;</p>\n<figure class=\"wf-fig wf-photo\"><img src=\"/img/news/waterfront-06-empty-slab-river-travis-weber.webp\" width=\"1200\" height=\"1156\" alt=\"Empty paved waterfront ground above the Columbia River in St. Helens, Dec. 23, 2026. Photo by Travis Weber / Columbia County Live.\" loading=\"lazy\"><figcaption>Empty paved waterfront ground above the Columbia River in St. Helens, Dec. 23, 2026. Photo by Travis Weber / Columbia County Live.</figcaption></figure>\n<h2>The other Boise mill, the one on Kaster Road</h2>\n<p>Up the channel at 1300 Kaster Road sits the former Boise paper mill, DEQ&#x27;s Boise White Paper, ECSI 14: the other &quot;old Boise mill,&quot; the one on the bay map. The draft record puts the property the city bought in 2015 at about 204 acres. Part has since sold; what the city still holds is not stated in the records obtained.</p>\n<p>Here contamination runs into the water. DEQ&#x27;s March 2023 decision for Multnomah Channel sediments beside the mill names PCBs, dioxins and furans, PAHs, and metals. The remedy mixes enhanced and monitored natural recovery: help the river bury and break down the problem in selected areas, watch it closely elsewhere. OfficeMax LLC, described as a Boise successor, is the responsible party, working on the investigation before cleanup design per DEQ. Whether the first design phase finished in 2026 as expected is not in the records obtained, and DEQ did not answer by Dec. 19.</p>\n<p>Secondary accounts report a $7.5 million sale of 30 acres closed Dec. 22, 2025, above a $5.13 million appraisal, to Arcadia Holdings, LLC, successor to Arcadia Paper Mills, LLC, with 15 local hires repairing the mill toward paper towels and napkins, no public restart date. We have no primary sale record and have not confirmed the acreage the city retained.</p>\n<p>The cleanup duties are clearer, because the consent judgment is in hand. DEQ signed it July 22, 2025: remedial work under DEQ-approved plans, quarterly reports, at least $1 million in liability insurance. Within six months of entry, the defendant will record an Easement and Equitable Servitude with the Columbia County Clerk; the judgment itself was to be submitted for recording within 14 days of entry. Both clocks run from entry, not the December 2025 purchase. Our copy has a blank case number and judge signature line, so entry cannot be dated from it and neither recording is confirmed. We do not say a deadline was missed; the records cannot prove that.</p>\n<p>Contaminated ground is not unsellable ground. It sells with the file attached. Whether the county paper trail matches the judgment is the open question. The mills may be gone, but the paperwork has excellent job security.</p>\n<h2>Stop No. 3, and what it left behind</h2>\n<p>If one parcel is &quot;prime waterfront still waiting for its next use,&quot; it is the former Pope &amp; Talbot creosote plant at 1550 Railroad Avenue, about 42 acres on Scappoose Bay: stop No. 3 on the sign. What it takes to treat the ground is in Port of Columbia County minutes, less scenic and considerably more expensive.</p>\n<p>Wood treatment ran 1912 to 1960, first under the St. Helens Creosoting Company, then, from 1938, companies later acquired by Pope &amp; Talbot. The Port bought it in 1963 and, as landowner, became the responsible party. Port minutes put Pope &amp; Talbot&#x27;s bankruptcy in 2008; a secondary source said 2007. We use the Port&#x27;s 2008.</p>\n<p>DEQ&#x27;s Sept. 1, 2023 Record of Decision, or ROD, identifies creosote as the primary contaminant in soil, groundwater, and sediment near the old facilities. Spills soaked in, creosote pooled above basalt across roughly four acres of the first upland area, and creosote-contaminated wood debris polluted the water. The ties were supposed to last; the creosote was an overachiever. That finding belongs to this plant, not to the veneer mill&#x27;s hydraulic oil or lead.</p>\n<figure class=\"wf-fig wf-map\"><img src=\"/img/news/waterfront-09-creosote-map-zoom-highlighted.webp\" width=\"1200\" height=\"900\" alt=\"Detail of the former Pope &amp; Talbot site map: the upland creosote outline in Upland Area 1, and creosote-contaminated wood debris at the Area\" loading=\"lazy\"><figcaption>Detail of the former Pope &amp; Talbot site map: the upland creosote outline in Upland Area 1, and creosote-contaminated wood debris at the Area 1 Dock and the Cove. GeoEngineers Figure 2 (Nov. 2021) in Oregon DEQ&#x27;s Sept. 1, 2023 decision; detail enlarged and highlighted by Columbia County Live.<span class=\"wf-hint\">Tap image to enlarge</span></figcaption></figure>\n<figure class=\"wf-fig wf-graphic\"><img src=\"/img/news/waterfront-10-pope-809-timber-piles-chart.webp\" width=\"1200\" height=\"638\" alt=\"An estimated 809 treated piles crews would try to remove, some of which may stay: 435 at the Area 1 dock, 235 at the Area 2 dock, and 139 in\" loading=\"lazy\"><figcaption>An estimated 809 treated piles crews would try to remove, some of which may stay: 435 at the Area 1 dock, 235 at the Area 2 dock, and 139 in the Cove. Graphic prepared for Columbia County Live from DEQ&#x27;s 2023 decision.</figcaption></figure>\n<p>Port minutes from Jan. 14, 2026 describe five priority areas, cleanup and monitoring over $30 million, an Upland Area 1 cap, a permeable reactive barrier keeping contaminated groundwater from the river, and about 20 of 42 acres raised above the 100-year floodplain. That is not &quot;20 usable acres,&quot; and it says nothing about the veneer ground. The Port&#x27;s reuse vision is industrial, with a possible boat ramp and Milton Creek Trail link, not housing.</p>\n<p>The money needs one account, not three added together. Those minutes price the Area 1 cap at $5.5 million: $4 million EPA Brownfield grant, $500,000 from DEQ, $1 million Port insurance settlement. A separate summary&#x27;s roughly $2.5 million in orphan site funds plus that $500,000 equals the $3 million DEQ commitment in the same minutes, likely the same pot twice. EPA&#x27;s 2026 selection list includes the same $4 million, counted once here. It does not show how much the Port has received or spent.</p>\n<figure class=\"wf-fig wf-graphic\"><img src=\"/img/news/waterfront-11-pope-funding-5p5m-cap-chart.webp\" width=\"1200\" height=\"783\" alt=\"The $5.5 million estimate for the Pope &amp; Talbot Area 1 cap: $4 million EPA Brownfield grant, $500,000 from DEQ, and $1 million from a Port i\" loading=\"lazy\"><figcaption>The $5.5 million estimate for the Pope &amp; Talbot Area 1 cap: $4 million EPA Brownfield grant, $500,000 from DEQ, and $1 million from a Port insurance settlement, counted once. Graphic prepared for Columbia County Live from Port records.</figcaption></figure>\n<p>Under the December 2025 Port-DEQ agreement summary, field work was expected in 2027, over 60 years after treatment ended. We asked both to confirm and say what happens first; neither replied by Dec. 19. So 2027 is expected, not confirmed: a price tag, a remedy, and a start date awaiting confirmation in its own year.</p>\n<h2>The biggest site, where &quot;cleanup&quot; means two things at once</h2>\n<p>The former Armstrong fiberboard plant covers about 175 acres, about 36 of them upland in DEQ&#x27;s fact sheet. DEQ dates it 1929 to 2018, records wastewater going into the wetlands and Scappoose Bay, and lists dioxins and furans, arsenic, mercury, and PAHs. A $77 million 2017 settlement with Kaiser Gypsum, Armstrong, and Owens Corning funds cleanup, per DEQ. The upland was capped and put under institutional controls in summer 2019, after a 2018 upland Record of Decision: done, in this waterfront&#x27;s capped-and-controlled sense.</p>\n<p>The lowland is current work: an interim removal, spring 2026 through 2028, of about 52,000 cubic yards of contaminated soil, sediment, and wood waste from 10 acres, trucked to a landfill, habitat restoration after. DEQ&#x27;s summary reports construction underway, finish expected 2028, final long-term remedy still to be selected. DEQ had not replied by Dec. 19, so that rests on its summary, not an answer to us. The fact sheet names Upland Data Center LLC as owner; the property is vacant pending redevelopment. A company name is not a construction schedule.</p>\n<p>Armstrong proves &quot;cleanup&quot; means two things at once: upland closed out, lowland still being dug. Anyone calling a parcel simply &quot;clean&quot; or &quot;contaminated&quot; has read exactly one file.</p>\n<p>The fifth property is earlier in the process: the Port&#x27;s Multnomah Plywood site on Old Portland Road, a mill from 1957 into the early 1990s, phenols and petroleum in DEQ files, no cleanup decision yet. In December 2025 the Port accepted a free EPA preliminary assessment, per minutes in the file: an early step, not a decision or reuse plan. The Port had not answered our timing question by Dec. 19.</p>\n<p>Five properties, five stages: conditional closure, sediment remedy and mill sale, priced remedy awaiting field work, upland closure with lowland removal, first assessment. Same river, same town, five conversations.</p>\n<h2>The argument happening right now</h2>\n<p>At City Hall this is current: the veneer parcel is where cleanup conditions meet a negotiation whose clock runs out with the year.</p>\n<p>On Oct. 9, 2025, the City announced exclusive negotiations with Romano Capital, through Romano Properties, LLC, for the about 24-acre Riverfront, a mix that could include hotel, retail, restaurants, open-air market, and housing. Mayor Jennifer Massey and Romano vice president Greg McGreevey spoke hopefully, paraphrased here on purpose: the live release returned a 404 on Dec. 21, 2026, and the cached text is unchecked against a live page or records copy, so exact quotes should not print. City Administrator John Walsh welcomed it in October 2025 and has since died; Christy Wurster took the interim job July 7, 2026, per the draft record.</p>\n<p>Talks were extended through 2026, per council packets, citing geotechnical work on liquefaction-prone soils. That expires before Jan. 1, 2027, so whether talks and housing are alive, extended, or over is the most perishable fact here. The City had not replied by Dec. 19; we do not use present tense beyond the dated record.</p>\n<p>Against that, resident Steve Topaz has argued in public, repeatedly: Aug. 2, 2023; Oct. 1 and 16, 2025; Jan. 21 and Sept. 16, 2026, in the minutes searched. He was not contacted; no interview is claimed. What follows is the public record, labeled exact or paraphrase.</p>\n<p>Approved Oct. 1, 2025 minutes confirm, in paraphrase, that Topaz and Art Leskowich presented groundwater data and contamination maps against building there. Leskowich, described as having a cleanup background, raised a lagoon liner, PFAS, and PCBs near a proposed barge facility, suggesting floating homes, light shipyards, and dry docks, all paraphrase. His figures are his claims, and he is same-side corroboration, not balance.</p>\n<p>Massey countered, in paraphrase: 2019 to 2023 investigations showed lagoon groundwater flowing east to the Multnomah Channel, not toward the Ranney wells, with scenarios from status quo to close-and-cap to marine expansion and a hybrid. Topaz questioned flow through rock and sand, also paraphrase. Later: Jan. 21, 2026, paraphrased concern over waterfront apartments; draft Sept. 16, 2026 minutes quote his &quot;strong suggestion not to build housing down there,&quot; exact in those draft minutes, the rest paraphrase.</p>\n<p>His sharpest wording comes from Oct. 16, 2025 comments transcribed by the Columbia County Directory from the recording, a single source for exact wording; minutes corroborate the substance. As transcribed, Topaz cited a &quot;huge contaminated plume,&quot; digging that keeps finding &quot;a great deal of contamination under that waterfront,&quot; and said &quot;having permanent residence on top of that toxic material ... is probably not a good idea.&quot; His recommendation: &quot;I really recommend you don&#x27;t put any residences on that piece of property.&quot;</p>\n<p>No named resident for waterfront housing was found in the minutes searched; we will not invent one. The balance is DEQ&#x27;s determination, the Romano track, and Massey&#x27;s counter. A supporter on the record belongs in an update; the invitation is genuine.</p>\n<p>All three records can be true at once. Which governs is St. Helens&#x27; public decision.</p>\n<h2>What we asked, who we asked, and what had not come back</h2>\n<p>This is the receipt. We sent written questions to three public offices Dec. 6, 2026, 11:09 to 11:20 p.m. Pacific, from the Columbia County Live business email, Travis Weber&#x27;s approval in the file. Each asked for a reply by Friday, Dec. 18, 2026, and said non-response would be noted. Below are paraphrases, labeled as such. No answer is invented.</p>\n<p><strong>To Oregon DEQ, paraphrased,</strong> to Katie Daugherty, Sarah Greenfield copied: brief current status on Boise White Paper ECSI 14, Armstrong ECSI 91, and Boise Veneer ECSI 3283; whether Pope &amp; Talbot field work still starts in 2027, and what first; whether residential use is contemplated on any parcel under current controls. Answer by Dec. 19, 2026: none.</p>\n<p><strong>To the Port of Columbia County, paraphrased,</strong> to Executive Director Sean P. Clark: confirm the 2027 start and first phase; Multnomah Plywood assessment timing; planned industrial reuse after cleanup. Answer by Dec. 19, 2026: none.</p>\n<p><strong>To the City of St. Helens, paraphrased,</strong> to Interim City Administrator Christy Wurster: current veneer redevelopment plan; whether housing is still on the table; status of the Business Oregon loan-funded mixed-use redevelopment. One premise there treated easements as recorded; recording is not proved, and we correct our own question in print rather than let it ride. Answer received by Dec. 19, 2026: none.</p>\n<p>Sweeps on Dec. 14, before the deadline, and Dec. 19, after it with a same-day recheck, searched sender addresses and agency domains and confirmed the three sends in Sent. Both times: 0 of 3. No nudges sent; nudges need Travis&#x27;s approval.</p>\n<p>That is documented silence past a deadline, as of Dec. 19, not a refusal. It confirms neither the 2027 start, the Romano mix, the loan, nor any parcel&#x27;s current status. If any agency replies after publication, we will fold it in the same day and note what changed. The inbox, unlike the creosote, should move eventually.</p>\n<h2>What happens next, on the calendars we can see</h2>\n<p>Dated steps and steps needing a fresh check stay in separate piles. Armstrong lowland construction is underway per DEQ, spring 2026 to 2028, final remedy unselected. Paper-mill sediment design was to finish a first phase in 2026, unconfirmed. Pope &amp; Talbot field work was expected in 2027, unconfirmed. Romano talks ran through 2026; their 2027 status must be confirmed, not assumed.</p>\n<p>Underneath sit the recording questions: veneer easement, Arcadia easement and judgment, City agreement. Answers, if they exist, are in County Clerk and DEQ records, our next step with Travis&#x27;s approval for any trip, fees, or contact.</p>\n<p>Near the history sign, the Bluff Trail sign tells an older story: Missoula Floods carving steep ground 18,000 to 12,000 years ago in its account, a quarry employing about 300 people in 1909, Columbia basalt building the courthouse and paving Portland streets. St. Helens has long built on this ground and argued about what it allows. The basalt, at least, never needed a management plan.</p>\n<figure class=\"wf-fig wf-photo\"><img src=\"/img/news/waterfront-12-bluff-trail-sign-travis-weber.webp\" width=\"1150\" height=\"2048\" alt=\"The Bluff Trail sign in St. Helens, Dec. 23, 2026, describing the basalt bluff, Nob Hill Nature Park, and the Missoula Floods. Photo by Trav\" loading=\"lazy\"><figcaption>The Bluff Trail sign in St. Helens, Dec. 23, 2026, describing the basalt bluff, Nob Hill Nature Park, and the Missoula Floods. Photo by Travis Weber / Columbia County Live.</figcaption></figure>\n<p>This is ground St. Helens keeps coming back to, and some of the county&#x27;s most documented. Both are in the public record. What gets built next should be decided with both maps open: the sign at South 1st and Tualatin, broom handles and all, and the cleanup files, where every answer comes with conditions.</p>\n<h2>Reader guide: five parcels, five answers</h2>\n<div class=\"wf-tablewrap\"><table><thead><tr><th>Parcel</th><th>In the record</th><th>Cleanup stage</th><th>Housing answer</th></tr></thead><tbody><tr><td>Boise veneer / Riverfront, about 24 acres city, about 22 in 2015 notice</td><td>Petroleum cap, lead in soil, groundwater ban</td><td>Conditional No Further Action 2015; recorded easement not proved</td><td>Protective including urban residential if conditions kept; Romano mix could include housing through 2026; resident opposition on record</td></tr><tr><td>Boise paper mill, ECSI 14, 1300 Kaster Road, about 204 acres in draft record</td><td>Sediment PCBs, dioxins and furans, PAHs, metals</td><td>March 2023 sediment decision; 30-acre Arcadia sale reported Dec. 22, 2025; remainder unstated</td><td>None in records obtained</td></tr><tr><td>Pope &amp; Talbot, 1550 Railroad Avenue, about 42 acres</td><td>Creosote in soil, groundwater, sediment</td><td>ROD Sept. 1, 2023; five areas, over $30 million; 2027 start unconfirmed</td><td>Industrial reuse, not housing</td></tr><tr><td>Armstrong, about 175 acres, about 36 upland</td><td>Dioxins and furans, arsenic, mercury, PAHs</td><td>Upland capped 2019; lowland work underway, finish expected 2028; final remedy unselected</td><td>None; vacant pending redevelopment</td></tr><tr><td>Multnomah Plywood, Old Portland Road</td><td>Phenols, petroleum</td><td>No decision; EPA preliminary assessment accepted Dec. 2025</td><td>None in records obtained</td></tr></tbody></table></div>\n<h2>Timeline from the records</h2>\n<ul><li>1910 to 1930: McCormick Mills sign stops. 1912 to 1960: creosote treatment. 1929 to 2018: Armstrong. 1957 to early 1990s: Multnomah Plywood. 1963: Port buys Pope &amp; Talbot. 1969 to 2008: Boise veneer mill.</li><li>May 1, 2015: DEQ, protective including urban residential with conditions. June 8, 2015: Conditional No Further Action; recording not proved. May 2, 2016: City agreement date, from a summary.</li><li>2017: Armstrong $77 million settlement. Summer 2019: upland capped. March 2023: Boise White Paper sediment decision. Sept. 1, 2023: Pope &amp; Talbot ROD.</li><li>July 22, 2025: Arcadia consent judgment signed, entry blank in our copy. Oct. 2025: forum, Massey counter, Romano talks, Topaz comments. Dec. 22, 2025: 30-acre sale reported, $7.5 million, secondary accounts.</li><li>Jan. 14, 2026: Pope &amp; Talbot remedy, $5.5 million Area 1 stack. Spring 2026 to 2028: Armstrong lowland work. June 2026: $4 million EPA grant reported, same money as January.</li><li>Through 2026: Romano talks extended, 2027 status unknown. Dec. 6, 2026: our questions. Dec. 18: deadline. Dec. 19: 0 of 3. Dec. 23: Travis Weber photos. 2027: Pope &amp; Talbot field work expected, unconfirmed.</li></ul>\n<h2>Sources and how we know this</h2>\n<p>DEQ veneer letter June 8, 2015; Oregon Bulletin May 1, 2015; DEQ Armstrong fact sheet and summary; DEQ Pope &amp; Talbot decision Sept. 1, 2023; Port minutes Jan. 14, 2026 and Port-DEQ summary; EPA 2026 selection list; Arcadia judgment signed July 22, 2025; City Romano release Oct. 9, 2025, cached, paraphrased; council minutes Oct. 1, 2025, Jan. 21, 2026, draft Sept. 16, 2026; Directory transcript Oct. 16, 2025; our Dec. 6 emails, Dec. 14 and 19 sweeps; Travis Weber photos Dec. 23, 2026. Artwork keeps original attribution; rights confirmed before publishing.</p></div>";
 function lightbox(im){var lb=document.getElementById('wf-lightbox');
  if(!lb){lb=document.createElement('div');lb.id='wf-lightbox';
   lb.innerHTML='<button aria-label="Close enlarged image">&times;</button><img alt=""><div class="wf-lb-cap"></div>';
   document.body.appendChild(lb);lb.onclick=function(){lb.hidden=true;document.body.style.overflow='';};}
  var big=lb.querySelector('img');big.src=im.src;big.alt=im.alt||'';
  var fig=im.closest('figure'),cap=fig?fig.querySelector('figcaption'):null;
  lb.querySelector('.wf-lb-cap').textContent=cap?cap.textContent:(im.alt||'');
  lb.hidden=false;document.body.style.overflow='hidden';}
 document.addEventListener('keydown',function(e){if(e.key==='Escape'){var lb=document.getElementById('wf-lightbox');if(lb&&!lb.hidden){lb.hidden=true;document.body.style.overflow='';}}});
 function enrich(){var box=document.getElementById('tab-news-reader');if(!box||box.hidden)return;
  var title=document.getElementById('tab-news-reader-title');
  if(!title||title.textContent.trim()!==TITLE)return;
  var body=document.getElementById('tab-news-reader-body');
  if(body&&!body.querySelector('.wf-story')){body.innerHTML=RICH;
   body.querySelectorAll('.wf-fig img').forEach(function(im){im.title='Tap to enlarge';im.onclick=function(){lightbox(im);};});}
  if(!document.getElementById('wf-dek')){var d=document.createElement('p');d.id='wf-dek';d.className='wf-dek';d.textContent=DEK;title.insertAdjacentElement('afterend',d);}
  var img=document.getElementById('tab-news-reader-img');if(img)img.classList.add('wf-fill');}
 function thumbs(){document.querySelectorAll('#home-news-feature img,#tab-news-feature img').forEach(function(im){if(im.src.indexOf('waterfront-card')!==-1)im.classList.add('wf-fill');});}
 var scheduled=false;function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(function(){scheduled=false;enrich();thumbs();});}
 function start(){if(!document.body){setTimeout(start,50);return;}
  new MutationObserver(schedule).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});schedule();}
 start();
 document.addEventListener('click',function(){[0,150,500,1200].forEach(function(t){setTimeout(enrich,t);});},true);
})();
