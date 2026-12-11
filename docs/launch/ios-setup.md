# meDiAC iOS setup

Branch `ios-target`, cut from `4654a8d`. Nothing was built, signed, uploaded, deployed or submitted.

## What was done

| Area | Change |
|---|---|
| Project | `flutter create --platforms=ios`. Bundle ID `com.geerthan.healthcareworkforce` (app; `.RunnerTests` for the test target), display name `meDiAC`, deployment target iOS 15.0 in the Xcode project and in `ios/Podfile`. Flutter 3.50 uses Swift Package Manager by default; `flutter_secure_storage`, `open_filex` and `path_provider_foundation` still need CocoaPods, so the Podfile (Flutter's own template, `platform :ios, '15.0'`) and the `Pods-Runner` xcconfig includes are added. |
| Firebase | iOS app registered in `doctor-c7c29`: **`1:415742364224:ios:199de280973a5690132da5`** ("meDiAC iOS"). `ios/Runner/GoogleService-Info.plist` added to the Runner target. `lib/firebase_options.dart` now has an `ios` entry (with `iosClientId`, `iosBundleId`) and throws `UnsupportedError` on any platform without options, instead of silently using the Android options. |
| App Check | `lib/main.dart`: `appleProvider` is `AppleProvider.debug` in debug builds and `AppleProvider.appAttestWithDeviceCheckFallback` in release. |
| Entitlements | `ios/Runner/Runner.entitlements`: `aps-environment` (`development`; Xcode switches it to `production` when exporting for the App Store) and `com.apple.developer.devicecheck.appattest-environment = production`. Set as `CODE_SIGN_ENTITLEMENTS` for Debug, Release and Profile. |
| Info.plist | Purpose strings for camera (QR check-in, document photos), location when in use (check-in at the hospital, sent to meDiAC and the hospital), photo library (documents, profile photo, chat images) and microphone (chat voice notes; the `record` plugin is linked even though voice notes are behind `channels_media_enabled`). `UIBackgroundModes = remote-notification`. `LSApplicationQueriesSchemes`: `upi, tez, phonepe, paytmmp, credpay, bhim`. `CFBundleURLTypes` with the `REVERSED_CLIENT_ID` and the encoded app ID (phone-auth reCAPTCHA fallback). `ITSAppUsesNonExemptEncryption = false` (HTTPS only). No background location: SOS tracking is off in v1. |
| Login (Guideline 4.8) | `login_screen.dart` hides the Google button and the "OR" divider on iOS (`defaultTargetPlatform`), so iOS is phone OTP only. Android is unchanged. To offer Google on iOS later, add Sign in with Apple first (see the store compliance guide, 5.4). |
| Privacy manifest | `ios/Runner/PrivacyInfo.xcprivacy` in the Runner target: no tracking, no tracking domains. Collected (all not used for tracking, purpose App Functionality): phone number, name, email, precise location, photos, other user content (documents, reviews), messages (chat), purchase history (booking fees), user ID, device ID (push token, App Check), crash data and performance data (not linked). Required-reason APIs: UserDefaults `CA92.1`, file timestamp `C617.1`. Plugins ship their own manifests. |
| Icon and launch | `AppIcon` set generated with `sips` from `assets/brand/play_store_icon_512.png` (RGB, no alpha; the 1024 marketing icon is upscaled from 512, so replace it with a 1024 master when one exists). Launch screen left as Flutter's plain white, matching Android. |
| Release gate | `app_release_gate.dart` already picks `minimumVersion.ios` on iOS. `updateUrl` holds the Play Store link, so iOS now reads `updateUrls.ios` and never falls back to the Play link; Android reads `updateUrls.android` first, then `updateUrl` as before. |

The release gate is driven by the Firestore document `appVersions/current`, not Remote Config. Before the
first iOS release, set in that document: `minimumVersion.ios` (for example `"1.0.0"`) and
`updateUrls.ios` (the App Store link, `https://apps.apple.com/app/id<APP_STORE_ID>`). Leaving
`minimumVersion.ios` unset means iOS is never forced to update. The admin portal's Master Config does not
edit `updateUrls` yet; set it in the Firebase console.

## Not verified (no Xcode on this machine)

Nothing below has run: `pod install`, an Xcode build, signing, the simulator, a device run, push delivery,
App Attest, the phone-auth reCAPTCHA redirect, the Razorpay iOS checkout, the UPI app handoff, the
privacy manifest aggregation report, and the icon in the asset catalogue compiler. `flutter analyze`
(no new issues) and `flutter test` (32 passing) were run.

## What you need to do, in order

1. **Install Xcode** (latest from the App Store; App Store uploads need the iOS 26 SDK today, iOS 27 SDK
   from April 2027), then `sudo xcode-select -s /Applications/Xcode.app` and `xcodebuild -runFirstLaunch`.
   Install **CocoaPods** (`brew install cocoapods`).
2. **Apple Developer Program as an organization.** Needs a D-U-N-S number for the legal entity
   (free, can take up to two weeks), then enrolment and identity checks (two to six weeks). A medical or
   regulated app must be published by an organization (Guideline 5.1.1(ix)).
3. **Create the App ID** `com.geerthan.healthcareworkforce` in Certificates, Identifiers & Profiles, with
   capabilities **Push Notifications** and **App Attest**. Add **Sign in with Apple** only if you will
   bring Google sign-in back on iOS.
4. **APNs key for Firebase Cloud Messaging.** Create an APNs auth key (.p8) under Keys, then upload it in
   Firebase console > Project settings > Cloud Messaging > Apple app configuration, with the Key ID and
   Team ID.
5. **Firebase App Check.** Firebase console > App Check > Apps > meDiAC iOS: register **App Attest**
   (and **DeviceCheck** for the fallback; DeviceCheck needs its own .p8 key and Team ID). For debug builds,
   copy the debug token printed in the Xcode console into App Check > Manage debug tokens.
6. **Phone auth on iOS.** Firebase phone auth uses silent APNs pushes; with step 4 done it works on a
   real device. The reCAPTCHA fallback uses the URL schemes already in Info.plist.
7. **Build.** `flutter pub get`, `cd ios && pod install`, open `ios/Runner.xcworkspace`, set the Team under
   Signing & Capabilities (check Push Notifications and App Attest appear, matching the entitlements file),
   then `flutter run --release` on a real iPhone. Check: OTP login, QR check-in (camera prompt text),
   location prompt text, document upload, a push notification, Razorpay / UPI handoff, the update gate.
8. **TestFlight.** `flutter build ipa`, upload with Xcode Organizer or Transporter, answer export
   compliance (already declared exempt), test internally.
9. **App Store Connect.**
   - Privacy labels matching `PrivacyInfo.xcprivacy` and the Play Data Safety form (store compliance guide,
     section 2 check 2). No tracking.
   - Age rating questionnaire (2026 version); answer the social media / user-generated content questions
     (chat and channels count).
   - Primary category **Business** (keep clear of Medical claims).
   - Review notes: a **demo phone number with a fixed OTP** (Firebase console > Authentication > Sign-in
     method > Phone > test phone numbers), with sample data, valid for at least two weeks, against the
     production backend. Say that booking fees pay for a real-world service, so Razorpay/UPI is used,
     not in-app purchase (Guideline 3.1.3(e)). Describe every feature behind a Remote Config flag.
   - Screenshots at **6.9 inch** (1320 x 2868 or 1290 x 2796) and 13 inch iPad if iPad stays enabled
     (the project currently allows iPad; set `TARGETED_DEVICE_FAMILY = 1` to ship iPhone only).
   - Privacy policy URL, support URL, account deletion in the app.
10. In Firestore `appVersions/current`, set `minimumVersion.ios` and `updateUrls.ios` once the App Store
    ID is known.
