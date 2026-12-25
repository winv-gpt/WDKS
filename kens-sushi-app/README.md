# Ken's Sushi: the store app

The web game wrapped with [Capacitor](https://capacitorjs.com), the same code for the App Store and Google Play.

## What's done
- **App mode in the game.** Only the app turns it on, so the web page is unchanged. In the app:
  - Hidden: the Business view (test sliders and event log), the "prototype" notes, the link to the other games, the
    invite offer (nothing pays its reward yet), and the "all five games" Club line.
  - Added: the store's own prices, the subscription terms with Terms and Privacy links, a **Restore purchases**
    button, store links in the share text, and Android's back button closing sheets.
- **Purchases (RevenueCat).** Something is granted only when the store confirms it. Ken's Club follows the
  subscription: it ends if the subscription lapses and comes back with Restore purchases.
- **Ads (AdMob).** Rewarded ads pay only when watched to the end. Before any ad, Google's consent form is shown in
  Europe and the UK, and Apple's tracking prompt on iOS. Google's test ads are used until you put in real IDs.
- **Saves.** Every change is copied into the app's own storage, so iOS clearing web storage can't lose progress.
- **Rankings and leagues (Firebase).** Players sign in anonymously and get a preset name such as "Hana 42"
  (there's no typed text to moderate).
- **Share picture.** Goes to the phone's share sheet.
- **Fonts and music ship inside the app.** The fonts are cut down to the game's characters, so the app works
  offline and loads nothing from Google.
- **Native projects.**
  - Android: targets API 36; exact-alarm permission removed, because Google Play only allows it for alarm and
    calendar apps.
  - iOS: Swift Package Manager, with no CocoaPods needed.
  - iOS: iPhone and iPad. Portrait on iPhone; every orientation on iPad, so it also works in Split View, Slide Over
    and Stage Manager windows. On wide screens the side column scrolls on its own, so the board stays in view.
  - Android: portrait.
  - Both: icons and launch screens generated.
- **Shop and ads check.** Shop › "Shop or ads not working?" shows what the store and AdMob answered: products
  found or missing, store and ad errors, a test ad load, tracking, consent, rankings and whether the music loaded.
- **Safe areas.** The top bar, sheets and board stay clear of the Dynamic Island and the home bar. iOS runs in
  light mode, so the status bar text stays dark.
- **`test/app-check.cjs`** checks all of this in a browser, with stand-ins for the phone plugins.
- **`test/purchase-check.cjs`** plays through every answer the App Store can give to a purchase, including an earlier
  transaction with no payment sheet (App Review, guideline 2.1(b)): nothing counts as a new purchase without one.
  It also checks that whatever was paid for arrives, once, when the payment finishes later (a parent approves it, the
  connection drops, the app is closed).

Not tested yet: on real phones, against real store and ad accounts, and with Firebase. Those need the accounts below.

## What you need to do
1. **App ID: `com.kenssushi.app`** (in `capacitor.config.json`; it can never change after the first upload). To
   rebuild the native projects from scratch: delete `android/` and `ios/`, then run
   `npx cap add android && npx cap add ios && node scripts/native-config.mjs && npm run assets`.
2. **Fill in `app-config.js`** as each account is ready:
   - links: store links, Terms of Use, Privacy Policy
   - RevenueCat public keys
   - AdMob ad unit IDs, and set `test: false` for release
   - the Firebase web config
3. **AdMob app IDs**: done (`scripts/native-config.mjs` puts them in the native projects).
4. **Store products.** Create these in App Store Connect and Play Console, add them to RevenueCat, and attach the
   `ken_s_sushi_pro` entitlement to the subscription:

   | ID | What | Type | Price |
   |---|---|---|---|
   | `kens_club_monthly` | Ken's Club | Auto-renewing subscription, monthly | $2.99 |
   | `starter_pack` | Ken's starter pack | Consumable (the game offers it once) | $1.99 |
   | `wasabi_5` | 5 wasabi | Consumable | $0.99 |
   | `hints_10` | 10 hints | Consumable | $1.99 |
   | `yen_40k` | ¥40,000 for station improvements | Consumable | $0.99 |
   | `yen_250k` | ¥250,000 for station improvements | Consumable | $4.99 |
   | `yen_600k` | ¥600,000 for station improvements | Consumable | $9.99 |
   | `yen_1500k` | ¥1,500,000 for station improvements | Consumable | $19.99 |
5. **Firebase.**
   - Create a project, add a Web app, and turn on Authentication > Anonymous.
   - Create a Firestore database and publish `firestore.rules`.
   - Turn on deletion of old records: Firestore > TTL policies > collection group `ranks`, timestamp field
     `expireAt`. This deletes a player's record 12 months after they last played, as the Privacy Policy promises.
   - Paste the web config into `app-config.js`.
6. **Build and run on your phones.** You need a Mac with Xcode 26 for iOS (or a cloud build service such as
   Codemagic), and Android Studio for Android:
   ```
   npm install
   npm run ios        # builds www/, syncs, opens Xcode: set your signing team, run on a phone
   npm run android    # same for Android Studio
   ```
   Test purchases with App Store sandbox testers and Play license testers, and test ads with Google's test ads.
7. **Upload.**
   - iOS: Archive in Xcode, then TestFlight, then submit.
   - Android: build a signed App Bundle (.aab), then internal testing, then closed testing, then production.

## Launching
`store-assets/app-store/APP-STORE-LAUNCH.md` has the App Store steps, every listing text and the files to
upload (screenshots, preview video, review screenshot).
- `npm run sync` makes a **test build** (Google's test ads): use it for TestFlight testing.
- `npm run release` makes the **store build** (real ads): use it for the build you submit. It switches the copied
  config only; `app-config.js` keeps `test: true`.

## Updating the game later
Copy the new web build over `game/kaiten.html` (and `game/music/` if the music changed). If new text uses
characters the fonts don't have yet, run `python3 -I scripts/subset_fonts.py game/kaiten.html <ttf folder> game/fonts`
with the original fonts from github.com/google/fonts (ofl/shipporiminchob1, zenkakugothicnew, yujisyuku).
Then run `npm run sync` and rebuild in Xcode or Android Studio. Run `node test/app-check.cjs` after `npm run build`
to recheck the app (it needs Playwright).

## Languages: English and Japanese
- **Which language.** The device decides: a phone set to Japanese gets Japanese and every other phone gets English.
  On iOS that's the phone's language list, or the app's own **Language** setting (Settings › Ken's Sushi), which iOS
  offers because `Info.plist` lists both languages (`CFBundleLocalizations`). A player can pick the other language in
  the **Language** row at the very bottom of the page; picking the device's own language again saves "auto", so the
  game goes back to following the device. The game waits for the app to save the choice before it reloads. `ja.lproj/InfoPlist.strings` holds the Japanese text for Apple's
  tracking prompt. `scripts/native-config.mjs` sets up both.
- **How it works.** The game is still written in English. In Japanese, every piece of text it shows (and every
  label a screen reader reads, the share picture, the share text and the notifications) is looked up sentence by
  sentence in `JA_TEXT`, inside `game/kaiten.html`. Numbers and fish, league and rank names stand in as `{1}`,
  `{2}`… in order, so `"Two {1} nigiri."` covers every fish. Labels made of pieces, such as `"Saba · 鯖"`, are
  looked up piece by piece.
- **Adding text.** New English text shows in English until `JA_TEXT` has its Japanese, so nothing breaks. Add a line
  to `JA_TEXT` with the sentence as the game shows it (numbers and fish names as `{1}`, `{2}`…), then re-cut the
  fonts (below) so any new kanji are in them.

## Good to know
## Good to know
- **Leagues work out groups on the phone from every player's scores**, as the web page does. That's fine for the
  first few thousand players. Before that, move league grouping to a Firebase Cloud Function so each phone reads
  only its own league.
- **Ken's Club is for this app only.** One subscription across separate apps needs player accounts; the "all five
  games" line stays hidden until then.
- **The invite offer is hidden** until there's a way to redeem codes, such as a deep link plus a server check.
- **Xcode needs `-ObjC`** in the App target's Other Linker Flags (next to `$(inherited)`), as Google's ad SDK
  asks. It's set in Xcode rather than here, so it doesn't clash with your local signing settings.
- **The privacy manifest** (`ios/App/App/PrivacyInfo.xcprivacy`, written by `scripts/native-config.mjs`) declares
  the UserDefaults use of the Preferences plugin and the file dates the Filesystem plugin reads, plus the player ID
  and scores the rankings keep. Capacitor, AdMob and RevenueCat bring their own manifests. Add the file to the App
  target in Xcode once (right-click **App** › **Add Files to "App"…**), for the same reason as `-ObjC`.
- **Licences.** The fonts are SIL Open Font License (licence files in `game/fonts/`). The music uses CC0 samples from
  Versilian Studios, credited in How to play.

## Files
| Path | What |
|---|---|
| `game/` | The web game (`kaiten.html`), its music, and the fonts cut down to its characters |
| `src/bridge.js` | Connects the game to the phone: saves, purchases, ads, rankings, share, back button |
| `app-config.js` | Your keys and links |
| `scripts/build-web.mjs` | Builds `www/` (what goes inside the app) |
| `scripts/native-config.mjs` | Store settings for the native projects (iPhone and iPad, orientations, AdMob IDs, tracking text, Japanese, …). `npm run sync` runs it every time |
| `scripts/subset_fonts.py` | Cuts the fonts down to the game's characters |
| `firestore.rules` | Security rules for the rankings database |
| `assets/` | Icon and launch screen art (`npm run assets` makes every size). `icon-only.png` is the iOS and legacy Android icon; `icon-foreground.png` and `icon-background.png` are the Android adaptive layers (the foreground keeps the art inside a circle mask) |
| `android/`, `ios/` | The native projects |
| `test/app-check.cjs` | Browser checks of the app build |
| `test/purchase-check.cjs` | Browser checks of the shop against a pretend App Store |
