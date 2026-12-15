# DMK Mart mobile apps — 4 apps, one brand

| App | What it is | Bundle id / package | Portal |
|---|---|---|---|
| **DMK Mart B2B** (`mobile/`) | The customer shopping app — native screens, **no webview** | `com.dmkmart.customer` | talks to the same API as the website |
| **DMK Mart Admin** (`staff/admin/`) | Staff webview shell → admin panel | `com.dmkmart.admin` | `/admin` |
| **DMK Mart Salesteam** (`staff/salesteam/`) | Staff webview shell → sales team portal | `com.dmkmart.salesteam` | `/salesteam` |
| **DMK Mart Warehouse** (`staff/warehouse/`) | Staff webview shell → warehouse manager | `com.dmkmart.warehouse` | `/warehouse` |

All four run React Native 0.88.1, share the DMK yellow/black look, start with a
blinking-logo intro splash, and draw a solid BLACK strip behind the phone's
status bar so time/signal/battery never blend into app screens.

## The customer app — what it does

1. **Name & logo** — "DMK Mart B2B" everywhere (Android `app_name`, iOS display
   name, login screen, intro); the DMK logo icon is unchanged.
2. **4-second intro** — the logo blinks on black for exactly 4s, fades, then
   the app flows on.
3. **Homepage = the website's home, mobile-shaped (native, no webview)** —
   hero sliders, shop-by-category grid, top brands, Ready to Dispatch +
   Featured product sections, search.
4. **Bottom tabs** — `Dispatch | Companies | HOME (raised yellow circle) | Cart | My Account`.
   Orders open from My Account.
5. **First-time login → godown choice** — every active godown is shown as a
   tappable card; the choice decides which products and prices the whole app
   shows (tap the godown chip on home to change it later).
6. **Product card = the website card** — Deal/Hot/Top pills, % OFF badge,
   in-stock glow, company, name, pack size, headline price + MRP strike,
   pickup/delivery rate rows (respecting the rates the admin hid for the
   buyer), "Pricing on request" when both are hidden.
7. **Manual quantity** — type the exact number (e.g. 72) on every card, in
   product detail and in the cart; add as Piece or Pack.
8. **Black status-bar strip** — the system top bar sits on solid black on both
   platforms (incl. Android edge-to-edge and iPhone notches).
9. **Cart: no delivery charges** — exactly one **Total Amount** (owner rule,
   same as the web cart). No delivery-fee row, no breakdown; the note explains
   the final estimate comes per pickup/delivery selection.
10. **Cart = the web cart drawer** — Pickup/Delivery mode cards, line rows with
    manual quantity + steppers + remove, the estimate note, one Total Amount.

Staff apps show the same portal as the browser, wrapped in the branded shell
(splash, black top bar, Android back handling, offline retry) — owner approved
webview for these three.

## Building Android (APK / AAB)

Needs Android Studio once (installs the SDK), then per app:

```bash
cd mobile   # or staff/admin, staff/salesteam, staff/warehouse
npm install
npx react-native run-android            # dev build on a plugged-in phone
# release:
cd android && ./gradlew bundleRelease   # → app/build/outputs/bundle/release/*.aab (Play Store)
cd android && ./gradlew assembleRelease # → app/build/outputs/apk/release/*.apk (direct share)
```

The customer app signs releases with the DMK release keystore
(`mobile/android/keystore.properties`, kept out of git — same key as before).
Staff apps sign with the standard debug key until they get their own.

## Building iOS

Needs a Mac (or Apple CI such as EAS Build / Codemagic):

```bash
cd mobile   # or the staff app
npm install
cd ios && pod install && cd ..
npx react-native run-ios          # simulator
# or open ios/*.xcworkspace in Xcode → Product → Archive
```

The `ios/` folders are full Xcode projects (bundle ids `com.dmkmart.customer`,
`com.dmkmart.admin`, `com.dmkmart.salesteam`, `com.dmkmart.warehouse`, display
names "DMK Mart B2B" / "DMK Mart Admin" / "DMK Mart Salesteam" / "DMK Mart
Warehouse") with the DMK logo already set as the app icon.

## Verified in CI-style checks

- `tsc --noEmit` clean on all four apps
- jest pricing-rule tests (7/7) in the customer app
- `/api/companies` (new public endpoint powering Browse Companies) tested
  against a live database: returns companies A→Z with counts
