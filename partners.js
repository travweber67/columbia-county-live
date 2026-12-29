// Shared by both county sites. The only entry point for approved placements is partner-data.js.
(() => {
  'use strict';
  const data = window.countyPartners;
  if (!data) return;
  const $ = id => document.getElementById(id);
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const link = (label, href, cls) => {
    const el = make('a', cls, label);
    el.href = href;
    if (href.startsWith('https:')) { el.target = '_blank'; el.rel = 'noopener'; }
    return el;
  };
  const pic = (src, alt, cls) => {
    const img = make('img', cls);
    img.src = src; img.alt = alt;
    return img;
  };
  const label = {community:'Community Partner',county:'County Partner',presenting:'Presenting Partner'};
  const sections = {events:'Events',roads:'Roads & Weather',news:'News'};
  const prefixes = ['events','roads','outdoors'];
  const tiers = ['county','county','community','community','community','community'];
  const key = (prefix,i) => prefix+'-'+tiers[i]+'-0'+(i<2 ? i+1 : i-1);
  const schema = new Map();
  for (const p of prefixes) tiers.forEach((tier,i) => schema.set(key(p,i),tier));
  for (const p of Object.keys(sections)) schema.set('presenting-'+p,'presenting');
  const sponsors = Object.entries(data.seats);
  const used = new Set(), exclusive = new Set();
  for (const [id,b] of sponsors) {
    if (!schema.has(id) || !b.id || !b.name || used.has(b.id)) throw Error('Invalid or repeated partner: '+id);
    used.add(b.id);
    if (schema.get(id)==='presenting') {
      const category = (b.category||'').trim().toLowerCase();
      if (!category || exclusive.has(category)) throw Error('Presenting category missing or repeated');
      exclusive.add(category);
    }
  }
  const app = !!$('view-more');
  const preview = !!data.preview;
  const contact = data.contact;
  const compact = matchMedia('(max-width:760px)');
  const dialog = make('dialog','pp-sheet');
  dialog.id = 'partner-details';
  dialog.setAttribute('aria-labelledby','pp-title');
  document.body.append(dialog);
  let opener;
  dialog.addEventListener('click', e => { if(e.target===dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    document.body.classList.remove('pp-modal');
    if(opener) { opener.setAttribute('aria-expanded','false'); opener.focus({preventScroll:true}); }
  });
  function details(b, trigger) {
    opener = trigger;
    const body = make('div','pp-detail');
    const close = make('button','pp-close','×');
    close.type = 'button'; close.setAttribute('aria-label','Close business details');
    close.onclick = () => dialog.close();
    const title = make('h2','',b.name); title.id = 'pp-title';
    body.append(close,make('p','pp-label',preview?'Proposed placement':'Local partner'),title);
    if (b.photo) body.append(pic(b.photo,b.alt||b.name,'pp-detail-photo'));
    if (b.credit) body.append(make('small','',b.credit));
    body.append(make('p','',b.description));
    if (b.hours) body.append(make('h3','','Regular hours'),make('p','',b.hours));
    if (b.address) body.append(make('h3','','Visit'),make('p','',b.address));
    const actions=make('div','pp-actions');
    for(const n of b.phones||[]) actions.append(link(n.label,n.uri,'pp-action'));
    if (b.address) actions.append(link('Directions ↗','https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(b.address),'pp-action'));
    if (b.website) actions.append(link('Visit website ↗',b.website,'pp-action'));
    body.append(actions);
    dialog.replaceChildren(body);
    trigger.setAttribute('aria-expanded','true');
    document.body.classList.add('pp-modal');
    dialog.showModal(); dialog.scrollTop=0; close.focus({preventScroll:true});
  }
  function button(b,cls,text) {
    const btn=make('button',cls,text); btn.type='button';
    btn.setAttribute('aria-haspopup','dialog'); btn.setAttribute('aria-controls',dialog.id);
    btn.setAttribute('aria-expanded','false'); btn.onclick=()=>details(b,btn);
    return btn;
  }
  function mark(b, cls) {
    const btn=button(b,'pp-mark '+cls);
    btn.setAttribute('aria-label','View '+b.name);
    if (b.logo) btn.append(pic(b.logo,b.name)); else btn.textContent=b.name;
    return btn;
  }
  function directory(title, entries, cls) {
    const group=make('section','pp-directory '+cls);
    group.setAttribute('aria-label',title);
    group.append(make('h3','',title));
    const list=make('div','pp-marks');
    entries.forEach(([,b])=>list.append(mark(b,'')));
    group.append(list); return group;
  }
  const premium=sponsors.filter(([id])=>schema.get(id)!=='community');
  if(premium.length) {
    const pages=app?[...document.querySelectorAll('section.view')]:[document.body];
    pages.forEach(page=>page.append(directory(preview?'Proposed partner logos':'County Live partners',premium,'pp-foot')));
  }
  if(!app) return;
  const more=$('view-more'), travel=$('view-travel'), outside=$('view-outdoors');
  const coast=!!$('bay-card');
  const siteFooter=more.querySelector('.site-footer');
  if(sponsors.length) {
    siteFooter.prepend(directory(preview?'Partner previews':'Local partners',sponsors,'pp-wall'));
    const listing=directory(preview?'Proposed directory listings':'Partner directory',sponsors,'pp-listings');
    ($('services-card')||$('directory-card')).append(listing);
  }
  // Leave the original HTML invitations available without JS. No existing sale is replaceable.
  const original=[...document.querySelectorAll('article.section-sponsor,#featured-local .community-spot')];
  if (original.some(el=>!el.classList.contains('invite'))) throw Error('Migrate occupied legacy seats before replacing them');
  original.forEach(el=>el.remove());
  $('featured-local')?.remove();
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles'}).format(new Date());
  function listing(item,kind) {
    const el=make('article','card pp-listing');
    el.append(make('p','pp-label',kind),make('h3','',item.title),make('p','',item.meta));
    if(item.image) el.prepend(pic(item.image,item.alt||''));
    if(item.url) el.append(link(kind.includes('event')?'Event details ↗':'View opening ↗',item.url,'pp-action'));
    return el;
  }
  // Keep the original free calendar pick and its live loading logic, outside the calendar card.
  const events=$('events-card'), pick=$('featured-event-slot');
  const features=make('section','pp-features');
  features.id='partner-events'; features.setAttribute('aria-label','Featured events');
  events.after(features);
  if(pick) { pick.classList.add('card'); features.append(pick); }
  for (const item of data.events) if(item.until>=today || (preview&&item.example)) {
    features.append(listing(item,item.example?'Featured event · Layout example':'Featured event · Sponsored'));
  }
  const jobs=make('section','card pp-jobs'); jobs.id='partner-jobs';
  jobs.append(make('h2','','Local jobs'));
  const openings=data.jobs.filter(job=>job.until>=today || (preview&&job.example));
  if(openings.length) {
    const grid=make('div','pp-openings');
    openings.forEach(item=>grid.append(listing(item,item.example?'Job listing · Layout example':'Job opening')));
    jobs.append(grid);
  } else {
    jobs.append(make('p','','No partner openings are posted right now.'),link('Search Oregon jobs ↗','https://www.worksourceoregon.org/','pp-text'));
  }
  const weekend=$('weekend-local');
  features.after(weekend);
  function resource(after, title, text, href) {
    const el=make('article','card pp-resource');
    el.append(make('h3','',title),link(text+' →',href,'pp-text'));
    if(href.startsWith('#')) el.querySelector('a').onclick=e=>{e.preventDefault();cclRouteAnchor(e.currentTarget);};
    after.after(el);
    return el;
  }
  const local=$('heritage-card') || resource(weekend,'Community help','Find local food and family resources','#help-food-card');
  local.after(jobs);
  $('share-card').after($('merch-card-events'));
  const wall=more.querySelector('.wall-teaser');
  const seatNodes=new Map();
  const price={community:'$59',county:'$119'};
  function seat(id) {
    const tier=schema.get(id), b=data.seats[id];
    const card=make('article','pp-card');
    card.dataset.seat=card.id=id;
    card.dataset.tier=tier;
    seatNodes.set(id,card);
    if (!b) {
      card.classList.add('pp-vacant'); card.hidden=true;
      if(tier==='presenting') return card;
      const desc=make('div','pp-copy');
      desc.append(make('p','pp-label',label[tier]),make('h3','',price[tier]+' per month'),
        make('p','',tier==='county'?'A larger card above Community Partners, with a footer logo and newsletter features.':'A business card with hours, a directory listing and a weekly newsletter logo.'));
      card.append(desc,link('Explore sponsorship →',contact,'pp-text'));
      return card;
    }
    card.dataset.business=b.id;
    card.classList.add('pp-filled');
    const title=make('h3','',b.name);
    const logo=make('div','pp-logo');
    if(b.logo) logo.append(pic(b.logo,b.name+' logo')); else logo.textContent=b.name;
    const photo=b.photo?pic(b.photo,b.alt||b.name,'pp-photo'):make('div','pp-photo','Layout sample');
    if (b.contain) photo.classList.add('pp-contain');
    const info=make('div','pp-copy');
    const eyebrow=make('p','pp-label',label[tier]+(preview?' · Preview':''));
    const actions=make('div','pp-actions');
    const open=button(b,'pp-action',b.hours?'Hours & details →':'Details →'); open.dataset.demoOpen='';
    actions.append(open);
    if(b.phones?.length) actions.append(link(b.phones[0].label,b.phones[0].uri,'pp-text'));
    info.append(eyebrow,title,make('p','pp-desc',b.description));
    if(b.address) info.append(make('p','pp-address',b.address));
    info.append(actions);
    if(tier==='presenting') {
      const band=make('div','pp-band');
      band.append(make('span','',sections[id.slice(11)]+' · Presented by'),make('strong','',b.name));
      info.prepend(logo); card.append(band,photo,info);
    } else if(tier==='county') {
      const band=make('div','pp-band',label[tier]+(preview?' · Preview':''));
      eyebrow.remove(); card.append(band,photo,logo,info);
    } else card.append(logo,photo,info);
    card.addEventListener('click',e=>{if(!e.target.closest('a,button')) open.click();});
    return card;
  }
  // A banner replaces no County card. Its section name and premium card share one exclusive surface.
  // Presenting banners sit at the TOP of their section (Travis, Dec 29):
  // Events first on Events & News, News at the top of the Local News
  // section on that page, Roads & Weather first on Travel & Directory.
  // Never buried mid-page above a subsection card.
  const news=seat('presenting-news');
  const tabNews=$('tab-news-card');
  if (tabNews) tabNews.before(news);
  else $('news-card').before(news);
  const roads=seat('presenting-roads'), eventBanner=seat('presenting-events');
  const moreFirst=more.querySelector(':scope > :not(.rail-zone)');
  if (moreFirst) moreFirst.before(eventBanner); else more.prepend(eventBanner);
  travel.prepend(roads);
  // Only the two final expansion positions need additional service links on short pages.
  const extend=(after,first,second)=>resource(resource(after,...first),...second);
  const onRoad=['Road conditions','See Oregon TripCheck','https://www.tripcheck.com/'];
  const forecast=['Plan for the weather','Check the local forecast','#forecast-week-card'];
  const tide=['Coastal tides','Check local tide times','#tidechart-card'];
  const alerts=['Before leaving home','Check weather alerts','#alerts-card'];
  const destinations=['Coastal destinations','Explore parks and beaches','#parks-card'];
  const community=['Community services','Find food and meal programs','#help-food-card'];
  const council=['Veterans and legal services','Browse local resources','#help-vets-card'];
  if(coast && !roads.hidden) resource($('bay-card'),...onRoad);
  const tailTravel=coast?$('directory-card'):$('sister-card');
  const needs=(section,n)=>Object.hasOwn(data.seats,key(section,n));
  const travel3=coast && (needs('roads',4)||needs('roads',5))?extend(tailTravel,tide,destinations):$('services-card');
  const travel4=needs('roads',5)?(coast?extend(travel3,alerts,community):resource(tailTravel,...forecast)):null;
  const event4=needs('events',5)?extend(wall,community,council):null;
  const layout=[];
  const wide=matchMedia('(min-width:1100px)');
  function plan(view,prefix,anchors) {
    const grid=make('div','pp-area');
    grid.id='tier-area-'+view.dataset.view;
    const cards=tiers.map((_,i)=>seat(key(prefix,i)));
    // An existing anchor is never recalculated from occupied seat count.
    // Show one invitation per empty tier and bridge sparse sales using the intervening open slot.
    const visible=cards.map(c=>!c.hidden);
    if(!visible[0]) visible[0]=true;
    if(!visible[2]) visible[2]=true;
    for(let i=0;i<cards.length;i++) {
      if(!visible[i]) continue;
      const prev=visible.lastIndexOf(true,i-1);
      if(i>0 && prev>=0 && (i-prev>2 || (i-prev===2 && prefix==='events' && i===4))) visible[i-1]=true;
    }
    if(prefix==='roads' && roads.hidden) visible[1]=true;
    if(prefix==='outdoors' && coast) {
      if(visible[5]) visible[4]=true;
      if(visible[4]) visible[3]=true;
    }
    const marks=anchors.map((anchor,i)=>{
      const marker=document.createComment(cards[i].id);
      if(anchor) anchor.after(marker); else view.append(marker);
      cards[i].hidden=!visible[i];
      return marker;
    });
    // Desktop sponsor area goes below a Presenting banner, never above it.
    const first=view.querySelector(':scope > :not(.rail-zone):not([data-tier="presenting"])');
    layout.push(()=>{
      if(compact.matches) {
        grid.remove();
        cards.forEach((card,i)=>{
          card.hidden=!visible[i];
          card.style.removeProperty('grid-area');
          marks[i].after(card);
        });
      } else {
        first.before(grid);
        const cols=wide.matches?4:6;
        const sold=cards.map(c=>c.classList.contains('pp-filled'));
        cards.forEach((card,i)=>{
          grid.append(card);
          const county=i<2, width=county?cols/2:cols===4?1:2;
          const index=county?i:i-2, perRow=cols/width;
          const row=(county?1:2)+Math.floor(index/perRow);
          const start=index%perRow*width+1;
          card.hidden=!sold[i];
          if(sold[i]) card.style.gridArea=row+' / '+start+' / auto / span '+width;
        });
        // Only one invitation per unfilled tier. Do not stretch a sold slot to fill a vacancy.
        if(!sold.some(Boolean)){
          cards[0].hidden=cards[2].hidden=false;
          cards[0].style.gridArea='1 / 1 / auto / '+(cols/2+1);
          cards[2].style.gridArea='1 / '+(cols/2+1)+' / auto / -1';
        } else {
          for(const [first,end,perRow] of [[0,2,2],[2,6,cols===4?4:3]]){
            const n=sold.findIndex((x,i)=>i>=first && i<end && !x);
            if(n<0) continue;
            const start=(n-first)%perRow, row=(first?2:1)+Math.floor((n-first)/perRow);
            let span=1;
            while(n+span<end && start+span<perRow && !sold[n+span]) span++;
            cards[n].hidden=false;
            cards[n].style.gridArea=row+' / '+(1+start*cols/perRow)+' / auto / span '+(span*cols/perRow);
          }
        }
      }
    });
  }
  plan(more,'events',[weekend,jobs,$('watch-card'),$('saver-card'),wall,event4]);
  plan(travel,'roads',[$('drive-card'),$('cameras-card'),$('routeahead-card'),coast?$('directory-card'):$('aircraft-card'),travel3,travel4]);
  plan(outside,'outdoors', (coast?
    ['forecast-card','rivers-card','fishwx-card','ohv-card','fair-card','air-card']:
    ['forecast-card','rivers-card','fishwx-card','tracker-card','quakes-card','air-card']).map($));
  // Keep the legacy featured-local fragment pointing at the same tier.
  const alias=make('span','pp-anchor'); alias.id='featured-local';
  seatNodes.get(coast?'events-county-01':'events-community-01').prepend(alias);
  function position() { layout.forEach(place=>place()); }
  position(); compact.addEventListener('change',position); wide.addEventListener('change',position);
  if (preview && data.focus) {
    const target=seatNodes.get(data.focus);
    const fragment=make('span','pp-anchor'); fragment.id='section-sponsor-preview';
    target.prepend(fragment);
    function land() {
      if(location.hash!=='#section-sponsor-preview' && location.hash!=='#'+target.id) return;
      const view=target.closest('.view');
      if(view.hidden) cclShowView(view.dataset.view);
      const stop=new AbortController();
      const center=()=>{
        if(stop.signal.aborted || view.hidden) return;
        const box=target.getBoundingClientRect();
        const inset=innerWidth<900?76:0;
        window.scrollTo({top:scrollY+box.top-Math.max(10,(innerHeight-inset-box.height)/2),behavior:'instant'});
      };
      const watch=new ResizeObserver(center);
      const cancel=()=>{stop.abort();watch.disconnect();};
      for(const ev of ['wheel','touchstart','pointerdown','keydown']) window.addEventListener(ev,cancel,{once:true,passive:true,signal:stop.signal});
      watch.observe(document.body); watch.observe(view); watch.observe(target);
      for(const el of view.children) if(el.offsetHeight) watch.observe(el);
      window.addEventListener('load',center,{signal:stop.signal,once:true});
      document.fonts.ready.then(center);
      requestAnimationFrame(center); setTimeout(cancel,30000);
    }
    land();window.addEventListener('hashchange',land);
  }
})();
