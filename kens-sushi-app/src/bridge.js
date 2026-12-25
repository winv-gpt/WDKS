// Ken's Sushi app bridge.
//
// The game was built as a web page that runs inside Claude, where `window.claude.use(...)` hands it a shared
// database (rankings), the player's identity and a file saver. In the app this file stands in for all of that,
// and adds what a store app needs: saves that the phone won't clear, real purchases (RevenueCat), real ads
// (AdMob, with the consent and tracking prompts), the share sheet, Apple's rating prompt, store links and the Android back button.
//
// Everything is optional. With nothing configured in app-config.js the game still runs: rankings stay on the
// phone, the shop says it can't be reached, and no ads are offered. Once a key is filled in, that part lights up.
import { Capacitor } from '@capacitor/core';
import { App as AppPlugin } from '@capacitor/app';
import { Preferences as PreferencesPlugin } from '@capacitor/preferences';
import { Share as SharePlugin } from '@capacitor/share';
import { Filesystem as FilesystemPlugin, Directory } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Purchases as PurchasesPlugin } from '@revenuecat/purchases-capacitor';
import { AdMob as AdMobPlugin, RewardAdPluginEvents, InterstitialAdPluginEvents } from '@capacitor-community/admob';
import { InAppReview as InAppReviewPlugin } from '@capacitor-community/in-app-review';
import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, doc, onSnapshot, setDoc, Timestamp } from 'firebase/firestore';

const CFG = window.KEN_CONFIG || {};
// Tests only (test/app-check.cjs): stand-ins for the native plugins. Never set in the app.
const T = window.__kenTestPlugins || null;
const App = T ? T.App : AppPlugin, Preferences = T ? T.Preferences : PreferencesPlugin, Share = T ? T.Share : SharePlugin;
const Filesystem = T ? T.Filesystem : FilesystemPlugin, Purchases = T ? T.Purchases : PurchasesPlugin, AdMob = T ? T.AdMob : AdMobPlugin;
const InAppReview = T ? T.InAppReview : InAppReviewPlugin;
const native = T ? true : Capacitor.isNativePlatform();
const platform = T ? T.platform : Capacitor.getPlatform();   // 'ios', 'android' or 'web'
const log = (...a) => { if (CFG.debug) console.log('[ken]', ...a); };
// What went wrong, in one line: Capacitor errors carry a code, RevenueCat adds a readable code and the store's own reason.
const why = e => {
  if (!e) return 'no details';
  const d = e.data || {};
  const parts = [e.code != null && e.code !== '' ? 'code ' + e.code : '', d.readableErrorCode || e.readableErrorCode, e.message || (typeof e === 'string' ? e : ''), d.underlyingErrorMessage || e.underlyingErrorMessage];
  return [...new Set(parts.filter(Boolean).map(String))].join(' · ').slice(0, 300) || 'no details';
};
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('no answer after ' + ms / 1000 + ' s')), ms))]);
// The shop and ads check (Shop › "Shop or ads not working?") reads these.
const diag = { store: { state: 'off' }, ads: { state: 'off' }, cloud: { state: 'off' } };

// ---------- Saves ----------
// The game keeps its save in localStorage. iOS may clear a web view's storage when the phone runs low on space,
// so every change is mirrored into the app's own storage (Preferences), and restored from there on launch.
const MIRROR = 'ken.localStorage';
// Copies the storage now; resolves once the app has saved it. The game waits for this before reloading the page
// (the language switch), because the restore below would otherwise bring back what the copy hadn't caught yet.
let saveNow = async () => {};
async function restoreSaves(){
  try {
    const { value } = await Preferences.get({ key: MIRROR });
    if (value){
      const saved = JSON.parse(value);
      for (const k of Object.keys(saved)) if (localStorage.getItem(k) == null) localStorage.setItem(k, saved[k]);
    }
  } catch (e) { log('restore failed', e); }
  let t = 0;
  const persist = () => {
    clearTimeout(t); t = 0;
    const all = {};
    for (let i = 0; i < localStorage.length; i++){ const k = localStorage.key(i); all[k] = localStorage.getItem(k); }
    return Preferences.set({ key: MIRROR, value: JSON.stringify(all) }).catch(() => {});
  };
  saveNow = persist;
  const later = () => { if (!t) t = setTimeout(persist, 400); };
  const set = Storage.prototype.setItem, del = Storage.prototype.removeItem;
  Storage.prototype.setItem = function (k, v){ set.call(this, k, v); if (this === localStorage) later(); };
  Storage.prototype.removeItem = function (k){ del.call(this, k); if (this === localStorage) later(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && t) persist(); });
  window.addEventListener('pagehide', () => { if (t) persist(); });
}

// ---------- Purchases (RevenueCat) ----------
// Game shop item -> store product ID. Create these products in App Store Connect and Play Console, then add them
// to RevenueCat, with an entitlement (default "club") attached to the subscription.
const PRODUCT_IDS = {
  plus: 'kens_club_monthly', starter: 'starter_pack', wasabi5: 'wasabi_5', hints10: 'hints_10',
  yen40k: 'yen_40k', yen250k: 'yen_250k', yen600k: 'yen_600k', yen1500k: 'yen_1500k'
};
// Apple can answer a purchase with an EARLIER transaction and no payment sheet (one that was never closed off, or one
// left on the account), and RevenueCat reports that as a success like any other. So the app remembers which
// transactions it has seen (seen), and which purchases broke off part-way (owed), and a purchase only counts as a new
// one when its transaction is new. test/purchase-check.cjs plays through every answer.
const LEDGER = 'ken.purchases', OLD_MS = 10 * 60e3;
const ledger = () => { try { return Object.assign({ seen: [], owed: {} }, JSON.parse(localStorage.getItem(LEDGER) || '{}')); } catch (e) { return { seen: [], owed: {} }; } };
const noteLedger = f => { const l = ledger(); f(l); l.seen = l.seen.slice(-200); try { localStorage.setItem(LEDGER, JSON.stringify(l)); } catch (e) {} };
// Both dates come from servers, so a phone with the wrong time can't make a new purchase look old. If either is missing, it counts as new.
const isOld = r => {
  const t = r.transaction || {}, bought = Date.parse(t.purchaseDate), now = Date.parse(r.customerInfo && r.customerInfo.requestDate);
  return ledger().seen.includes(t.transactionIdentifier) || (bought && now ? now - bought > OLD_MS : false);
};
const buyError = (kind, message) => Object.assign(new Error(message), { kind });
function makeStore(){
  const rc = CFG.revenuecat || {}, key = platform === 'ios' ? rc.iosKey : rc.androidKey, entitlement = rc.entitlement || 'club';
  const products = {}, listeners = [];
  let club = null, ready = null;
  // Play subscriptions come back as "productId:basePlanId"
  const find = sku => { const id = PRODUCT_IDS[sku]; return id && (products[id] || Object.values(products).find(p => p.identifier.split(':')[0] === id)); };
  const setClub = info => {
    const on = !!(info && info.entitlements && info.entitlements.active && info.entitlements.active[entitlement]);
    if (on !== club){ club = on; listeners.forEach(f => { try { f({ club }); } catch (e) {} }); }
  };
  const D = diag.store;
  // Asks the store for every product again, so products that appear later (App Store Connect can take a while) are picked up
  const loadProducts = async () => {
    const ids = Object.values(PRODUCT_IDS);
    const [one, sub] = await Promise.all([
      Purchases.getProducts({ productIdentifiers: ids.filter(i => i !== PRODUCT_IDS.plus), type: 'NON_SUBSCRIPTION' }),
      Purchases.getProducts({ productIdentifiers: [PRODUCT_IDS.plus], type: 'SUBSCRIPTION' })
    ]);
    [...one.products, ...sub.products].forEach(p => { products[p.identifier] = p; });
    const have = Object.keys(products).map(k => k.split(':')[0]);
    D.found = ids.filter(i => have.includes(i)); D.missing = ids.filter(i => !have.includes(i));
  };
  const start = async () => {
    if (!native || !key){ D.state = 'not set up'; throw new Error('store not configured'); }
    D.state = 'starting'; D.error = '';
    try {
      await within(Purchases.configure({ apiKey: key }), 20000);
      await within(loadProducts(), 20000);
      setClub((await within(Purchases.getCustomerInfo(), 20000)).customerInfo);
    } catch (e) { D.state = 'error'; D.error = why(e); throw e; }
    D.state = 'ready';
    Purchases.addCustomerInfoUpdateListener(setClub);
    listeners.forEach(f => { try { f({ club }); } catch (e) {} });   // prices are in: let the shop redraw
    log('store ready', Object.keys(products));
  };
  const whenReady = () => (ready = ready || start().catch(e => { ready = null; throw e; }));
  whenReady().catch(e => log('store unavailable', e && e.message));
  return {
    price: sku => { const p = find(sku); return p ? p.priceString : null; },
    // 'bought': a new purchase, paid for just now · 'owed': an earlier one that had broken off, delivered now
    // 'already': Ken's Club is already active on this account · false: cancelled. Anything else throws (with a kind).
    buy: async sku => {
      const id = PRODUCT_IDS[sku];
      D.lastBuy = id + ': starting'; D.lastBuyBad = false;
      try { await whenReady(); } catch (e) { D.lastBuy = id + ': the shop couldn’t start (' + why(e) + ')'; D.lastBuyBad = true; throw e; }
      let p = find(sku);
      if (!p){ await loadProducts().catch(() => {}); p = find(sku); }
      if (!p){ D.lastBuy = id + ': the store didn’t return this product'; D.lastBuyBad = true; throw new Error('product not found: ' + sku); }
      if (sku === 'plus'){   // look for a subscription first: Apple shows no payment sheet for one that's already running
        try { await within(Purchases.syncPurchases(), 8000); setClub((await within(Purchases.getCustomerInfo(), 8000)).customerInfo); } catch (e) { log('sync failed', why(e)); }
        if (club){ D.lastBuy = id + ': already active'; return 'already'; }
      }
      try {
        // an earlier transaction came back instead of a payment sheet: RevenueCat has now closed it off, so ask once more
        for (let go = 0; go < 2; go++){
          const r = await Purchases.purchaseStoreProduct({ product: p }), tx = (r.transaction || {}).transactionIdentifier;
          const old = isOld(r), seen = ledger().seen.includes(tx), owed = !!ledger().owed[sku];
          noteLedger(l => { if (tx && !seen) l.seen.push(tx); if (!old || !seen) delete l.owed[sku]; });
          setClub(r.customerInfo);
          if (!old && sku === 'plus' && !club) throw buyError('store', 'paid, but the entitlement “' + entitlement + '” isn’t active');
          if (!old){ D.lastBuy = id + ': bought'; return 'bought'; }
          if (sku === 'plus' && club){ D.lastBuy = id + ': already active'; return 'already'; }
          if (sku !== 'plus' && owed && !seen){ D.lastBuy = id + ': earlier purchase delivered'; return 'owed'; }
          log('an earlier transaction came back, no payment sheet', id, tx);
        }
        throw buyError('old', 'the store returned an earlier transaction and no payment sheet');
      } catch (e) {
        if (e && (e.userCancelled || (e.data && e.data.userCancelled) || String(e.code) === '1')){ D.lastBuy = id + ': cancelled'; return false; }
        D.lastBuy = id + ': ' + why(e); D.lastBuyBad = true;
        if (e && String(e.code) === '20') throw buyError('pending', 'waiting for approval');
        if (!(e && e.kind)) noteLedger(l => { l.owed[sku] = 1; });
        throw e;
      }
    },
    recheck: async () => { await whenReady(); if (D.missing && D.missing.length) await loadProducts(); },
    rows: () => {
      const r = [];
      if (D.state === 'not set up') r.push(['Shop', 'not set up in this build', true]);
      else if (D.state === 'error') r.push(['Shop', 'couldn’t start: ' + D.error, true]);
      else if (D.state !== 'ready') r.push(['Shop', 'still starting', true]);
      else {
        const total = Object.keys(PRODUCT_IDS).length;
        r.push(['Products', D.found.length + ' of ' + total + ' found', D.found.length < total]);
        if (D.missing.length) r.push(['Missing', D.missing.join(', '), true]);
        r.push(['Ken’s Club', club ? 'active' : 'not active']);
      }
      if (D.lastBuy) r.push(['Last purchase', D.lastBuy, !!D.lastBuyBad]);
      return r;
    },
    restore: async () => { await whenReady(); setClub((await Purchases.restorePurchases()).customerInfo); return { club: !!club }; },
    onChange: f => { listeners.push(f); if (club !== null) f({ club }); }
  };
}

// ---------- Ads (AdMob) ----------
// Google's published test ad units, used until real ones are filled in (and always while admob.test is true).
const TEST_UNITS = {
  ios: { rewarded: 'ca-app-pub-3940256099942544/1712485313', interstitial: 'ca-app-pub-3940256099942544/4411468910' },
  android: { rewarded: 'ca-app-pub-3940256099942544/5224354917', interstitial: 'ca-app-pub-3940256099942544/1033173712' }
};
function makeAds(){
  const am = CFG.admob || {}, units = Object.assign({}, TEST_UNITS[platform] || {}, am.test ? {} : (am[platform] || {}));
  let started = null, privacyRequired = false;
  const D = diag.ads;
  D.test = !!am.test;
  const start = () => (started = started || (async () => {
    if (!native){ D.state = 'not in the app'; throw new Error('ads need the app'); }
    D.state = 'starting'; D.error = '';
    try { await within(AdMob.initialize({ initializeForTesting: !!am.test }), 20000); }
    catch (e) { D.state = 'error'; D.error = why(e); throw e; }
    D.state = 'ready';
    // Europe and the UK: Google's consent form (UMP). Then, on iOS, Apple's tracking prompt.
    try {
      const info = await AdMob.requestConsentInfo();
      privacyRequired = info.privacyOptionsRequirementStatus === 'REQUIRED';   // the shop then offers "Ad privacy choices"
      D.consent = String(info.status || 'unknown').toLowerCase().replace(/_/g, ' ');
      if (info.isConsentFormAvailable && info.status === 'REQUIRED'){ const r = await AdMob.showConsentForm(); D.consent = String((r && r.status) || 'form shown').toLowerCase().replace(/_/g, ' '); }
    } catch (e) { D.consent = 'error: ' + why(e); log('consent', e); }
    if (platform === 'ios'){
      try {
        const t = await AdMob.trackingAuthorizationStatus(); D.tracking = t.status;
        if (t.status === 'notDetermined'){ await AdMob.requestTrackingAuthorization(); D.tracking = (await AdMob.trackingAuthorizationStatus()).status; }
      } catch (e) { D.tracking = 'error: ' + why(e); log('tracking', e); }
    }
  })().catch(e => { started = null; throw e; }));
  // One ad at a time: resolves 'rewarded' (watched to the end), 'closed' (closed early) or 'failed'.
  const play = async kind => {
    await start();
    const R = kind === 'rewarded', E = R ? RewardAdPluginEvents : InterstitialAdPluginEvents;
    return new Promise(resolve => {
      let earned = false, done = false;
      const handles = [];
      const finish = r => { if (done) return; done = true; handles.forEach(h => Promise.resolve(h).then(x => x.remove()).catch(() => {})); if (r !== 'failed') D.last = kind + ' ad: ' + r; D.lastBad = r === 'failed'; resolve(r); };
      const failed = what => e => { D.last = kind + ' ad: ' + what + ' (' + why(e) + ')'; finish('failed'); };
      if (R) handles.push(AdMob.addListener(E.Rewarded, () => { earned = true; }));
      handles.push(AdMob.addListener(E.Dismissed, () => finish(R ? (earned ? 'rewarded' : 'closed') : 'closed')));
      handles.push(AdMob.addListener(E.FailedToShow, failed('couldn’t show')));
      const opts = { adId: units[kind], isTesting: !!am.test };
      (R ? AdMob.prepareRewardVideoAd(opts).then(() => AdMob.showRewardVideoAd()) : AdMob.prepareInterstitial(opts).then(() => AdMob.showInterstitial()))
        .catch(failed('didn’t play'));
      setTimeout(() => { if (!done && !earned) D.last = kind + ' ad: no answer after 2 minutes'; finish(earned ? 'rewarded' : 'failed'); }, 120000);   // never leave the game waiting
    });
  };
  if (native) setTimeout(() => start().catch(e => log('ads unavailable', e && e.message)), 1500); else D.state = 'not in the app';
  // For the check: load a rewarded ad without showing it
  const tryLoad = async () => {
    try { await within(start(), 20000); } catch (e) { return; }
    try { await within(AdMob.prepareRewardVideoAd({ adId: units.rewarded, isTesting: !!am.test }), 20000); D.trial = 'a rewarded ad loaded'; D.trialBad = false; }
    catch (e) { D.trial = 'no ad loaded (' + why(e) + ')'; D.trialBad = true; }
  };
  return {
    show: kind => play(kind).catch(e => { D.last = kind + ' ad: ' + why(e); D.lastBad = true; return 'failed'; }),
    tryLoad,
    rows: () => {
      const r = [['Ads', D.state === 'ready' ? 'started' + (D.test ? ' · Google test ads' : '') : D.state === 'error' ? 'couldn’t start: ' + D.error : D.state === 'starting' ? 'still starting' : D.state, D.state !== 'ready']];
      if (D.trial) r.push(['Ad test', D.trial, !!D.trialBad]);
      if (D.last) r.push(['Last ad', D.last, !!D.lastBad]);
      if (platform === 'ios') r.push(['Tracking', D.tracking || 'not asked yet']);
      if (D.consent) r.push(['Consent', D.consent]);
      return r;
    },
    privacyChoices: { available: () => privacyRequired, show: async () => { await start(); await AdMob.showPrivacyOptionsForm(); } }
  };
}

// ---------- Rankings and leagues (Firebase) ----------
// Anonymous sign-in gives each phone a player ID; each player's scores live in ranks/{id}, as on the web page.
// Names are picked from a preset list (not typed), so there's nothing offensive to moderate.
const NAMES = ['Hana', 'Ren', 'Yui', 'Sora', 'Kaito', 'Mio', 'Riku', 'Aoi', 'Haru', 'Emi', 'Taro', 'Nao', 'Kenta', 'Saki', 'Yuto', 'Rin',
  'Daichi', 'Koharu', 'Sota', 'Mei', 'Hiro', 'Ami', 'Shun', 'Nanami', 'Kota', 'Ema', 'Yuki', 'Akari', 'Takumi', 'Hinata', 'Itsuki', 'Mana'];
const chefName = id => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return NAMES[h % NAMES.length] + ' ' + (10 + (h >> 8) % 90); };
function makeCloud(){
  if (!CFG.firebase || !CFG.firebase.projectId) return null;
  const app = initializeApp(CFG.firebase);
  const auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
  const fs = getFirestore(app);
  const names = {};
  diag.cloud.state = 'signing in';
  const uid = new Promise((resolve, reject) => {
    const off = onAuthStateChanged(auth, u => { if (u){ off(); diag.cloud.state = 'connected'; resolve(u.uid); } });
    signInAnonymously(auth).catch(e => { off(); diag.cloud.state = 'error'; diag.cloud.error = why(e); reject(e); });
  });
  const remember = docs => docs.forEach(d => { const n = d.data().name; if (n) names[d.id] = n; });
  const db = {
    collection: path => ({
      onSnapshot: (next, error) => {
        let off = null, stop = false;
        uid.then(() => { if (stop) return; off = onSnapshot(collection(fs, path), { includeMetadataChanges: true }, snap => {
          remember(snap.docs);
          next({ metadata: { fromCache: snap.metadata.fromCache }, docs: snap.docs.map(d => ({ id: d.id, exists: d.exists(), data: () => d.data() })) });
        }, e => error && error(e)); }, e => error && error(e));
        return () => { stop = true; if (off) off(); };
      }
    }),
    // expireAt: Firestore's TTL policy deletes a record 12 months after its player last played (see README)
    doc: path => ({ set: async value => { const id = await uid; return setDoc(doc(fs, path), Object.assign({}, value, { name: chefName(id), expireAt: Timestamp.fromMillis(Date.now() + 365 * 864e5) })); } })
  };
  const user = {
    id: () => uid,
    me: async () => { const id = await uid; return { id, name: chefName(id) }; },
    profiles: async ids => { const out = {}; for (const id of ids) out[id] = { name: names[id] || chefName(id) }; return out; }
  };
  return { db, user };
}

// ---------- The share picture ----------
async function blobToBase64(blob){
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}
const downloads = {
  save: async ({ filename, data }) => {
    if (!native){ const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; a.click(); return; }
    const file = await Filesystem.writeFile({ path: filename, data: await blobToBase64(data), directory: Directory.Cache });
    try { await Share.share({ title: 'Ken’s Sushi', files: [file.uri] }); }
    catch (e) { if (!/cancel/i.test(String(e && e.message))) throw Object.assign(new Error('share failed'), { code: 'failed' }); throw Object.assign(new Error('declined'), { code: 'declined' }); }
  }
};

// ---------- The rating prompt ----------
// Apple's own "Enjoying Ken's Sushi?" stars (Google's in-app review on Android). The game decides when to ask;
// the store decides whether it actually shows (Apple: at most three times a year, never in TestFlight builds).
function makeReview(){
  if (!native || !InAppReview) return null;
  return {
    ask: async () => {
      try { await within(InAppReview.requestReview(), 5000); log('review asked'); return true; }
      catch (e) { log('review prompt failed', why(e)); return false; }
    }
  };
}

// ---------- Start ----------
async function boot(){
  await restoreSaves();
  const links = CFG.links || {};
  const cloud = makeCloud();
  window.KEN_APP = {
    platform,
    link: (platform === 'android' ? links.playStore : links.appStore) || links.appStore || links.playStore || '',
    links,
    store: makeStore(),
    ads: makeAds(),
    review: makeReview(),
    saveNow: () => saveNow()
  };
  // Shop › "Shop or ads not working?": rows of [label, value, problem?]
  window.KEN_APP.check = async () => {
    const { store, ads } = window.KEN_APP;
    let info = null;
    try { info = native ? await within(App.getInfo(), 3000) : null; } catch (e) {}
    await Promise.all([within(store.recheck(), 25000).catch(() => {}), within(ads.tryLoad(), 25000).catch(() => {})]);
    const C = diag.cloud;
    return [
      ['App', (platform === 'ios' ? (/iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : 'iPhone') : platform === 'android' ? 'Android' : platform) + (info ? ' · ' + info.version + ' (' + info.build + ')' : '')],
      ...store.rows(), ...ads.rows(),
      ['Rankings', C.state === 'error' ? 'couldn’t connect: ' + C.error : C.state, C.state !== 'connected'],
      ['Checked', new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC']
    ];
  };
  // The game looks for the notifications plugin on Capacitor.Plugins
  if (window.Capacitor && window.Capacitor.Plugins && !window.Capacitor.Plugins.LocalNotifications) window.Capacitor.Plugins.LocalNotifications = LocalNotifications;
  // What the Claude page provided, from the app instead
  window.claude = { use: async name => name === 'db' ? (cloud && cloud.db) : name === 'user' ? (cloud && cloud.user) : name === 'downloads' ? downloads : null };
  if (native) App.addListener('backButton', () => {
    const go = document.dispatchEvent(new CustomEvent('ken:back', { cancelable: true }));
    if (go) App.minimizeApp();
  });
  const s = document.createElement('script'); s.src = 'game.js'; document.body.appendChild(s);
}
boot();
