# Ken's Sushi: App Store launch

Everything needed to put Ken's Sushi on the App Store, in order. Every text field below is ready to paste.
The files are in this folder:

| File | Where it goes |
|---|---|
| `screenshots-6.3in/1-action.png` … `7-book.png` (1179 × 2556) | Version page › Previews and Screenshots › the **required** iPhone slot (6.3" display, iPhone 17 Pro size), in this order |
| `screenshots-6.9in/1-action.png` … `7-book.png` (1290 × 2796) | The iPhone 6.9" Display slot (Pro Max size), in this order |
| `app-preview.mp4` (886 × 1920, 29 s, with music) | The iPhone 6.9" slot, as the App Preview |
| `screenshots-ipad-13in/1-action.png` … `7-book.png` (2064 × 2752) | The iPad 13" Display slot, in this order (the app runs on iPad too) |
| `ja/screenshots-6.3in`, `ja/screenshots-6.9in`, `ja/screenshots-ipad-13in` | The same three slots on the **Japanese** page (3.5b): the game in Japanese, with Japanese captions |
| `creative-asset-5244x2950.png` | Version page › Product Page Information › **Header** (iOS 27) |
| `search-results-3840x2560.png` | Version page › Product Page Information › **Search Results** (iOS 27) |
| `iap-review-screenshot.png` | Review screenshot for any in-app purchase that still asks for one |
| `app-icon-1024.png` | For reference only: the App Store takes the icon from the build |

---

## Part 1. Make purchases and ads work in TestFlight

Apple's reviewer buys something during review, so purchases have to work before you submit.
In TestFlight, purchases are free test purchases and Google's test ads should play. If they don't, something is
missing in the setup.

### 1.1 Check these five settings
1. **App Store Connect › Business › Agreements:** "Paid Apps" must say **Active**. If it says Pending or
   Processing, finish the bank account and tax form (W-8BEN). Until it's Active, the App Store returns no
   products to any app.
2. **App Store Connect › your app › Monetization › In-App Purchases** (and **Subscriptions**): all 8 products must
   say **Ready to Submit**, not Missing Metadata. Each one needs a display name, a description, a price and a
   review screenshot (use `iap-review-screenshot.png`). The **Ken's Club** subscription group also needs its own
   localization: open the group, then App Store Localization › add English with the display name "Ken's Club".
3. **RevenueCat › Project settings › Apps › Ken's Sushi (App Store):**
   - Bundle ID is `com.kenssushi.app`.
   - Under **In-app purchase key configuration**, an In-App Purchase Key (.p8) is uploaded. Make one in App
     Store Connect › Users and Access › Integrations › In-App Purchase › Generate. RevenueCat can't confirm
     purchases without this key.
   - Under **Apple Server to Server notification settings**, copy the URL into App Store Connect › your app ›
     App Information › **App Store Server Notifications** (Production and Sandbox, Version 2). RevenueCat then
     hears straight away about renewals, cancellations and offers players accept outside the app, such as a
     retention offer on Apple's cancel screen.
4. **Xcode › App target › Build Settings:** search **Other Linker Flags** and add `-ObjC` next to
   `$(inherited)`. Google's ad SDK needs this setting when it's added the way this project adds it.
5. **AdMob › Privacy & messaging › European regulations (GDPR):** create a message, choose the **Ken's Sushi
   (iOS)** app (and Android later), keep the default consent choices, then **Publish**. Google needs a published
   message before it will answer the app's consent check from any country; without one, the check says
   "Consent: error". Players in the EEA and UK see this message before any ad.

### 1.2 Put the new build on your iPhone
The app lives on the `claude/relaxed-edison-cqn24r` branch (not on `main`). Paste this whole block into Terminal
each time you want a new build:
```
cd ~/Developer/NewsAggregator && git checkout claude/relaxed-edison-cqn24r && git pull --autostash && cd kens-sushi-app && npm install && npm run sync && perl -pi -e 's/(CURRENT_PROJECT_VERSION = )(\d+);/$1.($2+1).";"/e' ios/App/App.xcodeproj/project.pbxproj && echo "Build number: $(grep -m1 -o 'CURRENT_PROJECT_VERSION = [0-9]*' ios/App/App.xcodeproj/project.pbxproj | grep -o '[0-9]*$')" && npx cap open ios
```
It gets the latest version, builds the game into the app, raises the build number by one (every upload needs a
higher one) and opens Xcode. Near the end it says **Ads: Google test ads**, which is right for a TestFlight test
build. For the App Store build, change `npm run sync` to `npm run release` (see Part 2).
- `--autostash` sets your own Xcode changes (signing, `-ObjC`, build number) aside, pulls, and puts them back, so
  updates to the Xcode project file never stop the pull.
- `npm run sync` puts the app's own Xcode settings back each time (iPad support, orientations, the tracking text),
  so you never set those by hand.
- If it ever says *"Applying autostash resulted in conflicts"*, run
  `git checkout HEAD -- ios/App/App.xcodeproj/project.pbxproj && git stash drop`, set the Team and `-ObjC` again in
  Xcode, and paste the block again.

Then, in Xcode:
1. **Once only: add the privacy manifest.** In the left sidebar, right-click the yellow **App** folder ›
   **Add Files to "App"…**, choose `PrivacyInfo.xcprivacy`, check that **App** is ticked under Targets, then
   **Add**. Apple needs it to accept uploads: it says why the app's settings storage and file plugins use the
   APIs Apple asks about. After this it stays in the project.
2. Select the **App** target › **General**. **Build** should show the number the block printed (no need to change
   it), and under **Supported Destinations** you should see **iPhone** and **iPad**.
3. At the top, choose **Any iOS Device (arm64)**, then **Product › Archive**.
4. In the Organizer: **Distribute App › App Store Connect › Distribute**.
5. About 10–30 minutes later, the build appears in TestFlight. Install it on your iPhone: it should have the new
   icon (the tuna tile with salmon and tuna nigiri on hinoki wood). If you have an iPad, install it there too and
   turn it sideways: on iPad the game works in every orientation, and in Split View and Stage Manager windows.

**If the build still shows the old indigo icon**, the archive was made without the hinoki icon:
- In Terminal, in `kens-sushi-app`, run `git log -1 --format=%h -- ios/App/App/Assets.xcassets`. It should print
  `b1c497b` or a later commit. If it prints something older, run `git pull` (on `claude/relaxed-edison-cqn24r`).
- In Xcode, open **App › Assets › AppIcon**: it should show the hinoki icon.
- **Product › Clean Build Folder** (Shift-Cmd-K), paste the block from 1.2 again (it raises **Build**), then
  **Archive** and upload again.
- On the iPhone, delete the app before installing the new build from TestFlight. iOS sometimes keeps the old
  home-screen icon after an update until the app is reinstalled or the phone restarts.

**The rating prompt.** After a three-star service, from the player's third finished service on, the app asks
Apple to show its "Enjoying Ken's Sushi?" stars. It asks at most once a month, and Apple itself shows the prompt
no more than three times a year per person. **Apple never shows it in TestFlight builds**, so you won't see it
there; it appears in the App Store version. Run from Xcode straight onto a plugged-in iPhone, it appears each
time, but tapping the stars there sends nothing. The plugin behind it came with `npm install`; if Xcode says a
package is missing, choose **File › Packages › Resolve Package Versions**.

### 1.3 Run the check
In the app: **Shop › Shop or ads not working?** (at the bottom of the shop). Wait a few seconds, then take a
screenshot and send it to Claude. Red lines are problems:
- **Products: 0 of 8 found:** the App Store isn't returning the products yet. Check 1.1 points 1 and 2. New
  products can take a few hours to appear.
- **Shop: couldn't start:** usually the RevenueCat key or the In-App Purchase Key (1.1 point 3).
- **Ad test: no ad loaded:** Google's reason is shown in brackets.
- **Consent: error: Request consent info failed:** no published GDPR message in AdMob (1.1 point 5). After
  publishing, it can take up to an hour to reach the app. Then the line says **not required** (outside the EEA
  and UK) or **obtained**.
- **Music: couldn't load:** the reason is shown in brackets. **Music: off** means the speaker button is set to
  sound effects only, or to silent.

### 1.4 Buy things on a real iPhone or iPad
Do this in TestFlight before every submission. A computer can't show Apple's real payment sheet, so this is the only
way to see it. In TestFlight you're never charged. Start a screen recording first (Control Center › Record).
1. Delete the app, then install the new build from TestFlight.
2. **Shop › 5 wasabi.** Apple's payment sheet must appear **before** the wasabi is added. Confirm it: +5 wasabi.
3. **5 wasabi again.** The payment sheet must appear again. This time close it: nothing is added.
4. **Join Ken's Club.** The payment sheet appears; confirm it and the button says "You're a member".
   If it says *"already active on your account"* instead, your Apple Account still has a test subscription from an
   earlier build. That's correct: Apple doesn't sell the same subscription twice. TestFlight subscriptions renew
   daily and end within a week.
5. **10 hints, then close the app.** Confirm the payment sheet and swipe the app away as soon as Apple shows the tick.
   Open the app again: the 10 hints are there, once. If they had to arrive late, a message says *"your earlier purchase
   has arrived"*.
6. If a purchase ever says *"The store sent back an earlier purchase"*, no payment sheet was shown and nothing was
   given. Don't submit; send Claude the screenshot of **Shop › Shop or ads not working?**

---

## Part 2. The release build

Do this once Part 1 shows all 8 products and an ad loading.

1. **Real ads.** Build with `npm run release` instead of `npm run sync`. It makes the same build with real ads,
   and the last lines say **Ads: REAL ads**. `app-config.js` itself stays on test ads, so an ordinary
   `npm run sync` never shows real ones by accident.
   From then on, never tap your own ads: Google can suspend an AdMob account for it. To keep test ads on your own
   iPhone, run the app once from Xcode with the iPhone plugged in. The Xcode console prints a line containing
   your test device ID; add that ID in **AdMob › Settings › Test devices**.
2. **The App Store link.** Done: the app's share text links to `https://apps.apple.com/app/id6838255629`
   (Apple ID 6838255629). The link starts working on launch day.
3. Paste this block (the same as 1.2, with `npm run release`), then **Archive › Distribute** as in 1.2. Submit this
   build in Part 3.
   ```
   cd ~/Developer/NewsAggregator && git checkout claude/relaxed-edison-cqn24r && git pull --autostash && cd kens-sushi-app && npm install && npm run release && perl -pi -e 's/(CURRENT_PROJECT_VERSION = )(\d+);/$1.($2+1).";"/e' ios/App/App.xcodeproj/project.pbxproj && echo "Build number: $(grep -m1 -o 'CURRENT_PROJECT_VERSION = [0-9]*' ios/App/App.xcodeproj/project.pbxproj | grep -o '[0-9]*$')" && npx cap open ios
   ```

---

## Part 3. App Store Connect

### 3.1 App Information (left column, under General)
| Field | Enter |
|---|---|
| Name | `Ken's Sushi` |
| Subtitle | `Match tiles. Feed the counter.` |
| Category | Primary: **Games**, with the subcategories **Puzzle** and **Casual**. Leave Secondary empty. |
| Content Rights | "Yes, it contains, shows or accesses third-party content", then tick that you have the rights. (The fonts are SIL Open Font License and the music samples are CC0; both allow this.) |
| Age Rating | See 3.2 |

### 3.2 Age Rating (App Information › Age Rating › Edit)
- **Advertising:** Yes.
- **Everything else: None or No.** That includes in-app controls, web access, user-generated content, messaging
  and chat, violence, horror, profanity, alcohol, tobacco or drugs, sexual content, medical, gambling and
  contests. (The "sake" in the game is salmon, 鮭, not the drink. The weekly leagues have no prizes.)
- Expected result: **4+**. If Apple shows 9+, that's fine too.

### 3.3 Pricing and Availability
- Price: **Free** (USD 0.00).
- Availability: all countries or regions **except China mainland**. China needs a government game licence
  number for every game.
- **EU Digital Services Act:** App Store Connect asks whether you're a trader. Ken's Sushi sells in-app
  purchases, so choose **trader**. The EU App Store then shows your name, address, phone and email; use
  `support@kenssushi.com` as the email. You can't sell in the EU until this is answered and verified.

### 3.4 App Privacy
**Privacy Policy URL:** `https://kenssushi.com/privacy/`

"Do you or your third-party partners collect data from this app?" **Yes**. Then select these data types:

| Data type | Purposes | Linked to the user? | Used for tracking? | Who collects it |
|---|---|---|---|---|
| Identifiers › **User ID** | App Functionality | Yes | No | Firebase (player ID for rankings) and RevenueCat (app user ID) |
| Identifiers › **Device ID** | Third-Party Advertising, Analytics | No | **Yes** | Google AdMob (the IDFA, only if the player allows tracking) |
| Purchases › **Purchase History** | App Functionality | Yes | No | RevenueCat |
| User Content › **Gameplay Content** | App Functionality | Yes | No | Rankings: chef name, scores, league |
| Location › **Coarse Location** | Third-Party Advertising, Analytics | No | **Yes** | Google AdMob (from the IP address) |
| Usage Data › **Product Interaction** | Third-Party Advertising, Analytics | No | **Yes** | Google AdMob |
| Usage Data › **Advertising Data** | Third-Party Advertising, Analytics | No | **Yes** | Google AdMob |
| Diagnostics › **Performance Data** and **Other Diagnostic Data** | Analytics | No | No | Google AdMob |

Don't select contact info, health, financial info, precise location, contacts, photos, audio, browsing or search
history, sensitive info, or crash data. The app collects none of them. Then press **Publish** (top right of
the App Privacy page). Saved but unpublished answers don't count.

The **Used for tracking? Yes** rows matter: the build asks Apple's tracking permission
(`NSUserTrackingUsageDescription`) for AdMob, and App Store Connect refuses to add the version for review
unless at least one data type says it's used for tracking.

### 3.5 The version page (iOS App › 1.0 Prepare for Submission)
**Previews and Screenshots**
Apple needs two iPhone sizes and, because the app runs on iPad, one iPad size. Each slot only takes its own size
("dimensions are invalid" means the wrong folder for that slot):
- **The required slot (6.3" display, iPhone 17 Pro size):** the 7 screenshots from `screenshots-6.3in`, in
  order (1 to 7).
- **iPhone 6.9" Display (Pro Max size):** `app-preview.mp4` first, then the 7 screenshots from
  `screenshots-6.9in`, in order. Under "Set poster frame", pick a frame with the full board.
- **iPad 13" Display:** the 7 screenshots from `screenshots-ipad-13in`, in order. App Store Connect uses them for
  the smaller iPads too. They show the iPad layout, with the board on the left and the side column on the right.
  An iPad preview video is optional.
- App Review also tries the app on an iPad, so it's worth a quick play on one first if you can (see 1.2).

**Product Page Information (Header and Search Results)**
New in iOS 27: a wide picture at the top of the product page and on the app's search result. They're optional
(without one, search shows the screenshots and preview), but they're the first thing people see.
Both pictures share the look of the screenshots and the Instagram set: pastel waves, a sunburst, and the game's
drawings as white-edged stickers.
- **Header** tab: **Upload** (or drag) `creative-asset-5244x2950.png`. It has no lettering: Ken raises his knife in
  a cream circle with a red ring, with a tuna, an octopus, a sea bream and a shrimp at its edge. Behind him is a
  sunburst in the screenshots' pastel colours, which fills the wider crops.
- **Search Results** tab: **Upload** `search-results-3840x2560.png`. It's on the yellow of the first screenshot,
  with white sunburst rays. Ken raises his knife in a cream circle on the left. On the right are the red KEN'S SUSHI
  pill, "Match tiles. Serve sushi." in the screenshots' dark serif, and a glowing pair of tuna tiles with a dotted
  arrow to the tuna plate. It doesn't repeat the subtitle, which search shows under it anyway.
- Press **Preview** to check the crops. Ken, the lettering, the pair and the plate sit inside Apple's safe area,
  so every device shows them. Outside it there's only the sunburst, so the wider crops simply show more of it.

**Promotional Text**
```
Upgrade your station through five levels, from lanterns to noren to Katsu’s cushion. A cozy new soundtrack, and a new seasonal fish about every three weeks.
```

**Description**
```
Chef Ken's conveyor-belt sushi bar in Ise-Shima is open, and the counter is filling up.

Match pairs of fish tiles to make sushi. Every pair you clear becomes a plate on the belt. Serve each customer the fish they ordered before their patience runs out, and keep your streak going for bigger takings.

EASY TO START, HARD TO MASTER
• Your first service is a sure win while Ken shows you the ropes.
• Then it's about reading the board: make what's ordered, dig toward buried fish, and keep a space free on the prep counter.
• Rush hours and omakase orders keep every service different.
• Four ranks from Minarai apprentice to Taishō master, with master levels past level 30.

SOMETHING NEW EVERY DAY
• Today's catch: Captain Kasumi brings a new fish in every morning, and its plates sell for more.
• A new seasonal fish about every three weeks. Serve one while it lasts and it stays in your fish book for good. Which one arrives next is a surprise.

COMPETE EVERY WEEK
• Six weekly leagues, from Iwashi to Ōtoro. Finish in the top 20% to move up.
• Challenge a friend with a picture of your best service.

COLLECT EVERY FISH
• 18 fish in Ken's fish book, each with where it lives and how it's served, plus every seasonal fish you serve in time.
• Find the golden catch. Its plates sell for three times the price.

STATION IMPROVEMENTS
• Everything you earn also goes into the till. Spend it on a faster belt, a sharper knife and better seating.
• Every improvement has five levels, and every level changes how your counter looks, from red lacquer to gold to hinoki.
• Collect five kinds of lantern, dress the noren, and fill the cushion beside Ken with ever finer fish until Katsu claims it: the top prize.
• Today's catch shows what's in season now and when the next seasonal fish arrives.

HELP WHEN YOU NEED IT
• Pour tea for a customer in a hurry, use wasabi to pull a buried fish up and serve it, or ask Ken for a hint.

A COZY SOUNDTRACK
• A relaxed tune played on real marimba, vibraphone and piano, nearly three minutes long before it repeats.
• One tap turns the music off and keeps the sound effects.

Ken's Sushi is free to play, with optional in-app purchases and ads. Ken's Club ($2.99 a month) removes ads and adds a third cup of tea every service, 20% more patient customers, 2 wasabi every day and a gold 鮨 crest beside your name in the rankings.

Terms of Use: https://kenssushi.com/terms/
Privacy Policy: https://kenssushi.com/privacy/
```

**Keywords**
```
kaiten,mahjong,tile,match,puzzle,cooking,restaurant,japanese,fish,chef,conveyor,solitaire,cozy
```

| Field | Enter |
|---|---|
| Support URL | `https://kenssushi.com/support/` |
| Marketing URL | `https://kenssushi.com` (AdMob reads app-ads.txt from here) |
| Version | The same as **Version** in Xcode › App target › General (build 2 was `1.1`). They must match, or the build can't be picked. |
| Copyright | `2026 Ken’s Sushi Game` |
| Routing App Coverage File | leave empty |

**Build:** "Add Build", then pick the release build from Part 2. If asked about encryption: "None of the algorithms mentioned above". The app already declares this.

**In-App Purchases and Subscriptions:** tap **Select In-App Purchases or Subscriptions** and tick all 8. First
in-app purchases can only be reviewed together with an app version, so this step matters.

**Game Center:** off. Scroll to the **Game Center** section near the bottom of the version page and make sure
its checkbox is **unticked**, then **Save**. The app doesn't use Game Center (rankings and leagues run on
Firebase), so the build has no Game Center key.

**App Review Information**
- Sign-in required: **No**.
- Contact: your name, phone and email (only Apple sees these).
- Notes:
```
Ken's Sushi is a tile-matching puzzle game. No account or sign-in is needed.

IN-APP PURCHASES: tap Shop (top right of the main screen).
- Ken's Club (kens_club_monthly) is the auto-renewing monthly subscription at the top of the shop. It removes ads and adds in-game perks. The price, renewal terms and links to the Terms of Use and Privacy Policy are shown on the card.
- Consumables: 5 wasabi (wasabi_5), 10 hints (hints_10) and four yen packs for station improvements (yen_40k, yen_250k, yen_600k, yen_1500k).
- Ken's starter pack (starter_pack) is a one-time offer. It appears in the shop, and on a one-time sheet, once the player reaches level 5.
- "Restore purchases" is at the bottom of the shop.
- Every purchase opens Apple's payment sheet, and the item is added only after it is confirmed. The one exception: if the Apple Account already has an active Ken's Club subscription (for example from an earlier review), tapping Join says it is already active and nothing is charged.
- If a payment finishes later (Ask to Buy is approved, or the connection dropped after paying), the item is added when the payment is confirmed, with the message "your earlier purchase has arrived".

ADS: Google AdMob. Rewarded ads are optional (Shop > Watch a short ad), and an occasional ad plays between levels. Ken's Club members see no ads. Apple's App Tracking Transparency prompt is shown before any ad is requested; in the EEA and UK, Google's consent form appears first, and the shop then offers "Ad privacy choices".

RANKINGS: players are signed in anonymously and get a preset chef name such as "Hana 42". There is no free text, chat or user-generated content.

NOTIFICATIONS: optional local reminders, asked for after the player has finished two services.

Support: support@kenssushi.com
```

**Version Release:** "Manually release this version". You then choose the day it goes live after approval.

### 3.5b Japanese listing (optional, recommended)
The app is in Japanese too, so the Japanese App Store can show a Japanese page. Without one, Japanese players see
the English page.
1. **App Information:** at the top right, open the language menu (it shows **English (U.S.)**), choose
   **Add Language › Japanese**, then fill in Name and Subtitle below and **Save**.
2. **1.0 Prepare for Submission:** switch the same menu to **Japanese** and fill in Promotional Text,
   Description and Keywords below.
3. Still in Japanese, under **Previews and Screenshots**, upload the Japanese screenshots, 1 to 7 in order, into
   the same three slots as in English:
   - the required 6.3" iPhone slot: `ja/screenshots-6.3in`
   - iPhone 6.9" Display: `ja/screenshots-6.9in`
   - iPad 13" Display: `ja/screenshots-ipad-13in`

   They show the game in Japanese, with Japanese captions (the English ones, translated). Leave the App Preview
   out on the Japanese page: the video shows the game in English. **Save**.

The captions on the Japanese screenshots, for a native speaker's check:

| | English | Japanese headline | Japanese line under it |
|---|---|---|---|
| 1 | Match tiles. Serve sushi. | 牌をそろえて、お寿司を握ろう | そろえたペアは、お皿になってレーンを回ります。 |
| 2 | Take on the omakase | おまかせに挑戦 | 時間内に3皿そろえれば、大きなボーナス。 |
| 3 | Earn three stars | 星3つを目指そう | お客さん全員に出せたら、ケンも包丁を掲げて大喜び。 |
| 4 | Upgrade your station | お店を改装しよう | 改装はそれぞれ5段階で、見た目も変わります。最高の賞品はカツの座布団。 |
| 5 | Climb six weekly leagues | 6つの週間リーグを勝ち上がろう | イワシから大トロまで。毎週日曜、上位20%が昇格します。 |
| 6 | A new catch every morning | 毎朝、新しい水揚げ | 約3週間ごとに、新しい旬の魚も登場します。 |
| 7 | Collect every fish | すべての魚を集めよう | 日本近海の魚18種と、旬のあいだだけ出会える旬の魚4種。 |

| Field | Enter |
|---|---|
| Name | `ケンズ寿司 Ken's Sushi` |
| Subtitle | `牌をそろえて、お寿司を握ろう` |

**Promotional Text**
```
お店の改装は5段階。ちょうちん、のれん、そしてカツの座布団まで。くつろげる新しいBGMと、約3週間ごとに新しい旬の魚が登場します。
```

**Description**
```
伊勢志摩にあるケン大将の回転寿司屋が開店しました。カウンターはもうお客さんでいっぱいです。

同じ魚の牌を2枚そろえると、お寿司が握れます。そろえたペアはお皿になってレーンを回ります。待ちくたびれる前に、お客さんが注文した魚を出しましょう。注文どおりのお皿を続けて出せば、売上もどんどん上がります。

はじめやすく、奥が深い
・最初の営業は、ケンが手ほどきしてくれるので必ず成功します。
・その先は盤面を読む力が勝負。注文されたものを作り、埋もれた魚へ掘り進み、仕込み台に1枠空けておきましょう。
・混雑タイムやおまかせの注文で、毎回の営業が変わります。
・見習いから大将まで4つのランク。レベル30を超えると達人レベルが続きます。

毎日なにかが新しい
・本日の水揚げ：カスミ船長が毎朝新しい魚を届けてくれて、そのお皿は高く売れます。
・約3週間ごとに新しい旬の魚が登場。旬のうちに出せば、魚図鑑にずっと残ります。次に何が来るかはお楽しみ。

毎週のリーグで競う
・イワシから大トロまで、6つの週間リーグ。上位20%で昇格です。
・最高の営業を画像にして、友だちに挑戦しましょう。

すべての魚を集めよう
・ケンの魚図鑑には18種の魚。すみかや食べ方がわかります。旬の魚も、間に合えば仲間入り。
・金の魚を見つけたら大チャンス。そのお皿は3倍の値段で売れます。

お店の改装
・稼いだお金はレジにも貯まります。速いレーン、よく切れる包丁、座り心地のいい席に使いましょう。
・改装はそれぞれ5段階。レベルごとに、朱塗りから金、檜へとカウンターの見た目が変わります。
・5種類のちょうちんを集め、のれんを飾り、ケンの隣の座布団をどんどん上等な魚で飾っていくと、最後はカツが座ります。それが最高の賞品です。

困ったときの助っ人
・急いでいるお客さんにはお茶を。埋もれた魚はわさびで引き出して出せます。ケンにヒントを聞くこともできます。

くつろげるサウンドトラック
・本物のマリンバ、ビブラフォン、ピアノで演奏した、約3分間くり返さないゆったりした曲。
・ワンタップで音楽だけをオフにして、効果音は残せます。

ケンズ寿司は基本プレイ無料で、アプリ内課金と広告があります。ケンズクラブ（月額）に入ると広告がなくなり、毎回の営業でお茶が3杯に、お客さんの待ち時間が20%長く、毎日わさび2つ、ランキングの名前の横に金の「鮨」の紋がつきます。

利用規約：https://kenssushi.com/terms/
プライバシーポリシー：https://kenssushi.com/privacy/
```

**Keywords**
```
回転寿司,麻雀,牌,パズル,マッチ,料理,レストラン,寿司,魚,板前,上海,ソリティア,癒し,脳トレ,ゲーム,カジュアル
```

**In-app purchase names (optional):** in **Monetization › In-App Purchases** (and **Subscriptions** for Ken's
Club), open each product, then **App Store Localization › Add › Japanese**:

| Product | Display Name | Description |
|---|---|---|
| kens_club_monthly | `ケンズクラブ` | `広告なし、お茶3杯目、毎日わさび2つ` |
| wasabi_5 | `わさび5つ` | `埋もれた魚を引き出して出せます` |
| hints_10 | `ヒント10回` | `お客さんに出せるペアに印をつけます` |
| yen_40k | `改装用 ¥40,000` | `お店の改装に使える円` |
| yen_250k | `改装用 ¥250,000` | `お店の改装に使える円` |
| yen_600k | `改装用 ¥600,000` | `お店の改装に使える円` |
| yen_1500k | `改装用 ¥1,500,000` | `お店の改装に使える円` |
| starter_pack | `ケンのスターターパック` | `わさび10、ヒント10、ケンズクラブ3日分` |

### 3.6 Submit
Press **Add for Review**, then **Submit to App Review**. Review usually takes 1–2 days, and Apple emails you
either way. If Apple sends questions or a rejection, paste the message to Claude.

---

## Part 4. Launch day (after approval)
1. **App Store Connect:** press **Release This Version**. The app appears on the App Store within a few hours.
2. **AdMob › Apps › Ken's Sushi (iOS) › App settings › Add app store details:** search for Ken's Sushi and link
   it. AdMob then checks `kenssushi.com/app-ads.txt` (already published) and starts serving full ads.
3. **kenssushi.com:** Claude swaps "Coming soon" for an App Store button.
4. **Google Play:** follows once Google's review clears.

## If "Unable to Add for Review" appears

| Message | Fix (no new build needed) |
|---|---|
| "You must add the com.apple.developer.game-center key in Xcode." | Version page › **Game Center** section › untick the checkbox › **Save**. Also check **Features › Game Center** has no leaderboards or achievements you made by mistake. |
| "Your app contains NSUserTrackingUsageDescription… update your App Privacy response…" | **App Privacy** › **Edit** next to Data Types › make sure **Device ID**, **Coarse Location**, **Product Interaction** and **Advertising Data** are selected › for each, answer **Yes** to "used for tracking" › **Save** › **Publish**. See 3.4. |
