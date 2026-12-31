# DMK Mart B2B — Upload Key Reset Guide (Play Console)

## Background

The DMK Mart B2B app (`com.dmkmart.b2b`) is enrolled in **Google Play App Signing**.
Google holds the app signing key; we sign every upload with our **upload key**.

- Original upload key (from the first-ever upload): SHA1 `3C:CD:9F:BF:47:28:7E:C6:0A:3E:01:84:8C:FA:CD:A6:20:AD:30:89` — **lost** (not in this repo, was never committed).
- New upload key (this repo): SHA1 `27:BA:BC:DC:E2:C5:D1:40:E1:BD:2C:02:AC:70:E4:0C:37:90:34:43`
  - Keystore: `mobile/android/app/dmkmart-release.keystore`
  - Alias: `dmkmart`
  - Credentials: `mobile/android/keystore.properties`
  - Certificate exported: `play-store-assets/upload_certificate.pem` (PEM) and `dmkmart_new_upload_cert.der` (DER)
- Built release awaiting upload: `releases/dmkmart-1.0.3-vc5.aab` (versionCode 5, versionName 1.0.3), signed with the new key.

Because the first upload key was lost, Play Console rejects any new AAB with
"Your Android App Bundle is signed with the wrong key". The fix is a one-time
**upload key reset**: Google replaces the upload key with our new key.

## Step-by-step (do this in Play Console)

1. Play Console → **DMK Mart - Wholesale B2B App** → **Setup → App signing**.
2. Find the **Request upload key reset** option and click it.
3. Reason: select **"I lost my upload key"**.
4. When asked for the new key certificate, upload this file:

   **`upload_certificate.pem`** (in this folder / in the `play-store-assets` folder of the repo).

   It was generated with:
   ```
   keytool -export -rfc -keystore mobile/android/app/dmkmart-release.keystore \
     -alias dmkmart -file upload_certificate.pem
   ```
5. Submit the request. Google reviews and approves it — typically within
   **24–48 hours** (you get an email; status also updates on the App signing page).
6. After approval, the upload key becomes SHA1 `27:BA:BC:...` (our new key).

## After approval — release the update

1. Take the ready bundle: **`releases/dmkmart-1.0.3-vc5.aab`**
2. Play Console → **Production → Create new release** (or the testing track you use).
3. Upload the AAB — it is signed with the new key, so it is now accepted.
4. Fill "What's new" (see PLAY-LISTING.md), add the 10 screenshots, feature
   graphic, icon and listing text from this folder.
5. Review and roll out.

## Important — never lose this key again

The keystore `mobile/android/app/dmkmart-release.keystore` + its password
(`mobile/android/keystore.properties`) are the app's identity for uploads now.
If both are lost, another reset (24–48 h) is needed. They are committed to this
private repo on purpose so they can always be recovered. Keep a second backup
(personal drive / password manager) of:
- `dmkmart-release.keystore`
- keystore.properties (storePassword / keyPassword / alias)
