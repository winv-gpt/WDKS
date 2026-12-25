// Checks what the app does with every answer the App Store can give to a purchase. Run: npm run build && node test/purchase-check.cjs
// App Review (guideline 2.1(b), December 2026) saw items handed over with no payment sheet. Apple can answer a
// purchase with an EARLIER transaction and no sheet, and RevenueCat reports that as a success too. So here a pretend
// App Store counts the payment sheets it shows, and nothing may be granted as a new purchase without one.
// The other half: whatever was paid for must arrive, once, even if the payment finishes after the purchase call has
// ended (a parent approves it later, the connection drops, the app is closed).
const fs = require('fs'), path = require('path'), http = require('http'), { chromium } = require('playwright');
const WWW = path.join(__dirname, '..', 'www');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(WWW, u === '/' ? 'index.html' : u);
  if (!f.startsWith(WWW)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
}).listen(0);
const fails = [], ok = (cond, what, got) => { console.log((cond ? '  ok   ' : '  FAIL ') + what + (got !== undefined ? ': ' + JSON.stringify(got) : '')); if (!cond) fails.push(what); };

(async () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/', b = await chromium.launch();
  // answers: what the store does with each purchase in turn. 'sheet' shows the payment sheet and the player pays (the
  // default), 'slow' does so after 1.5 s, 'cancel' shows it and the player closes it. Without any sheet: 'old' answers
  // with a purchase from days ago, 'same' with the last one again, 'pending' waits for a parent, 'network' is cut off
  // before paying. Paid, but the answer never reaches the game: 'cutoff' (connection lost), 'closed' (app closed).
  // The store's side survives a reload (sessionStorage). history: purchases RevenueCat already knows, [product, age].
  // clock: how far the phone's own clock is off.
  async function phone({ lang = 'en', launchClub = false, save = {}, history = [], clock = 0 } = {}){
    const c = await b.newContext({ viewport: { width: 820, height: 1180 }, locale: lang === 'ja' ? 'ja-JP' : 'en-US' }), p = await c.newPage();
    p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
    await p.route('**/app-config.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.KEN_CONFIG = ' + JSON.stringify({ links: {}, revenuecat: { iosKey: 'appl_test', entitlement: 'club' }, admob: { test: true }, firebase: null }) }));
    await c.addInitScript(([launchClub, save, history, clock]) => {
      const d = new Date(), today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      if (!localStorage.getItem('kenskaiten.v1')) localStorage.setItem('kenskaiten.v1', JSON.stringify(Object.assign({ v: 1, level: 9, wasabi: 3, hints: 3, sound: false, catchSeen: today, lastDay: today, stats: { finished: 8 }, restoOpen: true, notifyAsked: true, starterOffered: true }, save)));
      const real = Date.now.bind(Date); if (clock) Date.now = () => real() + clock;
      const iso = ago => new Date(real() + (window.__apple ? A.ahead || 0 : 0) - ago).toISOString().replace(/\.\d+Z$/, 'Z'), wait = ms => new Promise(r => setTimeout(r, ms)), no = async () => {};
      const A = window.__apple = Object.assign({ sheets: 0, asked: [], answers: [], club: launchClub, onAccount: false, n: 0, last: null, offline: false, unfinished: [], cache: null,
        history: history.map(([id, ago], i) => ({ transactionIdentifier: 'rc-past' + i, productIdentifier: id, purchaseDate: iso(ago) })) }, JSON.parse(sessionStorage.getItem('apple') || '{}'), { cache: null, sheets: 0, asked: [], answers: [] });
      const keep = () => sessionStorage.setItem('apple', JSON.stringify(A));
      const info = () => ({ requestDate: iso(0), nonSubscriptionTransactions: A.history.slice(), entitlements: { active: A.club ? { club: { isActive: true } } : {} } });
      const pay = id => { const n = ++A.n, tx = { transactionIdentifier: 'new-' + n, productIdentifier: id, purchaseDate: iso(0) }; A.unfinished.push(tx); keep(); return tx; };
      // RevenueCat hears of a payment: it goes into the history under RevenueCat's own ID (its date can round differently), and the listener fires
      const post = tx => {
        const i = A.unfinished.findIndex(x => x.transactionIdentifier === tx.transactionIdentifier); if (i < 0) return;
        A.unfinished.splice(i, 1);
        if (tx.productIdentifier === 'kens_club_monthly') A.club = true;
        else A.history.push({ transactionIdentifier: 'rc-' + tx.transactionIdentifier, productIdentifier: tx.productIdentifier, purchaseDate: new Date(Date.parse(tx.purchaseDate) - 1000).toISOString() });
        A.cache = info(); keep(); if (A.listener) A.listener(A.cache);
      };
      A.approve = (id, live) => { const tx = pay(id); if (live) post(tx); };
      A.hear = () => A.listener && A.listener(info());
      window.__kenTestPlugins = {
        platform: 'ios', Preferences: { get: async () => ({ value: null }), set: no }, App: { addListener: no, minimizeApp: no, getInfo: async () => ({ version: '1', build: '1' }) }, Share: {}, Filesystem: {}, InAppReview: { requestReview: no },
        AdMob: { initialize: no, requestConsentInfo: async () => ({ status: 'NOT_REQUIRED' }), trackingAuthorizationStatus: async () => ({ status: 'denied' }), addListener: async () => ({ remove: no }), prepareRewardVideoAd: no, prepareInterstitial: no, showRewardVideoAd: no, showInterstitial: no },
        Purchases: {
          configure: no, addCustomerInfoUpdateListener: async f => { A.listener = f; },
          getProducts: async ({ productIdentifiers }) => ({ products: productIdentifiers.map(id => ({ identifier: id, priceString: '$1.23' })) }),
          // like the real one: answers from its cache, and otherwise first sends any payment that was never closed off
          invalidateCustomerInfoCache: async () => { A.cache = null; },
          getCustomerInfo: async () => { if (!A.cache){ if (A.offline || A.noInfo) throw { code: '10', message: 'Error performing request.' }; A.unfinished.slice().forEach(post); A.cache = info(); } return { customerInfo: A.cache }; },
          syncPurchases: async () => { if (A.onAccount) A.club = true; A.cache = info(); },
          restorePurchases: async () => { if (A.onAccount) A.club = true; if (A.elsewhere) A.history.unshift(...A.elsewhere.map(([id, ago], i) => ({ transactionIdentifier: 'rc-else' + i, productIdentifier: id, purchaseDate: iso(ago) }))); return { customerInfo: info() }; },
          purchaseStoreProduct: async ({ product }) => {
            const how = A.answers.shift() || 'sheet', id = product.identifier; A.asked.push(id);
            if (how === 'pending') throw { code: '20', message: 'The payment is pending.' };
            if (how === 'network') throw { code: '10', message: 'Error performing request.' };
            if (how === 'old') return { productIdentifier: id, customerInfo: info(), transaction: { transactionIdentifier: 'old-' + id, productIdentifier: id, purchaseDate: iso(3 * 864e5) } };
            if (how === 'same') return { productIdentifier: id, customerInfo: info(), transaction: A.last };
            const left = A.unfinished.find(x => x.productIdentifier === id);   // never closed off: comes back with no sheet
            if (!left){ A.sheets++; await wait(how === 'slow' ? 1500 : 60); }
            if (how === 'cancel') throw { code: '1', userCancelled: true };
            A.last = left || pay(id);
            if (how === 'closed') return new Promise(() => {});
            if (how === 'cutoff' || A.offline) throw { code: '10', message: 'Error performing request.' };
            post(A.last);
            return { productIdentifier: id, customerInfo: info(), transaction: A.last };
          }
        }
      };
    }, [launchClub, save, history, clock]);
    await p.goto(base); await p.waitForTimeout(1800);
    return p;
  }
  const S = p => p.evaluate(() => { const s = JSON.parse(localStorage.getItem('kenskaiten.v1')); return { wasabi: s.wasabi, hints: s.hints, till: s.till || 0, plus: !!s.plus, starter: !!s.starterBought }; });
  const look = p => p.evaluate(() => ({ toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent, sheets: window.__apple.sheets, asked: window.__apple.asked.length, member: document.getElementById('clubCard').classList.contains('member'), starter: !document.getElementById('scrim').hidden && !document.getElementById('sheetStarter').hidden, busy: document.querySelectorAll('[data-sku]:disabled').length }));
  const next = (p, ...answers) => p.evaluate(a => { Object.assign(window.__apple, { answers: a, sheets: 0, asked: [] }); }, answers);
  const shop = async p => { for (let i = 0; i < 4 && await p.evaluate(() => !document.getElementById('scrim').hidden); i++){ await p.keyboard.press('Escape'); await p.waitForTimeout(350); } await p.click('#shopBtn'); await p.waitForTimeout(400); };
  const buy = async (p, sku, ...answers) => { await next(p, ...answers); const before = await S(p); await p.click('#sheetShop [data-sku="' + sku + '"]'); await p.waitForTimeout(700); return { before, after: await S(p), ...await look(p) }; };

  console.log('1. packs (wasabi, hints, yen)');
  {
    const p = await phone(); await shop(p);
    let r = await buy(p, 'wasabi5');
    ok(r.sheets === 1 && r.after.wasabi === r.before.wasabi + 5 && /thank you/.test(r.toast), 'a normal purchase: one payment sheet, 5 wasabi', [r.sheets, r.after.wasabi - r.before.wasabi, r.toast]);
    r = await buy(p, 'wasabi5', 'same', 'sheet');
    ok(r.sheets === 1 && r.after.wasabi === r.before.wasabi + 5, 'the store repeats the last purchase: the payment sheet is asked for again, and it counts once', [r.sheets, r.after.wasabi - r.before.wasabi]);
    r = await buy(p, 'hints10', 'old', 'sheet');
    ok(r.sheets === 1 && r.after.hints === r.before.hints + 10, 'the store answers with a purchase from days ago: the payment sheet is asked for again, and it counts once', [r.sheets, r.after.hints - r.before.hints]);
    r = await buy(p, 'yen40k', 'old', 'old');
    ok(r.sheets === 0 && r.after.till === r.before.till && /earlier purchase/.test(r.toast) && !/thank you/.test(r.toast), 'it never shows the sheet: nothing is given, and the player is told why', [r.sheets, r.after.till - r.before.till, r.toast]);
    r = await buy(p, 'wasabi5', 'cancel');
    ok(r.sheets === 1 && r.asked === 1 && r.after.wasabi === r.before.wasabi, 'cancelled: nothing is given, and the sheet doesn’t come back by itself', [r.sheets, r.asked]);
    r = await buy(p, 'wasabi5', 'network');
    ok(r.after.wasabi === r.before.wasabi && /didn’t go through/.test(r.toast), 'cut off before paying: nothing is given', r.toast);
    r = await buy(p, 'wasabi5');
    ok(r.sheets === 1 && r.after.wasabi === r.before.wasabi + 5 && /thank you/.test(r.toast), 'then a second try is an ordinary purchase', [r.sheets, r.after.wasabi - r.before.wasabi, r.toast]);
    await next(p, 'slow'); const before = await S(p);
    await p.evaluate(() => { const x = document.querySelector('#sheetShop [data-sku="wasabi5"]'); x.click(); x.click(); document.querySelector('#sheetShop [data-sku="hints10"]').click(); });
    await p.waitForTimeout(400); const mid = await look(p), midS = await S(p); await p.waitForTimeout(1700); const after = await S(p), end = await look(p);
    ok(mid.asked === 1 && /Opening the App Store/.test(mid.toast) && midS.wasabi === before.wasabi && after.wasabi === before.wasabi + 5 && after.hints === before.hints && end.asked === 1 && end.busy === 0, 'tapped several times: one purchase, nothing given until it’s paid, then the buttons come back', [mid.asked, mid.toast, midS.wasabi - before.wasabi, after.wasabi - before.wasabi, end.busy]);
    ok(p.errs.length === 0, 'no page errors', p.errs); await p.context().close();
  }

  console.log('2. Ken’s Club');
  {
    let p = await phone(); await shop(p);
    let r = await buy(p, 'plus');
    ok(r.sheets === 1 && r.after.plus && r.member && r.after.wasabi === r.before.wasabi + 2, 'joining: one payment sheet, then you’re a member', [r.sheets, r.member, r.toast]);
    await p.evaluate(() => { window.__apple.club = false; window.__apple.listener({ entitlements: { active: {} } }); }); await p.waitForTimeout(200);
    ok(!(await look(p)).member, 'it ends when the subscription ends');
    await p.evaluate(() => { window.__apple.club = true; window.__apple.listener({ entitlements: { active: { club: { isActive: true } } } }); }); await p.waitForTimeout(200);
    ok((await look(p)).member, 'and comes back when a member renews');
    await p.context().close();

    p = await phone(); await shop(p);
    r = await buy(p, 'plus', 'old', 'old');
    ok(!r.after.plus && !r.member && !/thank you/.test(r.toast), 'the store answers with a subscription that has ended: no membership', [r.sheets, r.member, r.toast]);
    await p.context().close();

    p = await phone({ launchClub: true }); await shop(p);   // what App Review can meet: a subscription left on the test account
    let l = await look(p), s = await S(p);
    ok(!l.member && !s.plus, 'fresh install, subscription left on the Apple Account: membership doesn’t switch itself on', [l.member, s.plus]);
    r = await buy(p, 'plus');
    ok(r.after.plus && r.member && r.asked === 0 && /already active/.test(r.toast) && r.after.wasabi === r.before.wasabi, 'tapping Join then says it’s already active, with no second charge', [r.asked, r.member, r.toast]);
    await p.context().close();

    p = await phone(); await shop(p); await p.evaluate(() => { window.__apple.onAccount = true; });
    r = await buy(p, 'plus');
    ok(r.after.plus && r.asked === 0 && /already active/.test(r.toast), 'the same when the store only finds it at that moment', [r.asked, r.toast]);
    await p.context().close();

    p = await phone({ launchClub: true }); await shop(p); await p.click('#restoreBtn'); await p.waitForTimeout(500); l = await look(p);
    ok(l.member && /restored/.test(l.toast), 'Restore purchases brings it back', l.toast);
    await p.context().close();

    p = await phone({ launchClub: true, save: { plus: true } }); await shop(p);
    ok((await look(p)).member, 'someone who is already a member stays one after updating the app');
    ok(p.errs.length === 0, 'no page errors', p.errs); await p.context().close();
  }

  console.log('3. the starter pack offer after level 5');
  {
    const p = await phone({ save: { starterOffered: false } });
    for (let i = 0; i < 4 && await p.evaluate(() => !document.getElementById('scrim').hidden); i++){ await p.keyboard.press('Escape'); await p.waitForTimeout(350); }
    await p.evaluate(() => document.getElementById('winPrimary').click()); await p.waitForTimeout(500);
    ok((await look(p)).starter, 'the offer opens');
    await next(p, 'cancel'); await p.click('#starterBuy'); await p.waitForTimeout(600);
    let l = await look(p), s = await S(p);
    ok(l.starter && l.sheets === 1 && !s.starter, 'cancelled: the offer stays open, nothing is given', [l.starter, l.sheets, s.starter]);
    await next(p, 'slow'); await p.click('#starterBuy'); await p.waitForTimeout(700); l = await look(p); s = await S(p);
    ok(l.starter && !s.starter, 'while the payment sheet is up, the offer waits behind it', [l.starter, s.starter]);
    await p.waitForTimeout(1500); l = await look(p); s = await S(p);
    ok(!l.starter && s.starter && s.wasabi === 13 && s.hints === 13 && l.sheets === 1, 'paid: 10 wasabi and 10 hints, and the game goes on', [l.starter, s, l.sheets]);
    ok(p.errs.length === 0, 'no page errors', p.errs); await p.context().close();
  }

  console.log('4. paid for, but finished later');
  {
    const late = /your earlier purchase has arrived/, reopen = async p => { await p.reload(); await p.waitForTimeout(1800); }, back = p => p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    let p = await phone(); await shop(p);
    let r = await buy(p, 'wasabi5', 'pending');
    ok(r.after.wasabi === r.before.wasabi && /waiting for approval/.test(r.toast) && /arrive/.test(r.toast), 'waiting for a parent: nothing is given yet, and it says so', r.toast);
    await p.evaluate(() => window.__apple.approve('wasabi_5', true)); await p.waitForTimeout(400); let s = await S(p), l = await look(p);
    ok(s.wasabi === r.before.wasabi + 5 && late.test(l.toast), 'approved while the game is open: it arrives', [s.wasabi - r.before.wasabi, l.toast]);
    await p.evaluate(() => { window.__apple.hear(); window.__apple.hear(); }); await back(p); await p.waitForTimeout(400); await reopen(p); s = await S(p);
    ok(s.wasabi === r.before.wasabi + 5, 'and never a second time, also after reopening', s.wasabi - r.before.wasabi);
    await shop(p);
    await buy(p, 'hints10', 'pending'); r = await buy(p, 'yen40k', 'pending'); await p.evaluate(() => { window.__apple.approve('hints_10'); window.__apple.approve('yen_40k'); });
    await reopen(p); s = await S(p); l = await look(p);
    ok(s.hints === r.before.hints + 10 && s.till === r.before.till + 40000 && /10 hints/.test(l.toast) && /¥40,000/.test(l.toast), 'two approved while the game was closed: both arrive when it opens', [s.hints - r.before.hints, s.till - r.before.till, l.toast]);
    ok(p.errs.length === 0, 'no page errors', p.errs); await p.context().close();

    p = await phone(); await shop(p);
    r = await buy(p, 'wasabi5', 'cutoff');
    ok(r.sheets === 1 && r.after.wasabi === r.before.wasabi && /didn’t go through/.test(r.toast), 'paid, but the connection drops: nothing yet', [r.after.wasabi - r.before.wasabi, r.toast]);
    await back(p); await p.waitForTimeout(500); s = await S(p); l = await look(p);
    ok(s.wasabi === r.before.wasabi + 5 && late.test(l.toast), 'back in the game: it arrives', [s.wasabi - r.before.wasabi, l.toast]);
    r = await buy(p, 'wasabi5');
    ok(r.sheets === 1 && r.after.wasabi === r.before.wasabi + 5 && /thank you/.test(r.toast), 'the next one is an ordinary purchase', [r.sheets, r.after.wasabi - r.before.wasabi, r.toast]);
    await buy(p, 'wasabi5', 'cutoff'); r = await buy(p, 'wasabi5');
    ok(r.sheets === 0 && r.after.wasabi === r.before.wasabi + 5 && late.test(r.toast), 'cut off, then tapped again: the paid one arrives instead of a second charge', [r.sheets, r.after.wasabi - r.before.wasabi, r.toast]);
    await buy(p, 'wasabi5', 'cutoff'); await p.evaluate(() => { window.__apple.noInfo = true; window.__apple.ahead = 3e5; }); r = await buy(p, 'wasabi5'); await p.evaluate(() => { window.__apple.noInfo = false; window.__apple.hear(); }); await p.waitForTimeout(300); s = await S(p);
    ok(r.sheets === 0 && r.asked === 1 && s.wasabi === r.before.wasabi + 5 && late.test(r.toast), 'the same five minutes later, when only the App Store itself still knows about it', [r.sheets, r.asked, s.wasabi - r.before.wasabi, r.toast]);
    r = await buy(p, 'hints10', 'closed'); await reopen(p); s = await S(p); l = await look(p);
    ok(s.hints === r.before.hints + 10 && late.test(l.toast), 'the app is closed right after paying: it arrives when it opens again', [s.hints - r.before.hints, l.toast]);
    await reopen(p); ok((await S(p)).hints === r.before.hints + 10, 'once');
    await shop(p); r = await buy(p, 'wasabi5', 'cancel'); await p.evaluate(() => window.__apple.approve('wasabi_5', true)); await p.waitForTimeout(400); s = await S(p);
    ok(r.after.wasabi === r.before.wasabi && s.wasabi === r.before.wasabi + 5, 'reported as cancelled, but it was paid after all: it arrives', s.wasabi - r.before.wasabi);
    await p.context().close();

    p = await phone({ save: { starterOffered: false } }); for (let i = 0; i < 4 && await p.evaluate(() => !document.getElementById('scrim').hidden); i++){ await p.keyboard.press('Escape'); await p.waitForTimeout(350); }
    await p.evaluate(() => document.getElementById('winPrimary').click()); await p.waitForTimeout(500); await next(p, 'pending'); await p.click('#starterBuy'); await p.waitForTimeout(400);
    await p.evaluate(() => window.__apple.approve('starter_pack', true)); await p.waitForTimeout(500); l = await look(p); s = await S(p);
    ok(s.starter && s.wasabi === 13 && !l.starter, 'the starter pack is approved with its offer still open: it arrives, and the offer closes', [s, l.starter]);
    await p.context().close();

    p = await phone(); await shop(p); r = await buy(p, 'plus', 'pending'); ok(!r.after.plus, 'Ken’s Club waiting for a parent: not a member yet');
    await p.evaluate(() => window.__apple.approve('kens_club_monthly', true)); await p.waitForTimeout(400); s = await S(p); l = await look(p);
    ok(s.plus && l.member && s.wasabi === r.before.wasabi + 2 && late.test(l.toast), 'approved: a member, with the welcome wasabi', [s.plus, s.wasabi - r.before.wasabi, l.toast]);
    await p.context().close();

    p = await phone({ history: [['wasabi_5', 3 * 864e5], ['hints_10', 60e3]] }); s = await S(p);
    ok(s.wasabi === 3 && s.hints === 3, 'updating from an earlier version: past purchases aren’t handed out again', s);
    await shop(p); await buy(p, 'hints10', 'pending'); await buy(p, 'yen40k', 'pending');   // (still waiting while older purchases turn up)
    await p.evaluate(() => { window.__apple.elsewhere = [['wasabi_5', 9 * 864e5], ['yen_40k', 5 * 864e5], ['hints_10', 2 * 864e5], ['wasabi_5', 1000]]; }); await p.click('#restoreBtn'); await p.waitForTimeout(500); await p.evaluate(() => window.__apple.hear()); await p.waitForTimeout(300); s = await S(p);
    ok(s.wasabi === 3 && s.hints === 3 && s.till === 0, 'Restore purchases finds packs from an earlier install or another iPad: none are handed out', s);
    await p.context().close();

    for (const [clock, name] of [[2 * 864e5, 'two days fast'], [-2 * 864e5, 'two days slow']]){
      p = await phone({ clock }); await shop(p); const a = await buy(p, 'wasabi5'); r = await buy(p, 'hints10', 'cutoff'); await back(p); await p.waitForTimeout(500); s = await S(p);
      ok(a.sheets === 1 && a.after.wasabi === a.before.wasabi + 5 && /thank you/.test(a.toast) && s.hints === r.before.hints + 10, 'the phone’s clock is ' + name + ': a purchase and a late one both arrive, once', [a.after.wasabi - a.before.wasabi, s.hints - r.before.hints]);
      await p.context().close();
    }
    p = await phone(); await shop(p); await buy(p, 'yen40k', 'closed'); await p.context().setOffline(false); await p.evaluate(() => { window.__apple.offline = true; }); await p.evaluate(() => sessionStorage.setItem('apple', JSON.stringify(window.__apple))); await reopen(p);
    const off = (await S(p)).till; await p.evaluate(() => { window.__apple.offline = false; window.dispatchEvent(new Event('online')); }); await p.waitForTimeout(600); s = await S(p);
    ok(off === 0 && s.till === 40000, 'reopened with no connection: it arrives once the phone is online again', [off, s.till]);
    ok(p.errs.length === 0, 'no page errors', p.errs); await p.context().close();
  }

  console.log('5. in Japanese');
  {
    const p = await phone({ lang: 'ja' }); await shop(p); const said = [];
    for (const [sku, a] of [['wasabi5', ['slow']], ['yen40k', ['old', 'old']], ['wasabi5', ['pending']], ['wasabi5', ['network']], ['wasabi5', ['cutoff']], ['wasabi5', []]]){ said.push((await buy(p, sku, ...a)).toast); await p.waitForTimeout(1400); }
    await p.evaluate(() => { window.__apple.onAccount = true; }); said.push((await buy(p, 'plus')).toast);
    await buy(p, 'hints10', 'pending'); await buy(p, 'yen40k', 'pending'); await p.evaluate(() => { window.__apple.approve('hints_10'); window.__apple.approve('yen_40k'); }); await p.reload(); await p.waitForTimeout(1800); said.push((await look(p)).toast);
    ok(said.every(t => t && !/[A-Za-z]{4,}/.test(t.replace(/App Store|Apple/g, ''))), 'every message is in Japanese', said);
    await p.context().close();
  }
  await b.close(); srv.close();
  console.log(fails.length ? '\nFAIL: ' + fails.length + ' check(s)' : '\nPASS: all checks');
  process.exit(fails.length ? 1 : 0);
})();
