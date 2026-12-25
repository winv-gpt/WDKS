// Checks the app build (www/) in a browser, with Playwright. Run: npm run build && node test/app-check.cjs
//  A. Nothing configured (a plain browser): app mode, no prototype parts, fonts from inside the app (no Google),
//     and the shop and ads fail safely instead of giving anything away.
//  B. A pretend iPhone, with stand-ins for the native plugins: the save comes back from app storage, the store's
//     prices show, purchases grant only on success, Ken's Club follows the subscription (and restores), rewarded
//     ads pay only when watched to the end, the consent and tracking prompts are asked, Android's back button
//     closes sheets, the share picture goes to the share sheet, the rating prompt reaches Apple's, and the shop and ads check reports what the store
//     and the ad network answered.
//  D. An iPhone 15 Pro Max's Dynamic Island and home bar (59 px and 34 px): the top bar, the Shop button, the sheets
//     and the board all stay clear of them.
//  E. A first launch where those insets arrive after the board was first fitted: the board re-fits, so the bottom
//     tools stay on screen.
//  F. iPad: portrait, landscape, Split View and Slide Over widths, and turning the iPad mid-service: the board and the
//     bottom tools fit every size, and the board re-fits when the window changes.
//  G. The Language row on an English and a Japanese phone: every tap switches, back and forth, even when the app's
//     own storage is slow to save.
const fs = require('fs'), path = require('path'), http = require('http'), { chromium } = require('playwright');
const WWW = path.join(__dirname, '..', 'www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.txt': 'text/plain' };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(WWW, u === '/' ? 'index.html' : u);
  if (!f.startsWith(WWW)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
}).listen(0);
const fails = [], ok = (cond, what, got) => { console.log((cond ? '  ok   ' : '  FAIL ') + what + (got !== undefined ? ': ' + JSON.stringify(got) : '')); if (!cond) fails.push(what); };
const day = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

(async () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/', b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const toast = p => p.evaluate(() => document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent);
  const shopSub = p => p.evaluate(() => document.getElementById('shopSub').textContent);
  // a fresh install greets you with today's catch; close whatever sheet is open first, as a player would
  const clearSheets = async p => { for (let i = 0; i < 4 && await p.evaluate(() => !document.getElementById('scrim').hidden); i++){ await p.keyboard.press('Escape'); await p.waitForTimeout(350); } };
  const openShop = async p => { await clearSheets(p); await p.click('#shopBtn'); await p.waitForTimeout(400); };
  const closeShop = async p => { await p.click('#shopClose'); await p.waitForTimeout(400); };

  // ---------- A. plain browser, nothing configured ----------
  console.log('A. nothing configured');
  {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), errs = [], external = [];
    p.on('pageerror', e => errs.push(e.message));
    p.on('request', q => { if (!q.url().startsWith(base)) external.push(q.url()); });
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = {links: {}, revenuecat: {}, admob: {test: true}, firebase: null};' }));   // nothing configured
    await p.goto(base); await p.waitForTimeout(2500);
    const ui = await p.evaluate(() => ({
      app: document.documentElement.classList.contains('in-app'),
      protoShown: [...document.querySelectorAll('[data-proto]')].filter(e => getComputedStyle(e).display !== 'none').map(e => e.textContent.trim().slice(0, 40)),
      text: document.body.innerText,
      fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/"/g, '') + ' ' + f.weight)
    }));
    ok(ui.app, 'app mode is on');
    ok(ui.protoShown.length === 0, 'no prototype-only parts showing', ui.protoShown);
    ok(!/Business view|Prototype|simulated|placeholder/i.test(ui.text), 'no prototype wording on the page');
    ok(/The other four games are on their way/.test(ui.text), 'Grandma’s note says the other games are coming');
    ok(external.length === 0, 'nothing loaded from outside the app (fonts are bundled)', external.slice(0, 3));
    ok(ui.fonts.some(f => /Shippori/.test(f)) && ui.fonts.some(f => /Zen Kaku/.test(f)), 'bundled fonts loaded', ui.fonts);
    await openShop(p);
    const shown = await p.evaluate(() => ({ restore: getComputedStyle(document.getElementById('restoreBtn')).display !== 'none', invite: !!document.getElementById('shopInvite').offsetParent }));
    ok(shown.restore && !shown.invite, 'shop shows Restore purchases, hides the invite offer', shown);
    ok(await p.evaluate(() => window.KEN_APP.review === null), 'no rating prompt outside the app (it needs the store)');
    ok(await p.evaluate(() => document.getElementById('adPrivacyWrap').hidden), 'no Ad privacy choices link where it isn’t required');
    const before = await shopSub(p);
    await p.click('[data-sku="wasabi5"]'); await p.waitForTimeout(500);
    ok(/didn’t go through/.test(await toast(p)) && (await shopSub(p)) === before, 'a purchase fails safely (nothing granted)', await toast(p));
    await p.click('#watchAd'); await p.waitForTimeout(800);
    ok(/No ad is ready/.test(await toast(p)), 'an ad fails safely', await toast(p));
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  // ---------- B. pretend iPhone ----------
  console.log('B. pretend iPhone with stand-in plugins');
  {
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = ' + JSON.stringify({
      links: { appStore: 'https://apps.apple.com/app/id123', playStore: 'https://play.google.com/store/apps/details?id=x', terms: 'https://example.com/terms', privacy: 'https://example.com/privacy' },
      revenuecat: { iosKey: 'appl_test', androidKey: 'goog_test', entitlement: 'club' }, admob: { test: true }, firebase: null }) }));
    // The iPhone app's file server: an mp3 asked for as a range comes back properly (206); asked for plainly, it comes
    // back with no HTTP status, which fetch reads as "not ok". A browser can't send status 0, so a 500 stands in for it.
    const musicAsks = [];
    await p.route('**/music/*.mp3', r => {
      const range = r.request().headers()['range'];
      musicAsks.push(range || 'plain');
      if (!range) return r.fulfill({ status: 500, body: '' });
      const body = fs.readFileSync(path.join(WWW, 'music', path.basename(r.request().url())));
      r.fulfill({ status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-' + (body.length - 1) + '/' + body.length, 'accept-ranges': 'bytes' }, body });
    });
    await c.addInitScript(([today]) => {
      const log = window.__kenLog = [], L = (...a) => log.push(a);
      // notes when a long sound (the music: each part is about half a minute) starts playing
      const st = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...a){ if (this.buffer && this.buffer.duration > 20) window.__musicPlays = (window.__musicPlays || 0) + 1; return st.apply(this, a); };
      // keeps hold of the game's audio, so a test can interrupt it the way the ad network or a call can on an iPhone
      const AC0 = window.AudioContext; window.__acs = [];
      window.AudioContext = class extends AC0 { constructor(...a){ super(...a); window.__acs.push(this); } };
      // iOS 17's audio session (Chromium has none): the game sets it from the speaker button
      Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
      // app storage that survives a reload, seeded with a level 9 save the web view has "lost"
      const prefs = JSON.parse(sessionStorage.getItem('prefs') || 'null') || { 'ken.localStorage': JSON.stringify({ 'kenskaiten.v1': JSON.stringify({ v: 1, level: 9, best: 8, wasabi: 3, hints: 3, sound: false, catchSeen: today, lastDay: today, stats: { finished: 8 }, restoOpen: true }) }) };
      const PRICES = { kens_club_monthly: '¥480', starter_pack: '¥300', wasabi_5: '¥160', hints_10: '¥300', yen_40k: '¥160', yen_250k: '¥800', yen_600k: '¥1,500', yen_1500k: '¥3,000' };
      const info = () => ({ entitlements: { active: window.__club ? { club: { isActive: true } } : {} } });
      const handlers = {};
      const emit = ev => (handlers[ev] || []).slice().forEach(f => f({}));
      window.__kenTestPlugins = {
        platform: 'ios',
        Preferences: { get: async ({ key }) => ({ value: prefs[key] == null ? null : prefs[key] }), set: async ({ key, value }) => { prefs[key] = value; sessionStorage.setItem('prefs', JSON.stringify(prefs)); L('prefs.set', key); } },
        App: { addListener: (ev, fn) => { window.__kenBack = fn; return Promise.resolve({ remove() {} }); }, minimizeApp: async () => L('minimize') },
        Share: { share: async o => L('share', o.files) },
        InAppReview: { requestReview: async () => L('review') },
        Filesystem: { writeFile: async o => { L('write', o.path); return { uri: 'file:///cache/' + o.path }; } },
        Purchases: {
          configure: async o => L('rc.configure', o.apiKey),
          getProducts: async ({ productIdentifiers }) => ({ products: productIdentifiers.filter(id => !(window.__missing || []).includes(id)).map(id => ({ identifier: id, priceString: PRICES[id] })) }),
          getCustomerInfo: async () => ({ customerInfo: info() }),
          addCustomerInfoUpdateListener: async fn => { window.__rcListener = fn; return 'cb'; },
          purchaseStoreProduct: async ({ product }) => {
            L('rc.buy', product.identifier); const m = window.__buyMode || 'ok';
            if (m === 'cancel') throw { userCancelled: true, code: '1' };
            if (m === 'error') throw { code: '2', message: 'store problem' };
            if (product.identifier === 'kens_club_monthly') window.__club = true;
            return { customerInfo: info() };
          },
          restorePurchases: async () => { L('rc.restore'); window.__club = !!window.__restoreClub; return { customerInfo: info() }; }
        },
        AdMob: {
          initialize: async () => L('ads.init'),
          requestConsentInfo: async () => ({ status: 'REQUIRED', isConsentFormAvailable: true, privacyOptionsRequirementStatus: 'REQUIRED' }),
          showPrivacyOptionsForm: async () => L('privacy-options'),
          showConsentForm: async () => { L('consent'); return { status: 'OBTAINED' }; },
          trackingAuthorizationStatus: async () => ({ status: 'notDetermined' }),
          requestTrackingAuthorization: async () => L('tracking'),
          addListener: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); return Promise.resolve({ remove: () => { handlers[ev] = handlers[ev].filter(x => x !== fn); } }); },
          prepareRewardVideoAd: async () => { L('ads.prepare.rewarded'); if (window.__loadFail) throw { code: '1', message: 'Request Error: No ad to show.' }; },
          showRewardVideoAd: async () => {
            const m = window.__adMode || 'watch';
            if (m === 'fail') throw new Error('no fill');
            setTimeout(() => { if (m === 'watch') emit('onRewardedVideoAdReward'); emit('onRewardedVideoAdDismissed'); }, 300);
            return {};
          },
          prepareInterstitial: async () => L('ads.prepare.interstitial'),
          showInterstitial: async () => { setTimeout(() => emit('interstitialAdDismissed'), 200); }
        }
      };
    }, [day()]);
    await p.goto(base); await p.waitForTimeout(3000);
    const boot = await p.evaluate(() => ({ text: document.body.innerText, restored: localStorage.getItem('kenskaiten.v1'), link: window.KEN_APP && window.KEN_APP.link, log: window.__kenLog.map(x => x[0]) }));
    ok(/Level 9/.test(boot.text) && !!boot.restored, 'the save came back from app storage (opens on level 9)');
    ok(boot.log.includes('prefs.set'), 'changes are copied back into app storage');
    ok(boot.log.includes('consent') && boot.log.includes('tracking'), 'consent form and Apple’s tracking prompt are asked', boot.log.filter(x => /consent|tracking|ads/.test(x)));
    ok(boot.link === 'https://apps.apple.com/app/id123', 'share text uses the App Store link', boot.link);

    await openShop(p);
    const shop = await p.evaluate(() => ({ w: document.querySelector('.products [data-sku="wasabi5"]').textContent, club: document.getElementById('clubPrice').textContent, terms: document.getElementById('clubTerms').innerText, termsHref: document.getElementById('termsLink').href }));
    ok(shop.w === '¥160' && shop.club === '¥480', 'the store’s own prices show', shop);
    ok(/Renews automatically at ¥480 a month/.test(shop.terms) && /Terms of Use/.test(shop.terms) && /Privacy Policy/.test(shop.terms), 'subscription terms with links are on the Club card', shop.terms);
    ok(shop.termsHref === 'https://example.com/terms', 'Terms of Use link set');
    ok(!(await p.evaluate(() => document.getElementById('adPrivacyWrap').hidden)), 'Ad privacy choices link shows where consent is required');
    await p.click('#adPrivacyBtn'); await p.waitForTimeout(400);
    ok(await p.evaluate(() => window.__kenLog.some(x => x[0] === 'privacy-options')), 'it opens Google’s privacy options form');
    const w0 = await shopSub(p);
    await p.click('.products [data-sku="wasabi5"]'); await p.waitForTimeout(600);
    const w1 = await shopSub(p);
    ok(/You have 8 wasabi/.test(w1) && /thank you/.test(await toast(p)), 'a successful purchase grants 5 wasabi', [w0, w1]);
    await p.evaluate(() => { window.__buyMode = 'cancel'; }); await p.click('.products [data-sku="hints10"]'); await p.waitForTimeout(600);
    ok((await shopSub(p)) === w1, 'a cancelled purchase grants nothing');
    await p.evaluate(() => { window.__buyMode = 'error'; }); await p.click('.products [data-sku="hints10"]'); await p.waitForTimeout(600);
    ok((await shopSub(p)) === w1 && /didn’t go through/.test(await toast(p)), 'a failed purchase grants nothing and says so', await toast(p));
    await p.evaluate(() => { window.__buyMode = 'ok'; }); await p.click('.cl-join'); await p.waitForTimeout(700);
    ok(await p.evaluate(() => document.getElementById('clubCard').classList.contains('member')), 'joining Ken’s Club makes you a member');
    await p.evaluate(() => window.__rcListener({ entitlements: { active: {} } })); await p.waitForTimeout(300);
    ok(!(await p.evaluate(() => document.getElementById('clubCard').classList.contains('member'))), 'when the subscription lapses, the Club ends');
    await p.evaluate(() => { window.__restoreClub = true; }); await p.click('#restoreBtn'); await p.waitForTimeout(700);
    ok(/restored/.test(await toast(p)) && await p.evaluate(() => document.getElementById('clubCard').classList.contains('member')), 'Restore purchases brings the Club back', await toast(p));
    await p.evaluate(() => window.__rcListener({ entitlements: { active: {} } })); await p.waitForTimeout(300);   // back to a non-member for the ad tests

    // Android's back button: closes the open sheet first, then sends the app to the background
    await p.evaluate(() => window.__kenBack()); await p.waitForTimeout(400);
    const afterBack = await p.evaluate(() => ({ shop: !document.getElementById('scrim').hidden, min: window.__kenLog.filter(x => x[0] === 'minimize').length }));
    ok(!afterBack.shop && afterBack.min === 0, 'back button closes the shop', afterBack);
    await p.evaluate(() => window.__kenBack()); await p.waitForTimeout(200);
    ok(await p.evaluate(() => window.__kenLog.some(x => x[0] === 'minimize')), 'back button with nothing open sends the app to the background');

    // rewarded ads: +1 wasabi only when watched to the end
    const wasabi = async () => { await openShop(p); const n = +((await shopSub(p)).match(/You have (\d+) wasabi/) || [, -1])[1]; await closeShop(p); return n; };
    for (const [mode, want, gain] of [['watch', /\+1 wasabi/, 1], ['close', /closed early/, 0], ['fail', /No ad is ready/, 0]]){
      const before = await wasabi();
      await p.evaluate(m => { window.__adMode = m; }, mode);
      await openShop(p); await p.click('#watchAd'); await p.waitForTimeout(1200);
      const t = await toast(p), after = await wasabi();
      ok(want.test(t) && after - before === gain, 'rewarded ad, ' + mode + ': ' + (gain ? '+1 wasabi' : 'no reward'), [t, before, after]);
    }
    const inter = await p.evaluate(() => window.KEN_APP.ads.show('interstitial'));
    ok(inter === 'closed', 'an ad between levels plays and returns', inter);
    ok(await p.evaluate(() => document.getElementById('sheetAd').classList.contains('native') && getComputedStyle(document.querySelector('#sheetAd .ring')).display === 'none' && getComputedStyle(document.querySelector('#sheetAd .ad-screen')).backgroundImage === 'none'),
      'in the app the ad sheet has no placeholder frame (the ad itself is full screen)');

    // the shop and ads check
    const check = async () => {
      for (let i = 0; i < 20; i++){ await p.waitForTimeout(300); const t = await p.evaluate(() => document.getElementById('checkList').innerText); if (!/^Checking/.test(t)) break; }
      return p.evaluate(() => ({ text: document.getElementById('checkList').innerText.replace(/\n+/g, ' | '), bad: [...document.querySelectorAll('#checkList dd.bad')].map(d => d.previousElementSibling.textContent) }));
    };
    await openShop(p); await p.click('#checkBtn');
    let ck = await check();
    ok(/Products \| 8 of 8 found/.test(ck.text) && /Ad test \| a rewarded ad loaded/.test(ck.text) && /Tracking/.test(ck.text) && /Last ad \| interstitial ad: closed/.test(ck.text), 'the check shows the products found and an ad loading', ck.text);
    ok(ck.bad.join() === 'Rankings', 'only the (unconfigured) rankings are flagged', ck.bad);
    await p.evaluate(() => { window.__missing = ['wasabi_5', 'kens_club_monthly']; window.__loadFail = true; });
    await p.click('#checkAgain'); ck = await check();
    ok(/Products \| 8 of 8 found/.test(ck.text), 'products already found stay found', ck.text);
    ok(/Ad test \| no ad loaded \(code 1 · Request Error: No ad to show\.\)/.test(ck.text) && ck.bad.includes('Ad test'), 'an ad that won’t load is reported with Google’s reason', ck.text);
    await p.click('#checkClose'); await p.waitForTimeout(300);
    await p.evaluate(() => { window.__loadFail = false; window.__missing = []; });

    // iPhone sound: music on plays even in Silent Mode ('playback'); effects only mix in and follow Silent Mode ('ambient')
    await clearSheets(p);
    const modes = [];
    for (let i = 0; i < 4; i++){ await p.click('#soundBtn'); await p.waitForTimeout(150); modes.push(await p.evaluate(() => navigator.audioSession.type)); }
    ok(modes.join() === 'playback,ambient,ambient,playback', 'speaker button: music on → heard in Silent Mode, effects only or off → follow Silent Mode', modes);
    // the music loads from the iPhone's file server and plays; the check says so
    await p.waitForTimeout(3000);
    await openShop(p); await p.click('#checkBtn');
    ck = await check();
    ok(/Music \| playing/.test(ck.text) && !ck.bad.includes('Music'), 'the music loads from the app’s file server (as a range) and plays', { music: (ck.text.match(/Music \| [^|]*/) || [''])[0], asks: musicAsks });
    await p.click('#checkClose'); await p.waitForTimeout(300); await clearSheets(p);

    // the share picture goes to the share sheet
    await p.evaluate(async () => { const dl = await window.KEN_HOST.use('downloads'); await dl.save({ filename: 'kens-sushi.png', data: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) }); });
    const sh = await p.evaluate(() => window.__kenLog.filter(x => x[0] === 'write' || x[0] === 'share'));
    ok(sh.length === 2 && sh[1][1][0] === 'file:///cache/kens-sushi.png', 'share picture is saved and handed to the share sheet', sh);

    // the rating prompt goes to Apple's (when to ask is the game's call: see the summary after a three-star service)
    const asked = await p.evaluate(async () => { const r = await window.KEN_APP.review.ask(); return { r, log: window.__kenLog.filter(x => x[0] === 'review').length }; });
    ok(asked.r === true && asked.log === 1, 'the rating prompt reaches Apple’s', asked);

    // Opening the app again (sound and music on): the music starts without a tap, as the iPhone app allows
    // (this browser runs with autoplay allowed, like the app's web view)
    await p.reload(); await p.waitForTimeout(4000);
    ok(await p.evaluate(() => window.__musicPlays > 0), 'the music plays as soon as the app opens, before any tap', await p.evaluate(() => window.__musicPlays || 0));
    // something interrupts the audio soon after launch (on an iPhone: the ad network starting up): it comes back by itself
    await p.evaluate(() => window.__acs[window.__acs.length - 1].suspend());
    const st1 = await p.evaluate(() => window.__acs[window.__acs.length - 1].state);
    await p.waitForTimeout(2500);
    const st2 = await p.evaluate(() => window.__acs[window.__acs.length - 1].state);
    ok(st1 === 'suspended' && st2 === 'running', 'interrupted audio wakes up again without a tap', [st1, st2]);
    // Switching to another app and back can leave the audio dead on an iPhone: waking it does nothing.
    // The game then swaps it for a fresh one, and the music comes back.
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
      const a = window.__acs[window.__acs.length - 1]; a.resume = () => Promise.resolve(); return a.suspend(); });
    await p.waitForTimeout(1500);
    const before = await p.evaluate(() => ({ contexts: window.__acs.length, plays: window.__musicPlays }));
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(5000);
    const after = await p.evaluate(() => ({ contexts: window.__acs.length, state: window.__acs[window.__acs.length - 1].state, plays: window.__musicPlays }));
    ok(after.contexts === before.contexts + 1 && after.state === 'running' && after.plays > before.plays, 'after an app switch leaves the audio dead, a fresh one replaces it and the music comes back', { before, after });

    // The shop pauses a running service, and the service stays paused until Resume
    await clearSheets(p);
    await p.click('#introGo'); await p.waitForTimeout(800);
    await openShop(p);
    await p.click('#checkBtn'); ck = await check();
    ok(/Audio log \| created .*running.*music starts.*app hidden.*app back.*restarted/.test(ck.text), 'the check shows what the audio did since launch', (ck.text.match(/Audio log \| [^|]*/) || [''])[0]);
    await p.click('#checkClose'); await p.waitForTimeout(300); await openShop(p);
    const ps = await p.evaluate(() => ({ paused: document.getElementById('pauseBtn').classList.contains('on'), cover: !document.getElementById('pauseCover').hidden, ken: document.getElementById('kenSay') ? document.getElementById('kenSay').textContent : '' }));
    ok(ps.paused && ps.cover, 'opening the shop during a service pauses it', ps);
    await closeShop(p);
    ok(await p.evaluate(() => document.getElementById('pauseBtn').classList.contains('on')), 'after the shop closes, the service waits for Resume');
    await p.click('#resumeBtn'); await p.waitForTimeout(300);
    ok(await p.evaluate(() => !document.getElementById('pauseBtn').classList.contains('on')), 'Resume starts the service again');
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }
  // ---------- D. iPhone 15 Pro Max safe areas ----------
  console.log('D. iPhone 15 Pro Max: Dynamic Island 59 px, home bar 34 px');
  {
    const c = await b.newContext({ viewport: { width: 430, height: 932 }, hasTouch: true }), p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = {links: {}, revenuecat: {}, admob: {test: true}, firebase: null};' }));
    // the browser has no notch, so stand in for the insets the iPhone reports
    await p.route(base, async r => { const res = await r.fetch(); let body = await res.text();
      body = body.replace('--sat:env(safe-area-inset-top,0px)', '--sat:59px').replace('--sab:env(safe-area-inset-bottom,0px)', '--sab:34px');
      r.fulfill({ response: res, body }); });
    await p.goto(base); await p.waitForTimeout(2500); await clearSheets(p);
    const g = await p.evaluate(() => {
      const r = id => document.querySelector(id).getBoundingClientRect(), shop = r('#shopBtn'), top = r('.top'), hud = r('#hud');
      const hit = document.elementFromPoint(shop.left + shop.width / 2, shop.top + shop.height / 2);
      return { top: Math.round(top.top), shopTop: Math.round(shop.top), shopHit: !!(hit && hit.closest('#shopBtn')), hudBottom: Math.round(hud.bottom), vh: innerHeight };
    });
    ok(g.top >= 59, 'the top bar starts below the Dynamic Island', g);
    ok(g.shopHit && g.shopTop >= 59, 'the Shop button is clear of the status bar and can be tapped', g);
    ok(g.hudBottom <= g.vh - 34, 'the bottom tools stay above the home bar', g);
    await p.tap('#shopBtn'); await p.waitForTimeout(500);
    const sh = await p.evaluate(() => ({ open: !document.getElementById('sheetShop').hidden, top: Math.round(document.getElementById('sheetShop').getBoundingClientRect().top) }));
    ok(sh.open && sh.top >= 59, 'a tap opens the shop, and the sheet stays below the Dynamic Island', sh);
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  // ---------- E. First launch: the insets arrive after the board was first fitted ----------
  // An iPhone's web view can report the Dynamic Island and home bar only after the first layout on the app's first
  // launch. The board must re-fit so the bottom tools (wasabi, hints, tea) stay on screen without scrolling.
  console.log('E. first launch: insets arrive late');
  {
    const c = await b.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true }), p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = {links: {}, revenuecat: {}, admob: {test: true}, firebase: null};' }));
    await p.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.setProperty('--sat', '0px'); document.documentElement.style.setProperty('--sab', '0px'); }); });
    await p.goto(base); await p.waitForTimeout(2500); await clearSheets(p);
    if (await p.evaluate(() => { const c = document.getElementById('introCover'); return c && !c.hidden && getComputedStyle(c).display !== 'none'; })){ await p.tap('#introGo'); await p.waitForTimeout(1200); }
    await p.waitForTimeout(5500);   // past the start-up re-checks, so only the layout observers can fix what follows
    const hud = () => p.evaluate(() => Math.round(document.getElementById('hud').getBoundingClientRect().bottom));
    const before = await hud();
    await p.evaluate(() => { document.documentElement.style.setProperty('--sat', '59px'); document.documentElement.style.setProperty('--sab', '34px'); });
    await p.waitForTimeout(300);
    const after = await hud();
    ok(after <= 852 - 34 && after >= 852 - 34 - 40, 'late insets: the board re-fits and the tools stay on screen', { before, after, limit: 852 - 34 });
    await p.evaluate(() => { const d = document.createElement('div'); d.id = 'lateLine'; d.style.height = '48px'; const t = document.getElementById('tray'); t.parentNode.insertBefore(d, t); });
    await p.waitForTimeout(300);
    ok(await hud() <= 852 - 34, 'something above the board grows: the tools stay on screen', await hud());
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  // ---------- F. iPad: both orientations, Split View and Slide Over widths, turning the iPad mid-service ----------
  // The app runs on iPad in every orientation and in multitasking windows, so the board and the bottom tools must fit
  // whatever size the window is, and re-fit when it changes.
  console.log('F. iPad: orientations, multitasking windows, rotation');
  {
    const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    const c = await b.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, userAgent: IPAD }), p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = {links: {}, revenuecat: {}, admob: {test: true}, firebase: null};' }));
    // an iPad's status bar (24 px) and home bar (20 px)
    await p.route(base, async r => { const res = await r.fetch(); let body = await res.text();
      body = body.replace('--sat:env(safe-area-inset-top,0px)', '--sat:24px').replace('--sab:env(safe-area-inset-bottom,0px)', '--sab:20px');
      r.fulfill({ response: res, body }); });
    await p.goto(base); await p.waitForTimeout(2500); await clearSheets(p);
    if (await p.evaluate(() => { const c = document.getElementById('introCover'); return c && !c.hidden && getComputedStyle(c).display !== 'none'; })){ await p.tap('#introGo'); await p.waitForTimeout(1500); }
    const geo = () => p.evaluate(() => {
      const bd = document.getElementById('board'), b = bd.getBoundingClientRect(), h = document.getElementById('hud').getBoundingClientRect(), belt = document.getElementById('belt').getBoundingClientRect();
      const plates = [...document.querySelectorAll('#belt > *')].map(e => e.getBoundingClientRect()).filter(r => r.width);
      return { boardL: Math.round(b.left), boardR: Math.round(b.right), boardW: Math.round(b.width), tile: Math.round(parseFloat(getComputedStyle(bd).getPropertyValue('--tw'))), hudBottom: Math.round(h.bottom),
        overflowX: document.documentElement.scrollWidth > innerWidth + 1, platesOff: plates.filter(r => r.left < belt.left - r.width || r.right > belt.right + r.width).length };
    });
    const SIZES = [[820, 1180, 'iPad Air, portrait', 100], [1180, 820, 'iPad Air, landscape', 60], [744, 1133, 'iPad mini, portrait', 100], [1133, 744, 'iPad mini, landscape', 50],
      [1032, 1376, 'iPad Pro 13", portrait', 90], [1376, 1032, 'iPad Pro 13", landscape', 90], [507, 1180, 'Split View, half the screen', 60], [375, 1180, 'Slide Over', 50], [320, 820, 'Split View, a third of landscape', 40]];
    for (const [w, h, what, minTile] of SIZES){
      await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(600);
      const g = await geo();
      ok(!g.overflowX && g.boardL >= 0 && g.boardR <= w && g.hudBottom <= h - 20 && g.tile >= minTile && !g.platesOff, `${what} (${w}×${h}): board and tools fit, tiles ${g.tile} px`, g);
    }
    // turning the iPad mid-service: portrait -> landscape -> portrait, with the service running
    await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(4000);
    const p1 = await geo();
    await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(600);
    const l = await geo();
    await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(600);
    const p2 = await geo();
    ok(l.hudBottom <= 800 && !l.platesOff && p2.tile === p1.tile && p2.hudBottom <= 1160 && !p2.platesOff, 'turned mid-service: the board re-fits each way and the plates stay on the belt', { portrait: p1.tile, landscape: l.tile, back: p2.tile });
    ok(p1.boardW >= 700, 'iPad portrait: the board uses the wider play column', p1.boardW);
    // landscape: the side column (today's catch, rankings, station, fish book) scrolls on its own beside the board
    await p.setViewportSize({ width: 1180, height: 820 }); await p.waitForTimeout(600);
    const sd = await p.evaluate(() => { const sd = document.querySelector('.side'), b0 = document.getElementById('board').getBoundingClientRect().top;
      sd.scrollTop = sd.scrollHeight; const r = sd.getBoundingClientRect();
      return { own: sd.scrollHeight > sd.clientHeight + 4 && sd.scrollTop > 0, bottom: Math.round(r.bottom), boardStays: Math.round(document.getElementById('board').getBoundingClientRect().top - b0) === 0 }; });
    ok(sd.own && sd.bottom <= 820 && sd.boardStays, 'iPad landscape: the side column scrolls on its own and the board stays in view', sd);
    await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(400);
    // the silent-mode tip (shown where the web view can't play through Silent Mode) names the iPad
    const tip = await p.evaluate(() => { const t = [...document.querySelectorAll('.toast, #toast')].map(e => e.textContent).join(' '); return t; });
    if (/silent/i.test(tip)) ok(/iPad/.test(tip) && !/iPhone/.test(tip), 'the silent-mode tip says iPad', tip);
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  // ---------- G. the Language row, both ways, when app storage is slow to save ----------
  // A native save takes a moment and is lost if the page reloads first. The game used to delete its language choice
  // when the player picked the device's own language, and the app's restore then brought the old choice back.
  console.log('G. Language row: switch and switch back, on an English and a Japanese phone');
  for (const device of ['en-US', 'ja-JP']){
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: device }), p = await c.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = {links: {}, revenuecat: {}, admob: {test: true}, firebase: null};' }));
    await c.addInitScript(() => {
      // app storage that survives a reload, and only keeps a save that finished before the page went away
      const prefs = JSON.parse(sessionStorage.getItem('prefs') || '{}'), no = async () => ({});
      const set = async ({ key, value }) => new Promise(r => setTimeout(() => { prefs[key] = value; sessionStorage.setItem('prefs', JSON.stringify(prefs)); r(); }, 60));
      window.__kenTestPlugins = { platform: 'ios',
        Preferences: { get: async ({ key }) => ({ value: prefs[key] == null ? null : prefs[key] }), set },
        App: { addListener: () => Promise.resolve({ remove() {} }), minimizeApp: no }, Share: { share: no }, InAppReview: { requestReview: no }, Filesystem: { writeFile: async () => ({ uri: '' }) },
        Purchases: { configure: no, getProducts: async () => ({ products: [] }), getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: {} } } }), addCustomerInfoUpdateListener: no, restorePurchases: no },
        AdMob: { initialize: no, requestConsentInfo: async () => ({ status: 'NOT_REQUIRED' }), trackingAuthorizationStatus: async () => ({ status: 'authorized' }), addListener: () => Promise.resolve({ remove() {} }), prepareRewardVideoAd: no, prepareInterstitial: no } };
    });
    const lang = () => p.evaluate(() => document.documentElement.lang);
    const tap = async l => { await clearSheets(p); await Promise.all([p.waitForEvent('load', { timeout: 8000 }).catch(() => {}), p.click('.langbtn[data-lang="' + l + '"]')]); await p.waitForTimeout(2000); };
    await p.goto(base); await p.waitForTimeout(2000);
    const own = device.slice(0, 2), other = own === 'ja' ? 'en' : 'ja', seen = [await lang()];
    await tap(other); seen.push(await lang());
    await tap(own); seen.push(await lang());
    await tap(other); seen.push(await lang());
    ok(seen.join(' ') === [own, other, own, other].join(' '), (own === 'ja' ? 'Japanese' : 'English') + ' phone: starts in its own language, and every tap switches', seen);
    ok(errs.length === 0, 'no page errors', errs);
    await c.close();
  }

  // ---------- C. (LIVE_FIREBASE=1 only) the real Firebase project from app-config.js ----------
  // Signs in anonymously (one test player, no scores written) and reads the rankings.
  if (process.env.LIVE_FIREBASE){
    console.log('C. live Firebase');
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(), auth = [];
    p.on('response', r => { if (/identitytoolkit|securetoken/.test(r.url())) auth.push(r.url().split('?')[0].split('/').pop() + ' ' + r.status()); });
    await p.goto(base);
    let note = '';
    for (let i = 0; i < 25; i++){ await p.waitForTimeout(1000); note = await p.evaluate(() => (document.getElementById('rankNote') || {}).textContent || ''); if (auth.length && !/Connect to the internet|can't be reached yet/.test(note)) break; }   // wait for the connection to settle
    const signedIn = auth.some(a => /signUp 200/.test(a));
    ok(signedIn, 'anonymous sign-in works (Authentication › Anonymous is on)', auth);
    ok(signedIn && !/unavailable|can't be reached|Sign in|Connect to the internet/.test(note), 'the rankings can be read (Firestore exists and the rules allow it)', note || '(no note: connected, league empty)');
    await c.close();
  }
  await b.close(); srv.close();
  console.log(fails.length ? '\nFAIL: ' + fails.length + ' check(s)' : '\nPASS: all checks');
  process.exit(fails.length ? 1 : 0);
})();
