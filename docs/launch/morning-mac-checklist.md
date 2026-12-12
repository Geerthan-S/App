# Morning checklist: Mac builds and console steps

Branch `overnight-cloud` has all the overnight work. Nothing was deployed or submitted.
Package / bundle ID: `com.geerthan.healthcareworkforce`. Firebase project: `doctor-c7c29`.

## 1. Get the code (5 min)

```sh
cd "Health Force"            # your local clone of Geerthan-S/App
git fetch origin
git checkout overnight-cloud
git pull
flutter pub get
flutter test                 # expect 33 passed, 2 skipped
```

## 2. Android build (15 min)

1. `flutter doctor` and fix anything red under Android (Android Studio, SDK, licences: `flutter doctor --android-licenses`).
2. Release signing needs an upload key. If you don't have one yet:
   ```sh
   keytool -genkey -v -keystore ~/mediac-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```
   Then create `android/key.properties` (never commit it, it is in `.gitignore`):
   ```
   storePassword=...
   keyPassword=...
   keyAlias=upload
   storeFile=/Users/<you>/mediac-upload.jks
   ```
   Back up the `.jks` and passwords somewhere safe. Losing them means you can't update the app.
3. Try it on a phone first: `flutter run --release`.
4. Build the store bundle: `flutter build appbundle --release`. Output: `build/app/outputs/bundle/release/app-release.aab`.
5. Get the SHA-1 for step 5c below: `keytool -list -v -keystore ~/mediac-upload.jks -alias upload` (and later the Play App Signing SHA-1 from Play Console > Setup > App integrity).

## 3. iOS build (1 to 2 hours, mostly Xcode download)

1. Install Xcode from the Mac App Store, open it once, then:
   ```sh
   sudo xcode-select -s /Applications/Xcode.app
   xcodebuild -runFirstLaunch
   brew install cocoapods
   ```
2. `cd ios && pod install && cd ..`
3. Simulator check: `open -a Simulator`, then `flutter run`.
4. Signing needs an Apple Developer account (see `ios-setup.md`: a medical app should be published by an organization, which needs a D-U-N-S number). Once you have it: open `ios/Runner.xcworkspace` in Xcode > Runner target > Signing & Capabilities > pick your Team.
5. `flutter build ipa --release`, then upload with the Transporter app or Xcode Organizer. Don't submit for review until the legal pages are filled in (step 6).

## 4. Admin panel look

The cloud machine couldn't open a browser, so the restyled admin panel has not been seen yet. Open `admin/index.html` through your usual local server (or `firebase emulators:start --only hosting`) and check the sign-in screen, sidebar and dashboard. Tell me anything that looks off.

To approve doctors, see `admin-approve-doctor.md` in this folder.

## 5. Console steps (only you can do these)

Do them in this order, and deploy functions only after each switch is ready.

### a. App Check

1. Firebase console > App Check > Apps.
2. Android app: register with **Play Integrity** (needs the app linked in Play Console, plus the SHA-256 of your signing key).
3. iOS app: register with **App Attest** (and **DeviceCheck** as fallback; needs the Apple Team ID).
4. Debug tokens: run a debug build, copy the debug token it prints in the log, and add it under App Check > Apps > (app) > Manage debug tokens. Do this for each test phone.
5. Watch App Check > APIs > Cloud Functions / Firestore / Storage metrics for a day: verified requests should be close to 100%.
6. Then set `ENFORCE_APP_CHECK=true` in `functions/.env.doctor-c7c29` and deploy functions. Only after that, click **Enforce** for Firestore and Storage in the console.

### b. Two-step sign-in for admin staff

1. Google Cloud console > Identity Platform (upgrade from Firebase Auth if asked; free tier covers this).
2. Identity Platform > MFA > enable **TOTP** (authenticator app). Leave SMS off.
3. Each admin/verifier signs in to the admin panel; it now shows the "Turn on two-step" screen. They scan the QR with Google Authenticator and enter the code.
4. When every staff account is enrolled, set `REQUIRE_STAFF_MFA=true` in `functions/.env.doctor-c7c29` and deploy functions.

### c. Lock the API keys

The Firebase API keys in the repo are normal to ship, but restrict them so nobody else can use them.

1. Google Cloud console > APIs & Services > Credentials, project `doctor-c7c29`.
2. Android key: Application restriction **Android apps**, package `com.geerthan.healthcareworkforce` + your upload SHA-1 + the Play App Signing SHA-1.
3. iOS key: **iOS apps**, bundle ID `com.geerthan.healthcareworkforce`.
4. Browser key (admin panel): **Websites**, add your admin domain(s), e.g. `https://doctor-c7c29.web.app/*` and `https://doctor-c7c29.firebaseapp.com/*`.
5. For each key, API restrictions: limit to the Firebase APIs it uses (Identity Toolkit, Token Service, Firestore, Firebase Storage, Cloud Functions, FCM, Firebase Installations, App Check).
6. Re-test sign-in on Android, iOS and the admin panel after saving.

## 6. Still open before store submission

- Legal pages: fill the `{{FILL}}` gaps (company name, Grievance Officer, data retention).
- UPI / booking fee details: later, as you said.
- Store listing text, screenshots and the 1024 px icon master (iOS upscales from 512 today).
