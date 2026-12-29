#!/usr/bin/env python3
"""Per-story static page generator for the county Live sites.

Reads data/news.json + data/news-extra.json from a site tree, merges them
EXACTLY the way tab-news.js does (feed first, then extras; dedupe by
normalized headline keeping the longer summary; sort by date desc, then
summary length desc), and emits:

  stories/<slug>/index.html   one pre-rendered page per story (Patch-style
                              article page: kicker/source line, headline,
                              deck, byline + date, hero image + credit,
                              single-column reading measure, share row,
                              more-stories cards at the foot, NewsArticle
                              JSON-LD + full OG/Twitter head)
  stories/index.html          tiny redirect to the site home
  sitemap.xml                 homepage + every story page
  sitemap-news.xml            Google News sitemap (stories <= 48h old)
  feed.xml                    RSS 2.0 feed of the stories

Slugs are assigned at exact parity with tab-news.js phase 1: a record's
own `slug` field, else the slugMap transfer from the same-headline
curated record, else the JS runtime slugify — so a page URL always
matches the slug the site's own share buttons and ?s= links use. The
stories/ directory is GENERATOR-OWNED: it is rebuilt wholesale each
run, so pages for removed stories never linger as orphans.

Output is deterministic for a given data set (no wall-clock timestamps),
so the fetcher cycle only commits when the news data actually changed.

Usage:
  generate_story_pages.py --site-dir /path/to/site \
      --base-url https://columbiacountylive.com \
      --site-name "Columbia County Live" \
      --own-source "Columbia County Live" \
      --county "Columbia County, Oregon" \
      --default-image https://columbiacountylive.com/img/hero-vernonia.jpg
"""
import argparse
import datetime as dt
import html
import json
import os
import re
import shutil
import sys
import urllib.parse
from email.utils import format_datetime

# ---------------------------------------------------------------- merge

def norm_key(title):
    return re.sub(r'[^a-z0-9]+', ' ', (title or '').lower()).strip()


def _richness(s):
    return sum(1 for k in ('slug', 'byline', 'dek', 'featured',
                           'img_credit', 'img', 'url', 'docs', 'video', 'published_at') if s.get(k))


def load_stories(data_dir):
    """Merge + slug assignment at EXACT parity with tab-news.js
    (phase 1, ccl-v210 / tcl-v92): feed first, then extras; dedupe by
    normalized headline keeping the longer summary (ties keep the
    first record); a slugMap keyed by headline transfers the curated
    extras slug onto the winning record; any story still slugless
    gets the JS runtime slugify. One deliberate addition: display
    metadata the fetcher's feed mirror strips (byline, dek, featured,
    img_credit, img_origin) is refilled from the same-headline twin
    record, so a page never loses the story's own byline to a
    merge-tie artifact."""
    merged = []
    seen = {}
    slug_map = {}
    twins = {}
    for fname in ('news.json', 'news-extra.json'):
        path = os.path.join(data_dir, fname)
        try:
            with open(path, encoding='utf-8') as fh:
                data = json.load(fh)
        except Exception:
            data = {}
        for s in (data.get('stories') or []):
            key = norm_key(s.get('title'))
            if not key:
                continue
            if s.get('slug'):
                slug_map[key] = s['slug']
            if key not in twins or _richness(s) > _richness(twins[key]):
                twins[key] = s
            if key in seen:
                prev = merged[seen[key]]
                if len(s.get('summary') or '') > len(prev.get('summary') or ''):
                    merged[seen[key]] = s
                continue
            seen[key] = len(merged)
            merged.append(s)
    for s in merged:
        key = norm_key(s.get('title'))
        if not s.get('slug') and slug_map.get(key):
            s['slug'] = slug_map[key]
        twin = twins.get(key)
        if twin is not None and twin is not s:
            for field in ('byline', 'dek', 'featured',
                          'img_credit', 'img_origin', 'docs', 'video', 'published_at'):
                if not s.get(field) and twin.get(field):
                    s[field] = twin[field]
    merged.sort(key=lambda s: (s.get('date') or '',
                               len(s.get('summary') or '')), reverse=True)
    return merged


def slugify(title):
    """Phase 1's JS runtime slugify (tab-news.js), replicated exactly:
    lowercase, [^a-z0-9]+ -> '-', trim hyphens, slice(0, 64), strip
    trailing hyphens. Used only for stories with no data slug anywhere
    (the curated extras slugs — written with a word-boundary rule —
    always win via the record field / slugMap)."""
    slug = re.sub(r'[^a-z0-9]+', '-', (title or '').lower()).strip('-')
    return slug[:64].rstrip('-') or 'story'


def assign_slugs(stories):
    used = {}
    for s in stories:
        base = (s.get('slug') or '').strip() or slugify(s.get('title'))
        slug = base
        n = 2
        while slug in used:
            slug = '%s-%d' % (base, n)
            n += 1
        used[slug] = True
        s['_slug'] = slug
    return stories


# ---------------------------------------------------------------- text

def esc(s):
    return html.escape(str(s if s is not None else ''), quote=True)

URL_RE = re.compile(r'https?://[^\s<]+')


def linkify(text):
    """Escape text, then anchor bare URLs (trailing punctuation stays text)."""
    def repl(m):
        url, trail = m.group(0), ''
        while url and url[-1] in '.,;:!?':
            trail, url = url[-1] + trail, url[:-1]
        while url.endswith(')') and url.count('(') < url.count(')'):
            trail, url = ')' + trail, url[:-1]
        return '<a href="%s">%s</a>%s' % (url, url, trail)
    return URL_RE.sub(repl, esc(text))


HR_LINE = re.compile(r'^\s*(?:-{3,}|\*{3,}|_{3,})\s*$')


def paragraphs(summary):
    text = (summary or '').strip()
    if not text:
        return []
    # Drop markdown horizontal-rule lines (---, ***, ___) so a rule in
    # the source draft never renders as a literal paragraph of dashes.
    text = '\n'.join(ln for ln in text.split('\n') if not HR_LINE.match(ln))
    return [p.strip() for p in re.split(r'\n\s*\n', text) if p.strip()]


def deck_of(s):
    """The card deck: explicit dek field, else first paragraph (truncated
    the way tab-news.js splitStory truncates an over-long single block)."""
    paras = paragraphs(s.get('summary'))
    first = paras[0] if paras else ''
    dek = (s.get('dek') or '').strip()
    if dek:
        return dek
    if len(first) > 220:
        cut = first.rfind(' ', 0, 220)
        if cut < 80:
            cut = 220
        return first[:cut] + '…'
    return first


def meta_description(s):
    d = deck_of(s)
    if len(d) > 200:
        cut = d.rfind(' ', 0, 200)
        d = d[:cut if cut > 60 else 200] + '…'
    return d


def parse_date(date_str):
    try:
        return dt.date.fromisoformat((date_str or '').strip())
    except Exception:
        return None


def long_date(date_str):
    d = parse_date(date_str)
    if not d:
        return ''
    return '%s, %s %d, %d' % (d.strftime('%A'), d.strftime('%B'),
                              d.day, d.year)


def when_label(date_str, today):
    d = parse_date(date_str)
    if not d:
        return ''
    days = (today - d).days
    if days <= 0:
        return 'Today'
    if days == 1:
        return 'Yesterday'
    return '%s, %s %d' % (d.strftime('%a'), d.strftime('%b'), d.day)


def published_dt(s):
    """Exact publish instant when the record carries one
    (`published_at`, ISO 8601); else the legacy date-at-09:00 default.
    Hand-edits to generated pages do not survive regeneration, so a
    midnight flip must live in the record, not in the output HTML."""
    raw = ''
    if isinstance(s, dict):
        raw = (s.get('published_at') or s.get('published_time') or '').strip()
        date_str = s.get('date')
    else:
        date_str = s
        if isinstance(date_str, str) and 'T' in date_str:
            raw = date_str.strip()
    if raw:
        try:
            aware = dt.datetime.fromisoformat(raw.replace('Z', '+00:00'))
            if aware.tzinfo is None:
                aware = aware.replace(
                    tzinfo=dt.timezone(dt.timedelta(hours=-8)))
            return aware
        except Exception:
            pass
    d = parse_date(date_str if isinstance(date_str, str) else '')
    if not d:
        return None
    return dt.datetime(d.year, d.month, d.day, 9, 0,
                       tzinfo=dt.timezone(dt.timedelta(hours=-8)))


def iso_pub(s):
    aware = published_dt(s)
    return aware.isoformat() if aware else ''


def rfc822_pub(s):
    aware = published_dt(s)
    return format_datetime(aware) if aware else ''


def absolutize(url, base_url):
    u = (url or '').strip()
    if not u:
        return ''
    if u.startswith('http://') or u.startswith('https://'):
        return u
    if u.startswith('/'):
        return base_url + u
    return base_url + '/' + u


# ---------------------------------------------------------------- design
# Patch-modeled article page in the house tokens (style.css :root):
# cream paper ground, deep-green accent, warm orange for the kicker and
# small accents, Georgia display for headlines, system sans for body.
# Branding is restrained: a wordmark bar, one paint-gradient rule, the
# founding-paint pill reserved for the outbound "Read the full story"
# button, exactly where the in-site reader uses it.

PAGE_CSS = """
:root{
  --bg:#f1ecdc; --panel:#fbf8ee; --panel-2:#f0ead6; --border:#d9d1b6;
  --text:#1e2b1f; --muted:#5d6b57; --accent:#2e5d3a; --accent-dark:#1e4228;
  --warm:#b0511c; --warm-fill:#e9a44a;
  --sans:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  --display:Georgia,"Iowan Old Style","Palatino Linotype","Times New Roman",serif;
  --shadow:0 1px 2px rgba(43,52,30,.06),0 10px 28px rgba(43,52,30,.07);
}
@media (prefers-color-scheme:dark){
  :root{ --bg:#26282d; --panel:#2e3036; --panel-2:#34373d; --border:#4a4d54;
    --text:#eceade; --muted:#a9a695; --accent:#8fc79b; --accent-dark:#bfe3c8;
    --shadow:0 1px 2px rgba(0,0,0,.3),0 10px 28px rgba(0,0,0,.35); }
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:linear-gradient(180deg,#faf6ea,var(--bg) 480px) no-repeat,var(--bg);
  color:var(--text);font-family:var(--sans);-webkit-font-smoothing:antialiased}
@media (prefers-color-scheme:dark){ body{background:var(--bg)} }
a{color:var(--accent-dark)}
.sitebar{border-bottom:1px solid var(--border);background:var(--panel)}
.sitebar-in{max-width:1060px;margin:0 auto;padding:12px 20px;display:flex;
  align-items:baseline;gap:14px;flex-wrap:wrap}
.wordmark{font-family:var(--display);font-weight:700;font-size:1.32rem;
  color:var(--text);text-decoration:none;letter-spacing:.01em}
.wordmark em{font-style:normal;color:var(--accent)}
.sitebar .tag{color:var(--muted);font-size:.82rem}
.sitebar nav{margin-left:auto;display:flex;gap:16px}
.sitebar nav a{color:var(--accent-dark);font-weight:700;font-size:.9rem;text-decoration:none}
.sitebar nav a:hover{text-decoration:underline}
.paintrule{height:5px;background:linear-gradient(90deg,var(--accent),var(--warm-fill) 55%,var(--warm))}
.wrap{max-width:1060px;margin:0 auto;padding:26px 20px 8px}
article.story{max-width:700px;margin:0 auto}
.kicker{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:2px 0 10px}
.kicker .src{font-size:.78rem;font-weight:800;letter-spacing:.13em;
  text-transform:uppercase;color:var(--warm)}
.xbadge{display:inline-block;font-size:.68rem;font-weight:800;letter-spacing:.06em;
  text-transform:uppercase;color:#7a2d05;padding:4px 10px;border-radius:999px;
  background:linear-gradient(120deg,#ffd9a0,#ffb35c 55%,#ffcf87);
  box-shadow:0 2px 10px rgba(255,122,26,.45)}
h1{font-family:var(--display);font-weight:700;font-size:2.3rem;line-height:1.14;
  margin:0 0 12px;letter-spacing:-.005em}
.dek{font-size:1.21rem;line-height:1.5;color:var(--muted);margin:0 0 16px}
.byline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  padding:10px 0 14px;border-bottom:1px solid var(--border);
  font-size:.93rem;color:var(--muted)}
.byline .who{font-weight:700;color:var(--text)}
figure.hero{margin:20px 0 8px}
figure.hero img{width:100%;height:auto;display:block;border-radius:16px;box-shadow:var(--shadow)}
figure.hero figcaption{font-size:.8rem;color:var(--muted);margin-top:7px;line-height:1.45}
figure.docfig{margin:20px 0 24px;padding:10px;background:#fff;
  border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow)}
figure.docfig img{width:100%;height:auto;display:block;border-radius:8px}
figure.docfig figcaption{font-size:.86rem;line-height:1.5;color:var(--muted);margin-top:9px}
figure.docfig .doccap{font-weight:600;color:var(--text)}
figure.docfig .docsrc{display:block;margin-top:3px;font-size:.78rem}
.body{margin-top:14px}
.body p{font-size:1.07rem;line-height:1.68;margin:0 0 1.15em}
.body p:first-of-type{margin-top:6px}
.chapter-title{font-family:var(--display);font-weight:900;font-size:clamp(2.3rem,7vw,3.8rem);line-height:1.02;letter-spacing:-.025em;margin:1.75em 0 .65em;padding-top:.55em;border-top:6px solid #c2410c;color:#9a3412}
.chapter-title .chapter-kicker{display:block;font-family:var(--sans);font-size:.82rem;font-weight:900;letter-spacing:.2em;text-transform:uppercase;color:#14532d;margin-bottom:.55rem}
article.story.has-chapters h1{background:#14342b;color:#fff7e8;padding:.55em .65em;border-radius:14px;line-height:1.05}
figure.story-video{margin:18px 0}
figure.story-video video{width:100%;max-width:520px;display:block;margin:0 auto;border-radius:12px}
figure.story-video figcaption{text-align:center;font-size:.86rem;color:var(--muted);margin-top:8px;line-height:1.45}
@media (max-width:760px){.chapter-title{font-size:2.35rem;margin-top:1.5em}}
.srcline{margin-top:26px;padding:14px 16px;background:var(--panel-2);
  border:1px solid var(--border);border-radius:12px;font-size:.92rem;color:var(--muted)}
.readfull{display:inline-block;margin-top:10px;font-weight:800;color:#b95e06;
  background:linear-gradient(rgba(255,252,246,.45),rgba(255,252,246,.45)),var(--paint) center/cover no-repeat;
  border:1px solid #e85d04;border-radius:999px;padding:9px 16px;text-decoration:none}
.sharerow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  margin:22px 0 4px;padding:14px 0;border-top:1px solid var(--border)}
.sharerow .lbl{font-size:.82rem;font-weight:800;letter-spacing:.1em;
  text-transform:uppercase;color:var(--muted);margin-right:2px}
.sharebtn{appearance:none;border:1px solid var(--border);background:var(--panel);
  color:var(--accent-dark);font:inherit;font-weight:700;font-size:.9rem;
  border-radius:999px;padding:8px 15px;cursor:pointer;text-decoration:none;
  display:inline-flex;align-items:center;gap:7px}
.sharebtn:hover{border-color:var(--accent)}
.sharebtn svg{width:15px;height:15px;flex:none}
.morewrap{max-width:1060px;margin:34px auto 0;padding:0 20px 10px}
.morewrap h2{font-family:var(--display);font-size:1.35rem;margin:0 0 4px}
.morewrap .sub{color:var(--muted);font-size:.9rem;margin:0 0 16px}
.moregrid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.mcard{background:var(--panel);border:1px solid var(--border);border-radius:16px;
  overflow:hidden;box-shadow:var(--shadow);text-decoration:none;color:var(--text);
  display:flex;flex-direction:column}
.mcard img{width:100%;height:150px;object-fit:cover;display:block}
.mcard .mbody{padding:13px 15px 15px;display:flex;flex-direction:column;gap:6px}
.mcard .meta{font-size:.76rem;font-weight:700;letter-spacing:.05em;
  text-transform:uppercase;color:var(--warm)}
.mcard .mtitle{font-family:var(--display);font-weight:700;font-size:1.06rem;line-height:1.28}
.mcard .mdek{font-size:.88rem;line-height:1.45;color:var(--muted)}
.backrow{max-width:700px;margin:26px auto 0;padding:0 0 6px}
.backrow a{font-weight:800;color:#b95e06;text-decoration:none}
.sitefoot{margin-top:38px;border-top:1px solid var(--border);background:var(--panel)}
.sitefoot-in{max-width:1060px;margin:0 auto;padding:18px 20px 26px;
  color:var(--muted);font-size:.88rem;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline}
.sitefoot .fname{font-family:var(--display);font-weight:700;color:var(--text);font-size:1.02rem}
@media (max-width:760px){
  h1{font-size:1.78rem}
  .dek{font-size:1.08rem}
  .moregrid{grid-template-columns:1fr}
  .mcard img{height:170px}
  .wrap{padding-top:18px}
}
"""

SHARE_SVG = ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
             'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" '
             'aria-hidden="true"><circle cx="18" cy="5" r="3"/>'
             '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>'
             '<path d="M8.6 10.6l6.8-4.2M8.6 13.4l6.8 4.2"/></svg>')

SHARE_JS = """
<script>
(function(){
  var url = %URL%, title = %TITLE%, text = %TEXT%;
  function flash(btn, msg){ var o = btn.getAttribute('data-label') || btn.textContent;
    if(!btn.getAttribute('data-label')) btn.setAttribute('data-label', o);
    btn.textContent = msg; setTimeout(function(){ btn.textContent = o; }, 2200); }
  function copy(btn){
    function done(){ flash(btn, 'Link copied'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function(){ legacy(); });
    } else { legacy(); }
    function legacy(){
      var ta = document.createElement('textarea'); ta.value = url;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch(e){}
      document.body.removeChild(ta);
    }
  }
  document.querySelectorAll('[data-share]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if (navigator.share) {
        navigator.share({ title: title, text: text, url: url }).catch(function(){});
      } else { copy(btn); }
    });
  });
  document.querySelectorAll('[data-copy]').forEach(function(btn){
    btn.addEventListener('click', function(){ copy(btn); });
  });
})();
</script>
"""


# ---------------------------------------------------------------- render

def byline_of(s, cfg):
    own = (s.get('source') or '') == cfg['own_source']
    if own:
        return (s.get('byline') or '').strip() or 'Staff Report'
    return 'Summarized from ' + (s.get('source') or cfg['site_name'])


def json_ld(s, cfg, page_url, img_abs):
    own = (s.get('source') or '') == cfg['own_source']
    byline = (s.get('byline') or '').strip()
    if own and byline.lower().startswith('by '):
        author = {'@type': 'Person', 'name': byline[3:].strip()}
    elif own:
        author = {'@type': 'Organization', 'name': cfg['site_name'],
                  'url': cfg['base_url'] + '/'}
    else:
        author = {'@type': 'Organization', 'name': s.get('source') or ''}
    ld = {
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        'headline': s.get('title') or '',
        'description': meta_description(s),
        'datePublished': iso_pub(s),
        'dateModified': iso_pub(s),
        'author': author,
        'publisher': {
            '@type': 'Organization',
            'name': cfg['site_name'],
            'url': cfg['base_url'] + '/',
            'logo': {'@type': 'ImageObject', 'url': cfg['default_image']},
        },
        'mainEntityOfPage': {'@type': 'WebPage', '@id': page_url},
        'articleSection': 'Local News',
        'inLanguage': 'en-US',
    }
    if img_abs:
        ld['image'] = [img_abs]
    return json.dumps(ld, ensure_ascii=False).replace('</', '<\\/')


def related_cards(s, stories, cfg, today):
    idx = stories.index(s)
    pool = stories[idx + 1:] + stories[:idx]
    cards = []
    for r in pool[:3]:
        rurl = '/stories/%s/' % r['_slug']
        img = absolutize(r.get('img'), cfg['base_url'])
        meta = when_label(r.get('date'), today)
        if r.get('source'):
            meta = (meta + ' · ' if meta else '') + r['source']
        cards.append(
            '<a class="mcard" href="%s">%s<span class="mbody">'
            '<span class="meta">%s</span>'
            '<span class="mtitle">%s</span>'
            '<span class="mdek">%s</span></span></a>' % (
                esc(rurl),
                ('<img src="%s" alt="" loading="lazy">' % esc(img)) if img else '',
                esc(meta), esc(r.get('title')), esc(deck_of(r))))
    if not cards:
        return ''
    return ('<section class="morewrap"><h2>More local news</h2>'
            '<p class="sub">The latest from %s, newest first.</p>'
            '<div class="moregrid">%s</div></section>'
            % (esc(cfg['site_name']), ''.join(cards)))


def docfig_html(d, base):
    """One documentary-evidence figure (Dec 5, 2026): a genuine document
    crop from the story record's `docs` list — {img, after, caption,
    source, alt}. The image links to itself for tap-to-enlarge."""
    img = absolutize((d.get('img') or '').strip(), base)
    if not img:
        return ''
    cap = (d.get('caption') or '').strip()
    src = (d.get('source') or '').strip()
    fc = ''
    if cap:
        fc += '<span class="doccap">%s</span>' % esc(cap)
    if src:
        fc += ('<span class="docsrc">%s Tap the image to see it full '
               'size.</span>' % esc(src))
    return ('<figure class="docfig"><a href="%s" target="_blank" '
            'rel="noopener"><img src="%s" alt="%s" loading="lazy"></a>%s'
            '</figure>' % (
                esc(img), esc(img), esc(d.get('alt') or ''),
                ('<figcaption>%s</figcaption>' % fc) if fc else ''))



CHAPTER_RE = re.compile(r'^Chapter (\d+):\s*(.+)$')


def chapter_html(p):
    m = CHAPTER_RE.match((p or '').strip())
    if not m:
        return None
    return ('<h2 class="chapter-title"><span class="chapter-kicker">'
            'Chapter %s</span>%s</h2>' % (esc(m.group(1)), esc(m.group(2))))


def video_html(s, base):
    """Story promo/documentary video from the record's `video` field:
    {src, poster, caption} or a bare src string. Lives in the data so
    regeneration cannot drop the player (Dec 18, 2026)."""
    v = s.get('video')
    if not v:
        return ''
    if isinstance(v, str):
        v = {'src': v}
    src = absolutize((v.get('src') or '').strip(), base)
    if not src:
        return ''
    poster = absolutize((v.get('poster') or '').strip(), base)
    cap = (v.get('caption') or '').strip()
    return ('<figure class="story-video"><video controls playsinline '
            'preload="metadata"%s src="%s"></video>%s</figure>' % (
                (' poster="%s"' % esc(poster)) if poster else '',
                esc(src),
                ('<figcaption>%s</figcaption>' % esc(cap)) if cap else ''))


def render_story(s, stories, cfg, today):
    base = cfg['base_url']
    page_url = '%s/stories/%s/' % (base, s['_slug'])
    own = (s.get('source') or '') == cfg['own_source']
    img_abs = absolutize(s.get('img'), base) or cfg['default_image']
    img_rel = (s.get('img') or '').strip()
    paras = paragraphs(s.get('summary'))
    dek = deck_of(s)
    show_dek = bool(dek) and (not paras or dek != paras[0])
    rich_html = ''
    rich_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'rich-stories', s['_slug'] + '.html')
    if os.path.isfile(rich_path):
        with open(rich_path, encoding='utf-8') as fh:
            rich_html = fh.read()
    if rich_html and s.get('dek'):
        dek = s['dek']; show_dek = True
    byline = byline_of(s, cfg)
    date_long = long_date(s.get('date'))
    fb_share = ('https://www.facebook.com/sharer/sharer.php?u=' +
                urllib.parse.quote(page_url, safe=''))
    share_js = (SHARE_JS.replace('%URL%', json.dumps(page_url))
                        .replace('%TITLE%', json.dumps(s.get('title') or ''))
                        .replace('%TEXT%', json.dumps(dek)))
    parts = []
    parts.append('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">')
    parts.append('<meta name="viewport" content="width=device-width, initial-scale=1">')
    parts.append('<title>%s — %s</title>' % (esc(s.get('title')), esc(cfg['site_name'])))
    parts.append('<meta name="description" content="%s">' % esc(meta_description(s)))
    parts.append('<link rel="canonical" href="%s">' % esc(page_url))
    parts.append('<meta property="og:type" content="article">')
    parts.append('<meta property="og:site_name" content="%s">' % esc(cfg['site_name']))
    parts.append('<meta property="og:title" content="%s">' % esc(s.get('title')))
    parts.append('<meta property="og:description" content="%s">' % esc(meta_description(s)))
    parts.append('<meta property="og:url" content="%s">' % esc(page_url))
    parts.append('<meta property="og:image" content="%s">' % esc(img_abs))
    parts.append('<meta name="twitter:card" content="summary_large_image">')
    parts.append('<meta name="twitter:title" content="%s">' % esc(s.get('title')))
    parts.append('<meta name="twitter:description" content="%s">' % esc(meta_description(s)))
    parts.append('<meta name="twitter:image" content="%s">' % esc(img_abs))
    if s.get('date'):
        parts.append('<meta property="article:published_time" content="%s">'
                     % esc(iso_pub(s)))
    parts.append('<link rel="alternate" type="application/rss+xml" title="%s — Stories" href="/feed.xml">'
                 % esc(cfg['site_name']))
    parts.append('<script type="application/ld+json">%s</script>'
                 % json_ld(s, cfg, page_url, img_abs))
    parts.append('<style>%s</style>' % PAGE_CSS)
    parts.append('<style>:root{--paint:url("/img/founding-paint.jpg")}</style>')
    if rich_html:
        css_path = rich_path[:-5] + '.css'
        if os.path.isfile(css_path):
            with open(css_path, encoding='utf-8') as fh:
                parts.append('<style>%s</style>' % fh.read())
    parts.append('</head>\n<body>')
    parts.append(
        '<header class="sitebar"><div class="sitebar-in">'
        '<a class="wordmark" href="/">%s</a>'
        '<span class="tag">Free local news · %s</span>'
        '<nav><a href="/">Home</a><a href="/">Events &amp; news</a></nav>'
        '</div></header><div class="paintrule"></div>' % (
            cfg['wordmark_html'], esc(cfg['county'])))
    has_chapters = any(CHAPTER_RE.match(p.strip()) for p in paras)
    parts.append('<div class="wrap"><article class="story%s">' % (' has-chapters' if has_chapters else ''))
    kicker = '<div class="kicker"><span class="src">%s</span>' % esc(s.get('source') or cfg['site_name'])
    if own and s.get('exclusive') is True:
        kicker += '<span class="xbadge">%s Exclusive</span>' % esc(cfg['site_name'])
    elif own:
        kicker += '<span class="xbadge">%s Original Reporting</span>' % esc(cfg['site_name'])
    kicker += '</div>'
    parts.append(kicker)
    parts.append('<h1>%s</h1>' % esc(s.get('title')))
    if show_dek:
        parts.append('<p class="dek">%s</p>' % esc(dek))
    parts.append('<div class="byline"><span class="who">%s</span>%s</div>' % (
        esc(byline), ('<span>·</span><span>%s</span>' % esc(date_long)) if date_long else ''))
    if img_rel and not rich_html:
        cap = (s.get('img_credit') or '').strip()
        parts.append('<figure class="hero"><img src="%s" alt="%s">%s</figure>' % (
            esc(absolutize(img_rel, base)), esc(s.get('title')),
            ('<figcaption>%s</figcaption>' % esc(cap)) if cap else ''))
    parts.append('<div class="body">')
    vid = video_html(s, base)
    if vid:
        parts.append(vid)
    docs = s.get('docs') or []
    if rich_html:
        parts.append(rich_html)
    for p in ([] if rich_html else paras):
        parts.append(chapter_html(p) or ('<p>%s</p>' % linkify(p)))
        for d in docs:
            if (d.get('after') or '') and d['after'] in p:
                parts.append(docfig_html(d, base))
    parts.append('</div>')
    if own:
        parts.append(
            '<div class="srcline">Original reporting by %s.</div>' % (
                esc(cfg['site_name'])))
    elif s.get('url'):
        parts.append(
            '<div class="srcline">Summarized from %s.<br>'
            '<a class="readfull" href="%s" target="_blank" '
            'rel="noopener">Read the full story at %s &rarr;</a></div>' % (
                esc(s.get('source')), esc(s.get('url')), esc(s.get('source'))))
    parts.append(
        '<div class="sharerow"><span class="lbl">Share</span>'
        '<button class="sharebtn" type="button" data-share>%sShare this story</button>'
        '<button class="sharebtn" type="button" data-copy>Copy link</button>'
        '<a class="sharebtn" href="%s" target="_blank" rel="noopener">Post to Facebook</a>'
        '</div>' % (SHARE_SVG, esc(fb_share)))
    parts.append('</article>')
    parts.append('<div class="backrow"><a href="/">&larr; More in Events &amp; news at %s</a></div>'
                 % esc(cfg['site_name']))
    parts.append('</div>')
    parts.append(related_cards(s, stories, cfg, today))
    parts.append(
        '<footer class="sitefoot"><div class="sitefoot-in">'
        '<span class="fname">%s</span><span>Free local news for %s — '
        'roads, rivers, weather, events and the stories in between.</span>'
        '<span><a href="/">%s home</a></span>'
        '</div></footer>' % (esc(cfg['site_name']), esc(cfg['county']),
                             esc(cfg['host'])))
    parts.append(share_js)
    parts.append('<link rel="stylesheet" href="../../partners.css?v=1">\n<script src="../../partner-data.js?v=1"></script>\n<script src="../../partners.js?v=1"></script>')
    parts.append('<script data-goatcounter="https://%s.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>' % cfg['host'].split('.')[0])
    parts.append('</body>\n</html>')
    return '\n'.join(parts) + '\n'


# ---------------------------------------------------------------- feeds

from xml.sax.saxutils import escape as xesc


def render_sitemap(stories, cfg):
    newest = max((s.get('date') or '' for s in stories), default='')
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
           '<url><loc>%s/</loc>%s</url>' % (
               cfg['base_url'],
               ('<lastmod>%s</lastmod>' % newest) if newest else '')]
    for s in stories:
        out.append('<url><loc>%s/stories/%s/</loc>%s</url>' % (
            cfg['base_url'], s['_slug'],
            ('<lastmod>%s</lastmod>' % s['date']) if s.get('date') else ''))
    out.append('</urlset>')
    return '\n'.join(out) + '\n'


def render_news_sitemap(stories, cfg, today):
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
           'xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">']
    for s in stories:
        d = parse_date(s.get('date'))
        if not d or not (-1 <= (today - d).days <= 2):
            continue
        out.append(
            '<url><loc>%s/stories/%s/</loc><news:news><news:publication>'
            '<news:name>%s</news:name><news:language>en</news:language>'
            '</news:publication><news:publication_date>%s</news:publication_date>'
            '<news:title>%s</news:title></news:news></url>' % (
                cfg['base_url'], s['_slug'], xesc(cfg['site_name']),
                iso_pub(s), xesc(s.get('title') or '')))
    out.append('</urlset>')
    return '\n'.join(out) + '\n'


def render_rss(stories, cfg):
    newest = max((s.get('date') or '' for s in stories), default='')
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
           '<channel>',
           '<title>%s — Local News</title>' % xesc(cfg['site_name']),
           '<link>%s/</link>' % cfg['base_url'],
           '<atom:link href="%s/feed.xml" rel="self" type="application/rss+xml"/>'
           % cfg['base_url'],
           '<description>Local news stories from %s — %s.</description>'
           % (xesc(cfg['site_name']), xesc(cfg['county'])),
           '<language>en-us</language>']
    if newest:
        out.append('<lastBuildDate>%s</lastBuildDate>' % rfc822_pub(newest))
    for s in stories[:30]:
        url = '%s/stories/%s/' % (cfg['base_url'], s['_slug'])
        out.append('<item>')
        out.append('<title>%s</title>' % xesc(s.get('title') or ''))
        out.append('<link>%s</link>' % url)
        out.append('<guid isPermaLink="true">%s</guid>' % url)
        if s.get('date'):
            out.append('<pubDate>%s</pubDate>' % rfc822_pub(s))
        out.append('<description>%s</description>' % xesc(deck_of(s)))
        if s.get('source'):
            out.append('<category>%s</category>' % xesc(s['source']))
        out.append('</item>')
    out.append('</channel>')
    out.append('</rss>')
    return '\n'.join(out) + '\n'


REDIRECT_PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Stories — %(site)s</title>
<meta http-equiv="refresh" content="0; url=/">
<link rel="canonical" href="%(base)s/">
</head><body><p><a href="/">Go to %(site)s</a></p></body></html>
"""


# ---------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--site-dir', required=True)
    ap.add_argument('--base-url', required=True)
    ap.add_argument('--site-name', required=True)
    ap.add_argument('--own-source', required=True)
    ap.add_argument('--county', required=True)
    ap.add_argument('--default-image', required=True)
    args = ap.parse_args(argv)

    try:
        from zoneinfo import ZoneInfo
        today = dt.datetime.now(ZoneInfo('America/Los_Angeles')).date()
    except Exception:
        today = dt.date.today()

    cfg = {
        'base_url': args.base_url.rstrip('/'),
        'site_name': args.site_name,
        'own_source': args.own_source,
        'county': args.county,
        'default_image': args.default_image,
        'host': re.sub(r'^https?://', '', args.base_url.rstrip('/')),
        'wordmark_html': esc(args.site_name).replace(
            ' Live', ' <em>Live</em>'),
    }

    data_dir = os.path.join(args.site_dir, 'data')
    stories = assign_slugs(load_stories(data_dir))
    if not stories:
        print('story-pages: no stories found in %s — refusing to wipe' % data_dir)
        return 1

    stories_dir = os.path.join(args.site_dir, 'stories')
    if os.path.isdir(stories_dir):
        shutil.rmtree(stories_dir)
    os.makedirs(stories_dir)

    for s in stories:
        page_dir = os.path.join(stories_dir, s['_slug'])
        os.makedirs(page_dir)
        with open(os.path.join(page_dir, 'index.html'), 'w',
                  encoding='utf-8') as fh:
            fh.write(render_story(s, stories, cfg, today))

    with open(os.path.join(stories_dir, 'index.html'), 'w',
              encoding='utf-8') as fh:
        fh.write(REDIRECT_PAGE % {'site': esc(cfg['site_name']),
                                  'base': cfg['base_url']})
    with open(os.path.join(stories_dir, '.story-pages-generated'), 'w',
              encoding='utf-8') as fh:
        fh.write('%d story pages\n' % len(stories))

    for fname, content in (
            ('sitemap.xml', render_sitemap(stories, cfg)),
            ('sitemap-news.xml', render_news_sitemap(stories, cfg, today)),
            ('feed.xml', render_rss(stories, cfg))):
        with open(os.path.join(args.site_dir, fname), 'w',
                  encoding='utf-8') as fh:
            fh.write(content)

    print('story-pages: %d pages for %s (featured/first: %s)'
          % (len(stories), cfg['site_name'],
             stories[0]['_slug'] if stories else '-'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
