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
// Every payment must reach the player exactly once, and nothing may arrive that they didn't just buy or ask for. Two
// things make that hard. Apple can answer a purchase with an EARLIER transaction and no payment sheet, and RevenueCat
// reports that as a success like any other. And a payment can finish after the purchase call has ended (a parent
// approves it, the connection drops, the app is closed): RevenueCat then closes it off by itself, and it only shows up
// in the purchase history. So the app keeps a ledger:
//   tries: purchases this install asked for that haven't been settled. Only these can be delivered late. The history
//          can also hold packs from an earlier install or another iPad (Restore purchases brings them in): not ours.
//   given: payments that have been dealt with. tx is Apple's transaction ID, rc is RevenueCat's own ID for the same
//          payment in the history. The two never match, so product and time tie them together.
// All times here are the servers' (Apple's and RevenueCat's), so a phone with the wrong time makes no difference.
// test/purchase-check.cjs plays through every case.
const LEDGER = 'ken.purchases', SKEW = 30e3, HOUR = 36e5, SKU_OF = Object.fromEntries(Object.entries(PRODUCT_IDS).map(([sku, id]) => [id, sku]));
const ledger = () => { let l = {}; try { l = JSON.parse(localStorage.getItem(LEDGER)) || {}; } catch (e) {} return { tries: l.tries || [], given: l.given || [] }; };
const noteLedger = f => {
  const l = ledger(), answer = f(l);
  l.tries = l.tries.slice(-60); l.given = l.given.sort((a, b) => a.t - b.t).slice(-300);
  try { localStorage.setItem(LEDGER, JSON.stringify(l)); } catch (e) {}
  return answer;
};
const sameTime = (g, sku, t) => g.sku === sku && Math.abs(g.t - t) <= 2000;
// Settles the unsettled purchase this payment belongs to, if there is one
const claim = (l, sku, t) => { const i = l.tries.findIndex(a => a.sku === sku && t >= a.after && t <= a.until); return i >= 0 && !!l.tries.splice(i, 1); };
const buyError = (kind, message) => Object.assign(new Error(message), { kind });
function makeStore(){
  const rc = CFG.revenuecat || {}, key = platform === 'ios' ? rc.iosKey : rc.androidKey, entitlement = rc.entitlement || 'club';
  const products = {}, listeners = [];
  let club = null, ready = null, latest = null, serverTime = 0, deliver = null, working = 0;
  // Play subscriptions come back as "productId:basePlanId"
  const find = sku => { const id = PRODUCT_IDS[sku]; return id && (products[id] || Object.values(products).find(p => p.identifier.split(':')[0] === id)); };
  const setClub = info => {
    const on = !!(info && info.entitlements && info.entitlements.active && info.entitlements.active[entitlement]);
    if (on !== club){ club = on; listeners.forEach(f => { try { f({ club }); } catch (e) {} }); }
  };
  // Everything RevenueCat says about this customer comes through here
  const heard = info => { if (!info) return; latest = info; serverTime = Date.parse(info.requestDate) || serverTime; setClub(info); settle(); };
  // Goes through the purchase history and hands over whatever was paid for but never delivered. Each payment is looked
  // at once: delivered, or passed over for good. While a purchase is on its way this waits (now: don't wait), because
  // the history can show that purchase before its own answer arrives.
  const settle = now => {
    if (!deliver || !latest || (working && !now)) return [];
    const late = noteLedger(l => {
      const out = [];
      for (const h of latest.nonSubscriptionTransactions || []){
        const sku = SKU_OF[h.productIdentifier], t = Date.parse(h.purchaseDate), rc = h.transactionIdentifier;
        if (!sku || !t || l.given.some(g => g.rc === rc)) continue;
        const mine = l.given.find(g => !g.rc && sameTime(g, sku, t));
        if (mine){ mine.rc = rc; continue; }
        if (claim(l, sku, t)) out.push(sku);
        l.given.push({ sku, t, rc });
      }
      if (club && l.tries.some(a => a.sku === 'plus')){ l.tries = l.tries.filter(a => a.sku !== 'plus'); out.push('plus'); }
      return out;
    });
    if (late.length) handOver(late);
    return late;
  };
  const handOver = skus => { D.lastBuy = skus.map(k => PRODUCT_IDS[k]).join(', ') + ': earlier purchase delivered'; D.lastBuyBad = false; deliver(skus); };
  // Is a purchase still waiting for approval, or for an answer that never came? (Not counting the ones that were cancelled.)
  const waiting = sku => ledger().tries.some(a => !a.cancelled && a.until > Date.now() && (!sku || a.sku === sku));
  // RevenueCat answers from its cache for a while. Without the cache it asks again, and first sends in any payment that was never closed off
  const refresh = async () => { await within(Purchases.invalidateCustomerInfoCache(), 4000); heard((await within(Purchases.getCustomerInfo(), 8000)).customerInfo); };
  const collect = () => { if (!working && waiting()) whenReady().then(refresh).catch(e => log('no news of a waiting purchase', why(e))); };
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
      heard((await within(Purchases.getCustomerInfo(), 20000)).customerInfo);
    } catch (e) { D.state = 'error'; D.error = why(e); throw e; }
    D.state = 'ready';
    Purchases.addCustomerInfoUpdateListener(heard);
    listeners.forEach(f => { try { f({ club }); } catch (e) {} });   // prices are in: let the shop redraw
    log('store ready', Object.keys(products));
  };
  const whenReady = () => (ready = ready || start().catch(e => { ready = null; throw e; }));
  const purchase = async sku => {
    const id = PRODUCT_IDS[sku], plus = sku === 'plus';
    D.lastBuy = id + ': starting'; D.lastBuyBad = false;
    try { await whenReady(); } catch (e) { D.lastBuy = id + ': the shop couldn’t start (' + why(e) + ')'; D.lastBuyBad = true; throw e; }
    let p = find(sku);
    if (!p){ await loadProducts().catch(() => {}); p = find(sku); }
    if (!p){ D.lastBuy = id + ': the store didn’t return this product'; D.lastBuyBad = true; throw new Error('product not found: ' + sku); }
    const forget = f => noteLedger(l => { l.tries = l.tries.filter(a => !f(a)); });
    if (plus){   // look for a subscription first: Apple shows no payment sheet for one that's already running
      try { await within(Purchases.syncPurchases(), 8000); heard((await within(Purchases.getCustomerInfo(), 8000)).customerInfo); } catch (e) { log('sync failed', why(e)); }
      if (club){ forget(a => a.sku === 'plus'); D.lastBuy = id + ': already active'; return 'already'; }
    } else {     // the last try may have been paid for after all: hand that over rather than charge twice
      if (waiting(sku)) await refresh().catch(e => log('refresh failed', why(e)));
      if (settle(true).includes(sku)) return 'late';
    }
    const tapped = Date.now(), at = { id: String(Math.random()), sku, after: (serverTime || tapped) - SKEW, until: Math.max(serverTime, tapped) + 30 * 24 * HOUR };
    noteLedger(l => { l.tries.push(at); });   // before the payment sheet: the app can be closed at any moment from here on
    try {
      // an earlier transaction came back instead of a payment sheet: RevenueCat has now closed it off, so ask once more
      for (let go = 0; go < 2; go++){
        const r = await Purchases.purchaseStoreProduct({ product: p }), info = r.customerInfo || {}, tx = r.transaction || {}, t = Date.parse(tx.purchaseDate) || 0;
        // paid before the tap? (if a date is missing, it counts as new)
        const early = !!t && Date.parse(info.requestDate) - t > Date.now() - tapped + SKEW;
        heard(r.customerInfo);
        if (plus){
          if (!early && !club) throw buyError('store', 'paid, but the entitlement “' + entitlement + '” isn’t active');
          if (club){ forget(a => a.sku === 'plus'); D.lastBuy = id + (early ? ': already active' : ': bought'); return early ? 'already' : 'bought'; }
        } else {
          const how = noteLedger(l => {
            // dealt with before? By Apple's ID, or by time if it was handed over from the history, unless the history
            // holds another payment at that time that hasn't been dealt with: then it's that one
            const other = (info.nonSubscriptionTransactions || []).some(h => h.productIdentifier === id && Math.abs(Date.parse(h.purchaseDate) - t) <= 2000 && !l.given.some(g => g.rc === h.transactionIdentifier));
            const known = l.given.find(g => (g.tx ? g.tx === tx.transactionIdentifier : t && !other && sameTime(g, sku, t)));
            if (known){ known.tx = tx.transactionIdentifier; return 'given'; }
            if (early && !claim(l, sku, t)) return 'not ours';
            l.tries = l.tries.filter(a => a.id !== at.id);
            l.given.push({ sku, t: t || Date.now(), tx: tx.transactionIdentifier });
            return early ? 'late' : 'bought';
          });
          if (how === 'bought'){ D.lastBuy = id + ': bought'; return how; }
          if (how === 'late'){ handOver([sku]); return how; }
        }
        log('an earlier transaction came back, no payment sheet', id, tx.transactionIdentifier);
      }
      throw buyError('old', 'the store returned an earlier transaction and no payment sheet');
    } catch (e) {
      if (e && (e.userCancelled || (e.data && e.data.userCancelled) || String(e.code) === '1')){
        // Apple can report a purchase as cancelled that is paid for a little later (new terms to accept, a card to confirm)
        forget(a => a.id === at.id || (a.sku === sku && a.cancelled));
        if (!plus) noteLedger(l => { l.tries.push(Object.assign(at, { cancelled: true, until: Math.max(serverTime, Date.now()) + HOUR })); });
        D.lastBuy = id + ': cancelled'; return false;
      }
      D.lastBuy = id + ': ' + why(e); D.lastBuyBad = true;
      if (e && String(e.code) === '20') throw buyError('pending', 'waiting for approval');
      if (e && e.kind === 'old') forget(a => a.id === at.id);
      throw e;
    }
  };
  whenReady().then(collect).catch(e => log('store unavailable', e && e.message));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) collect(); });
  window.addEventListener('online', collect);
  return {
    price: sku => { const p = find(sku); return p ? p.priceString : null; },
    // 'bought': a new purchase, paid for just now · 'late': an earlier one had been paid for and was handed over instead
    // 'already': Ken's Club is already active on this account · false: cancelled. Anything else throws (with a kind).
    buy: async sku => { working++; try { return await purchase(sku); } finally { working--; settle(); } },
    // Hands over purchases that finished later: f gets the shop items
    onLate: f => { deliver = f; setTimeout(settle, 0); },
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
    restore: async () => { await whenReady(); heard((await Purchases.restorePurchases()).customerInfo); return { club: !!club }; },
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
