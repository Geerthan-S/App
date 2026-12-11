# meDiAC Store Compliance Guide (Google Play + Apple App Store)

> **Binding rule for this repo.** Every change (new feature, new SDK, new permission, new data field, new payment path, new screen, new listing text) must be checked against this guide **before** it is merged. If a change breaks a rule here, it is a release blocker, the same as a failing test.

| | |
|---|---|
| Source | [mjmirza/app-store-compliance](https://github.com/mjmirza/app-store-compliance), v2.5.7, commit `ad37ccf` |
| Copied on | 2026-12-11 |
| Licence | OpenRoots Agent License 2.3. Free for individuals and companies under USD 20M revenue. See `reference/LICENSE` and `reference/NOTICE` |
| Full source material | [`reference/`](reference/), the upstream docs, rules, data, and templates copied as-is |
| App | meDiAC, Flutter Android, `com.geerthan.healthcareworkforce`, Firebase backend, admin web portal |
| Store targets | Google Play now. Apple App Store later (the Apple sections apply the day an `ios/` folder appears) |

Rule IDs such as `GOOGLE-DATASAFETY-MISMATCH` come from `reference/data/rejection-patterns.json`. Search that file, or `reference/references/rules/*.md`, for the full trigger, fix, and detection command for any rule.

Dates below are as stated in the upstream repo at the commit above. Store policy changes often. Re-check a date against its cited source before you rely on it for a release decision.

---

## Contents

1. [How to use this guide](#1-how-to-use-this-guide)
2. [The two checks that stop most rejections](#2-the-two-checks-that-stop-most-rejections)
3. [The change gate: check this on every PR](#3-the-change-gate-check-this-on-every-pr)
4. [Google Play: everything required](#4-google-play-everything-required)
5. [Apple App Store: everything required](#5-apple-app-store-everything-required)
6. [Rules for our app types: health, UGC/chat, AI, payments, finance](#6-rules-for-our-app-types)
7. [Privacy, data declarations, and account deletion](#7-privacy-data-declarations-and-account-deletion)
8. [Mobile security baseline](#8-mobile-security-baseline)
9. [Accessibility](#9-accessibility)
10. [Store listing and metadata](#10-store-listing-and-metadata)
11. [Legal layer: India, EU, US, global](#11-legal-layer-india-eu-us-global)
12. [Review notes template and readiness file](#12-review-notes-template-and-readiness-file)
13. [Pre-submission checklist](#13-pre-submission-checklist)
14. [Why apps get rejected, and the appeal playbook](#14-why-apps-get-rejected-and-the-appeal-playbook)
15. [Deadlines that affect us](#15-deadlines-that-affect-us)
16. [meDiAC: where we stand today (to be audited)](#16-mediac-where-we-stand-today-to-be-audited)
17. [Index of the reference files](#17-index-of-the-reference-files)

---

## 1. How to use this guide

- **Building a feature:** run the [change gate](#3-the-change-gate-check-this-on-every-pr) for it. If it adds a permission, an SDK, a data type, a payment, chat, uploads, or AI, read the matching section.
- **Before any upload to Play Console or App Store Connect:** work through the [pre-submission checklist](#13-pre-submission-checklist) and fill `.app-review-readiness.json` ([section 12](#12-review-notes-template-and-readiness-file)).
- **After a rejection:** find the cited policy in `reference/data/rejection-patterns.json`, fix it, then follow the [appeal playbook](#14-why-apps-get-rejected-and-the-appeal-playbook). Never resubmit an unchanged build.
- **Automated scan:** the upstream repo ships a scanner (`agent-os/hooks/app-store-compliance-guard.sh`) and a release gate (`scripts/release-audit.py`). They are not copied here because they are code. Clone the upstream repo and run:

```bash
bash app-store-compliance/agent-os/hooks/app-store-compliance-guard.sh "/Users/geerthan/Projects/Health Force"
```

```bash
python3 app-store-compliance/scripts/release-audit.py "/Users/geerthan/Projects/Health Force" --metadata ./metadata
```

  The release audit exits 0 (clear), 2 (blocked on a critical or high finding) or 3 (incomplete, a scan failed or no listing was audited). The scanner cannot prove runtime behaviour, so a clean scan is not a pass on its own ([reference/docs/WHAT-THE-SCAN-PROVES.md](reference/docs/WHAT-THE-SCAN-PROVES.md)).

**The meta lesson from the source:** the store reviewer is an adversarial integration test that runs once, on a real device, with no access to your intentions and no patience for setup. Treat review criteria as release blockers from the start, not a last-mile checklist.

---

## 2. The two checks that stop most rejections

If time is short, verify these two first. They cause most rejections on both stores, and no scanner can prove them.

1. **A working demo account on a live production backend.** No OTP or 2FA the reviewer cannot pass, credentials valid for at least two weeks, pre-filled with sample data, reachable from the reviewer's network (no geo-IP block, allowlist, VPN, or WAF rule that blocks them).
2. **A privacy declaration that matches real runtime behaviour, every SDK included.** Google Data Safety form and Apple privacy labels must list everything Firebase Analytics, Crashlytics, Performance, Messaging, Razorpay, Google Sign-In, OpenAI, and our own code collect or share. A mismatch is the **number one** Play rejection cause (`GOOGLE-DATASAFETY-MISMATCH`, critical).

These two can never be marked "not applicable".

---

## 3. The change gate: check this on every PR

Answer each question for the change. Any "yes" sends you to the linked section before merge.

| Does the change... | Then | Rule IDs |
|---|---|---|
| Add an Android permission? | It must trace to a visible core feature, have a rationale screen that lets the user decline, the app must keep working without it, and some need a Play Console declaration form. Prefer pickers (photo picker, contact picker, location button) over broad permissions. See [4.4](#44-permissions). | `ANDROID-RUNTIME-PERMISSIONS`, `GOOGLE-PERM-*`, `GOOGLE-PHOTO-VIDEO-PERMISSIONS-DECLARATION` |
| Add or upgrade an SDK / plugin? | List what it collects and shares. Update the Data Safety form. Check it ships an iOS `PrivacyInfo.xcprivacy`. You are responsible for what every SDK does. | `BOTH-SDK-SUPPLY-CHAIN`, `GOOGLE-DATASAFETY-MISMATCH`, `FLUTTER-PRIVACY-MANIFEST-MISSING` |
| Collect a new kind of personal data (field, upload, location, health info)? | Make it optional unless the core feature needs it. Prominent in-app disclosure plus consent before collection for sensitive data. Update the privacy policy, Data Safety form, and account-deletion scope. | `ANDROID-USER-DATA-DISCLOSURE`, `APPLE-5.1.1-UNNECESSARY-DATA` |
| Sell anything? | Digital goods and digital subscriptions go through Play Billing (and Apple IAP on iOS). Real-world services (a duty shift performed in a hospital) may use Razorpay/UPI. Never mix the two. See [6.4](#64-payments-subscriptions-and-billing). | `GOOGLE-PLAY-BILLING`, `APPLE-3.1.1-EXTERNAL-PAYMENT` |
| Let users post, message, upload, or review? | Zero-tolerance EULA users accept, content filter, in-app report, block user, published contact, timely removal and ejection, CSAE standards. See [6.2](#62-user-generated-content-chat-channels-reviews). | `APPLE-1.2-UGC-24H-ACTION` |
| Use AI / an LLM? | Consent naming the provider and data types before personal data is sent, moderation of output, report path, "you are talking to AI" notice, medical disclaimer. See [6.3](#63-ai-features). | `APPLE-5.1.2-AI-NO-CONSENT-MODAL`, `BOTH-AI-GENERATED-CONTENT` |
| Add a login method? | On iOS, any third-party login (Google) needs Sign in with Apple or an equal private alternative. Accept Apple relay emails on both `privaterelay.appleid.com` and `private.icloud.com`. Keep the reviewer demo login working. | `APPLE-4.8-SOCIAL-LOGIN-ONLY`, `APPLE-4.0-SIWA-RELAY-DOMAIN` |
| Create accounts or store account data? | In-app deletion that truly deletes, plus a public web deletion URL. Add the new data to the deletion job. | `APPLE-5.1.1-NO-ACCOUNT-DELETION`, `ANDROID-ACCOUNT-DELETION-URL` |
| Add a feature behind a Remote Config flag? | Every feature must be visible to review and described in review notes. Remote config may tune or stage-roll reviewed features only, never switch on unreviewed ones. | `APPLE-2.5.19-HIDDEN-OR-DORMANT-FEATURE`, `ANDROID-DYNAMIC-CODE-LOADING` |
| Add a foreground service, background work, or alarms? | Declare `foregroundServiceType` with its matching permission, declare it in Play Console with a demo video. Exact alarms are declaration-gated. | `ANDROID-FGS-SPECIAL-USE-UNDECLARED`, `GOOGLE-FGS-GEOFENCE-REMOVED` |
| Add a deep link? | Verified App Links (Android) / Universal Links (iOS), validate every parameter. | `BOTH-UNSAFE-DEEPLINK` |
| Store a token or secret on device? | `flutter_secure_storage` (Keystore / Keychain), never plain SharedPreferences. Exclude from backup. | `BOTH-SECURE-STORAGE`, `ANDROID-INSECURE-BACKUP` |
| Add UI? | Text in `sp` (Flutter: respect `textScaler`), 48dp touch targets, semantic labels for TalkBack, colour contrast. | `ANDROID-ACCESSIBILITY-*` |
| Change listing text, screenshots, or the app name? | Must match the build exactly. No "coming soon", no ranking or price claims in title, no other-platform mentions. See [10](#10-store-listing-and-metadata). | `GOOGLE-MISLEADING-LISTING`, `BOTH-METADATA-DECORATION` |
| Add debug/test screens or seed logins? | Behind a debug-only compile flag so they never ship. | `APPLE-2.1-DEBUG-FEATURES`, `ANDROID-DEBUGGABLE-RELEASE` |
| Point at a backend URL? | Release build must hit production, never staging, emulator, or localhost. | `APPLE-2.1-STAGING-BACKEND` |
| Change who the app is for (minors, students)? | Re-answer the content rating / target audience. Under-18 in India needs verifiable parental consent from 13 May 2027 (DPDP). | `GOOGLE-UNRATED-APP-BANNED`, `GOOGLE-FAMILIES-AD-SDK` |

---

## 4. Google Play: everything required

### 4.1 Enforcement ladder (know what is at stake)

| Level | What happens | Account impact | Common cause |
|---|---|---|---|
| Rejection | App or update not published | None on standing | Data Safety mismatch, crashes, broken privacy link, missing permission justification |
| Removal | App and prior versions taken offline | Repeated removals lead to suspension | Repeat violation, false advertising |
| Suspension | App pulled, purchases stop | **A strike against the account** | Egregious or repeated violations, repeated rejections |
| Termination | Every app removed, new accounts re-terminated | Permanent | Malware, fraud, user harm, severe repeats |

A careless resubmit of a rejected build moves the account toward suspension. Fix first, then resubmit once.

### 4.2 Account and programme requirements

- **Organization account with a D-U-N-S number** is required for health apps, financial-product apps, VpnService apps, and government apps (deadline 30 September 2026). Account details must match the Dun & Bradstreet profile exactly. Move an app with the official Transfer ownership workflow (7-day cool-down). `GOOGLE-ORG-REGISTRATION-REQUIRED`, critical. **meDiAC is a healthcare workforce app, so assume this applies.**
- **Android developer verification:** register every distributed package name (`com.geerthan.healthcareworkforce` and any flavour) in Play Console (30 September 2026). Global rollout across Play and OEM stores from January 2027. `GOOGLE-PLAY-APP-REGISTRATION-MISSING`, critical.
- **Closed test for new personal accounts:** at least 12 testers for 14 consecutive days before production access. Organization accounts are treated differently. `GOOGLE-12-TESTER-RULE`.
- **Content rating questionnaire (IARC)** completed for every app and re-answered when features change (chat, UGC, AI generation). Unrated apps are not allowed (26 August 2026). `GOOGLE-UNRATED-APP-BANNED`.
- **Health Apps Declaration** for a health app, with a core-function justification for each Health Connect permission, and the correct medical-device label or the disclaimer that it is not a medical device. `ANDROID-HEALTH-PERMISSIONS`, critical.
- **Financial Features Declaration** in App Content if the app offers financial features (answer it honestly even when the answer is "none").
- **Data Safety form**, **privacy policy URL**, **account-deletion URL**, **target audience and content**, **ads declaration** (we show no ads: declare "no ads"), **government app** (no) all completed under App Content.
- **DSA trader status** verified if the app reaches EU users.

### 4.3 Technical requirements

| Requirement | Rule | Severity |
|---|---|---|
| `targetSdkVersion` at least **36** for new apps and updates (since 31 August 2026, extension to 1 November 2026). Annual bump every August. | `GOOGLE-TARGET-API` | critical |
| Play Billing Library **8.x or later** if Play Billing is used at all (since 31 August 2026). | `GOOGLE-PLAY-BILLING-V8-REQUIRED` | critical |
| Release build not debuggable. | `ANDROID-DEBUGGABLE-RELEASE` | critical |
| R8 enabled: `minifyEnabled true` and `shrinkResources true`, keep rules fixed, Play Console optimization report checked before February 2027. | `ANDROID-R8-OPTIMIZATION-MISSING` | high |
| 64-bit native ABIs (`arm64-v8a`, plus `x86_64` if x86 ships). Flutter does this by default for app bundles. | `ANDROID-64BIT-ABI-MISSING` | high |
| No dynamic code loading. Server changes are data, not code. | `ANDROID-DYNAMIC-CODE-LOADING` | high |
| Backups: `allowBackup="false"`, or `dataExtractionRules` / `fullBackupContent` excluding tokens and databases. | `ANDROID-INSECURE-BACKUP` | high |
| Every foreground service declares `foregroundServiceType` with the matching `FOREGROUND_SERVICE_*` permission, and each type is declared in Play Console with a demo video. `specialUse` needs a subtype. No foreground service for geofencing (use `GeofencingClient`) when targeting API 37. | `ANDROID-FGS-SPECIAL-USE-UNDECLARED`, `GOOGLE-FGS-GEOFENCE-REMOVED` | high |
| Attestation uses **Play Integrity**, verified server-side. SafetyNet is retired. (We use Firebase App Check, which can use Play Integrity.) | Platform mechanics 2.3 | hard |
| Restore sign-in on a new device through Credential Manager restore credentials. | `ANDROID-RESTORE-CREDENTIALS-REQUIRED` | medium |
| Adaptive Tier 3 on foldables from April 2027: no orientation lock, no `resizeableActivity` opt-out, state kept across rotation/fold/resize, multi-window, plus 3 foldable screenshots (1:1 inner, 4:3 inner, 10:16 outer). | `GOOGLE-ADAPTIVE-TIER3-ORIENTATION-LOCK` | medium |
| No unexpected launch-time or mid-task full-screen interstitials; any interstitial closable by 15 seconds. | Platform mechanics 2.6 | hard |

### 4.4 Permissions

Request the minimum. Each sensitive permission must trace to a visible core feature, show a rationale that lets the user decline, and the app must keep working without it.

| Permission | Rule | What Google requires |
|---|---|---|
| `ACCESS_BACKGROUND_LOCATION` | `GOOGLE-PERM-BACKGROUND-LOCATION` (critical) | Core feature, prominent disclosure before the prompt, Play Console declaration plus video. Prefer foreground location. |
| `ACCESS_FINE/COARSE_LOCATION` (targeting API 37) | `GOOGLE-LOCATION-BUTTON-SCOPE` (high) | One-shot location goes through the location button with `onlyForLocationButton`; broad permission only for continuous features. |
| `FOREGROUND_SERVICE_LOCATION` | `ANDROID-FGS-*` | Declared type plus Play Console declaration and demo video. |
| `READ_MEDIA_IMAGES` / `READ_MEDIA_VIDEO` | `GOOGLE-PHOTO-VIDEO-PERMISSIONS-DECLARATION` (high) | Use the Android photo picker for one-off selection. Broad access only for a core gallery feature, with a declaration. Mandatory since 28 May 2025. |
| `READ_CONTACTS` (API 37) | `GOOGLE-CONTACTS-PICKER-REQUIRED` (high) | Use the Contact Picker. |
| `READ_SMS`, `READ_CALL_LOG` | `GOOGLE-PERM-SMS-CALLLOG` (critical) | Approved core use only. For OTP use the SMS Retriever / SMS User Consent API. From 27 January 2027 phone-call verification is not a permitted use of `READ_CALL_LOG`. |
| `MANAGE_EXTERNAL_STORAGE` | `GOOGLE-PERM-ALL-FILES` (critical) | Scoped storage instead. |
| `QUERY_ALL_PACKAGES` | `ANDROID-QUERY-ALL-PACKAGES` (high) | Use a `<queries>` element. |
| `SYSTEM_ALERT_WINDOW` | `ANDROID-OVERLAY-TAPJACKING` (high) | Remove; overlay plus accessibility is a malware signal. |
| AccessibilityService | `GOOGLE-PERM-ACCESSIBILITY-MISUSE` (critical) | Only for real accessibility features. |
| `AD_ID` | `ANDROID-ADVERTISING-ID` (high) | Declare it, honour opt-out. Firebase Analytics may add it: decide and declare. |
| `ACCESS_LOCAL_NETWORK` (API 37) | `ANDROID-LOCAL-NETWORK-PERMISSION` (high) | Runtime request before LAN access. Declaration from 25 August 2027. |
| `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` | Platform mechanics 2.9 | Declaration-gated, approved use case only. |
| Play Age Signals API | `GOOGLE-PLAY-AGE-SIGNALS-MISUSE` (critical) | Use only to give age-appropriate experiences. Never for ads, marketing, profiling, or analytics. |

### 4.5 Data Safety form

- Declare every data type collected or shared, by us **and every SDK**, with purpose, whether optional, whether encrypted in transit, and whether users can request deletion.
- Declare the in-app account deletion path and the web deletion URL.
- Re-audit it on every release that adds an SDK, a field, or an upload.
- "The Data Safety form says no data is collected while an analytics SDK ships location" is the textbook rejection.

### 4.6 Payments on Play

- Digital goods and digital subscriptions bought in the app must use Play Billing (`GOOGLE-PLAY-BILLING`, critical), with Play Billing Library 8+.
- Physical goods and real-world services may use another processor (Payments policy section 3).
- Digital purchases through an AI or agent flow still go through Play Billing (`GOOGLE-AGENTIC-DIGITAL-PURCHASE`).
- Donation links outside Play Billing only for tax-exempt charities (`GOOGLE-PAYMENTS-DONATION-LINK`).
- Subscriptions: full terms, easy cancellation, honest trials. Cancellation must be at least as easy as sign-up (`BOTH-SUBSCRIPTION-HARD-CANCEL`).
- Chargebacks on Play orders after 3 August 2026 are the developer's cost: handle `PendingRefundReviewNotification` and call the Review Refund API within 24 hours (`GOOGLE-PLAY-CHARGEBACK-LIABILITY`).

### 4.7 Listing, spam, and minimum functionality

- Listing matches the build exactly; screenshots of real in-app screens (`GOOGLE-MISLEADING-LISTING`).
- Title 30 characters, short description 80, full description 4000. No emoji or all caps in the title, no "best", "#1", "top", "free" claims in title or icon.
- Contact email required on the listing; privacy policy URL required (`GOOGLE-MISSING-PRIVACY-POLICY`, critical).
- One app per concept; no near-identical template apps.

### 4.8 Play policy dates still ahead (from the upstream deadlines table)

| Date | What |
|---|---|
| January 2027 | Android developer verification global rollout begins |
| 27 January 2027 | Phone-call verification no longer a permitted `READ_CALL_LOG` use |
| February 2027 | R8 / DEX optimization report expected clean |
| April 2027 | Adaptive Tier 3 on foldables plus foldable screenshots |
| August 2027 | Next annual target API bump (expect API 37) |
| 25 August 2027 | Local Network and Manage Contacts permissions need declarations |

The full machine-readable list is `reference/data/regulatory-deadlines.json` and [reference/docs/REGULATORY-TIMELINE.md](reference/docs/REGULATORY-TIMELINE.md).

---

## 5. Apple App Store: everything required

meDiAC has no iOS target yet. Everything here applies the day we add one. Building with Apple in mind now avoids rework.

### 5.1 Where Apple rejections come from

| Rank | Area | Guideline |
|---|---|---|
| 1 | Privacy | 5.1.1, 5.1.2 (missing policy, vague purpose strings, no account deletion, undisclosed sharing) |
| 2 | App completeness | 2.1 (crashes, broken links, placeholders, no demo account, backend down) |
| 3 | Inaccurate metadata | 2.3 |
| 4 | In-app purchase | 3.1.1 |
| 5 | Minimum functionality and spam | 4.2, 4.3 |
| 6 | Login | 4.8 |

About one in four submissions is rejected.

### 5.2 Account preconditions (block the submit button)

- Apple Developer Program **enrolled as an organization** (required for a medical or regulated entity, 5.1.1(ix)), identity verified. Enrolment takes two to six weeks: start six weeks before first submission (`APPLE-ENROLLMENT-VERIFICATION-PENDING`).
- Paid Applications Agreement, tax, and banking complete before any IAP.
- Every licence agreement update accepted by the Account Holder.
- DSA trader status for EU distribution.
- Social media capability question answered before uploading a new version (`APPLE-2.3.6-SOCIAL-MEDIA-DECLARATION`, critical). Chat and channels may count.
- 2026 age rating questionnaire (4+, 9+, 13+, 16+, 18+) answered (`APPLE-2.3-AGE-RATING-2026`).
- App Review contact phone in international format (`+91...`).
- First IAP of each type submitted together with a new app version.

### 5.3 Build and upload requirements

- `PrivacyInfo.xcprivacy` at app level, with approved reason codes; Flutter plugins (firebase_*, image_picker, geolocator, shared_preferences, etc.) ship their own, but aggregation only works when the app also ships one (`FLUTTER-PRIVACY-MANIFEST-MISSING`, critical).
- Usage description string for every sensitive framework, naming the real feature (`APPLE-5.1.1-MISSING-USAGE-DESCRIPTION` critical, `APPLE-5.1.1-VAGUE-PURPOSE-STRING` high). Check the value lands in the real `Info.plist`, not only `InfoPlist.strings` (ITMS-90683).
- `ITSAppUsesNonExemptEncryption` set (exempt for a standard HTTPS-only app) so the build does not stall in Missing Compliance (`APPLE-EXPORT-COMPLIANCE-MISSING`).
- Deployment target iOS 13 or later; SDK floor: the 26 SDKs today, the 27 SDKs from April 2027.
- No unused entitlements (`APPLE-2.4.5-UNUSED-ENTITLEMENTS`).
- No private APIs, no UIWebView.
- IPv6-only network works (`APPLE-2.5.5-IPV4-ONLY-NETWORKING`).
- No hidden or dormant features, no remote flag switching on unreviewed functionality (`APPLE-2.5.19-HIDDEN-OR-DORMANT-FEATURE`, critical, can terminate the developer account).
- Background modes declared match what the app really does.
- iPhone Duo (foldable) layout from size classes; Duo screenshots required from April 2027 for iOS 27.1 SDK builds.

### 5.4 Apple design, login, and privacy UX

- Any third-party login (Google Sign-In) needs **Sign in with Apple** or an equal login limited to name and email with private email allowed (`APPLE-4.8-SOCIAL-LOGIN-ONLY`). Use the name/email from the Apple credential, do not re-ask, standard button, at least as prominent (`APPLE-4.0-SIWA-UX`).
- Accept relay emails on both `privaterelay.appleid.com` and `private.icloud.com` in every email validator, client and Cloud Functions (`APPLE-4.0-SIWA-RELAY-DOMAIN`, critical).
- A custom screen before a permission alert has one button titled **Continue** or **Next**, never "Allow", and no Close or Cancel (`APPLE-5.1.1-PRE-PROMPT-ALLOW-BUTTON`).
- App Tracking Transparency before any cross-app tracking (`APPLE-5.1.2-MISSING-ATT`). We do no tracking: keep it that way.
- Not a thin web wrapper (4.2).
- Health data never in iCloud sync (`APPLE-5.1.3-HEALTH-DATA-ICLOUD`).

### 5.5 Apple payments (Guideline 3)

- 3.1.1: all digital goods, services, and paid content access through StoreKit IAP. Restore Purchases for non-consumables.
- 3.1.2: subscriptions need ongoing value, periods of 7 days or more, the billed amount at least as prominent as any per-month figure, Terms of Use (EULA) and Privacy Policy links inside the app.
- 3.1.3(e) and 3.1.5(a): goods and services **consumed outside the app** (physical goods, real-world services) must use a payment method other than IAP. Using IAP for them is itself a rejection.
- 3.1.3 person-to-person services: real-time one-to-one services between two people may use external payment in the exempt categories.
- External purchase links without entitlement are a US-storefront carve-out only; gate by storefront.
- 3.2.2: no store-like interface for third-party apps, no fake ad impressions.

---

## 6. Rules for our app types

meDiAC sits in several high-scrutiny categories at once: **health / medical workforce**, **user-generated content and messaging**, **AI**, **payments**, and arguably **finance** (deposits, payouts). Each adds rules on top of the universal ones.

### 6.1 Health, fitness, and medical

- Validated claims only. No unproven measurement or medical claims. Apple 1.4.1.
- Health data is never used for advertising, marketing, or data mining. Apple 5.1.2(vi), 5.1.3.
- A medical or regulated entity submits the app, not an individual. Apple 5.1.1(ix). Play: organization account with D-U-N-S for health apps.
- Google Health Apps Declaration; Health Connect permissions only with a core-function justification; correct medical-device label, or a disclaimer that the app is not a medical device; no age-restricted signals used for health profiling.
- Special category data (GDPR Article 9, and Indian DPDP sensitive handling) needs explicit consent.
- Research-style features need informed consent and ethics review.
- US: HIPAA gate, otherwise the FTC Health Breach Notification Rule (60-day breach notice).
- Regulated-industry documents (licences, registrations) go in review notes section 6.

### 6.2 User-generated content: chat, channels, reviews

Applies to channels, direct messages, reactions, reviews of hospitals/doctors, and any profile text or upload other users can see. Apple 1.2 (`APPLE-1.2-UGC-24H-ACTION`, critical) and Google UGC / Child Safety Standards:

- A **EULA with zero tolerance** for objectionable content that users must accept before posting.
- **Content filtering** on posted text and media.
- **In-app report** on every message, post, review, and profile.
- **Block user** that actually hides the user and stops their messages.
- **Published contact information** (support email in the app and the listing).
- **Act on reports quickly**: remove the content and eject the offending user; Apple's community expectation is within 24 hours. Remediate every violation the store identifies, or it can be treated as a Developer Code of Conduct breach.
- **Child safety**: published CSAE standards, a designated child-safety contact, minor blocking where adults could reach minors; a US-facing UGC app has an NCMEC CyberTipline report path and a 1-year preservation policy. Apple reports apps that facilitate trafficking or child exploitation to authorities (`APPLE-5-TRAFFICKING-CHILD-EXPLOITATION`).
- Anonymous or random chat needs minor blocking and child-safety standards (`GOOGLE-ANON-CHAT-MINOR-BLOCK`).
- Re-answer the content rating questionnaire whenever chat or UGC changes.
- China mainland only: end-to-end encrypted IM requires the Security Assessment declaration (not a target market for us).

### 6.3 AI features

Applies to any feature that calls OpenAI or another model (summaries, assistants, matching explanations).

- **Consent modal before any personal data leaves the app**, naming the AI provider and the data types (Apple 5.1.2(i), enforced since late 2025, `APPLE-5.1.2-AI-NO-CONSENT-MODAL`).
- **Moderation, reporting, and blocking on AI output**, the same as user content (`BOTH-AI-GENERATED-CONTENT`). No NSFW, deepfake, face-swap, or undress generation. Google requires NCII safeguards and a full-access test account for generative image/video (`GOOGLE-GENAI-NCII-CONTROLS`).
- **AI-generated content counts toward the age rating.**
- **Not a thin wrapper** over a third-party model with no added value (Apple 4.2 / 4.3).
- **Medical context:** AI output in a healthcare app must carry a clear disclaimer that it is not medical advice (we already have `AI_DISCLAIMER` in `functions/src/ai/`; keep it on every AI surface).
- **EU AI Act** if EU users: tell users they are interacting with AI at or before first interaction (Art. 50(1)); machine-readable and visible marking of AI-generated content (Art. 50(2), 50(4)); keep an AI-literacy record for the team (Art. 4); no prohibited practices (Art. 5).
- **India IT Rules amendment (10 February 2026):** synthetic-content labelling, with 3-hour and 2-hour takedown windows from 20 February 2026.
- Reviewer demo account needs a high or unlimited AI quota.
- In a China storefront, references to ChatGPT/Gemini can trigger rejection.

### 6.4 Payments, subscriptions, and billing

This is the area most likely to get meDiAC rejected, because it has both real-world service fees and digital features.

**Decision rule, per payment:**

| What the user pays for | Where it is consumed | Required processor |
|---|---|---|
| A booking fee, deposit, or commission for a real duty shift performed at a hospital | Outside the app (real-world service) | **Not** Play Billing / IAP. Razorpay / UPI are allowed. Apple 3.1.3(e), 3.1.5(a); Play Payments policy section 3 |
| A subscription that unlocks in-app features (priority or premium duty alerts, extra visibility, premium badges, analytics) | Inside the app (digital) | **Play Billing** on Android, **StoreKit IAP** on iOS |
| One-off unlocks of in-app content or features | Inside the app (digital) | Play Billing / IAP |
| Payments between two people for a real-time one-to-one service | Real world | External allowed (Apple person-to-person exemption) |

Other rules:

- Show the real billed amount at least as prominently as any per-month figure (`APPLE-3.1.2-MISLEADING-PRICING`).
- Terms of Use and Privacy Policy links on the subscription screen (`APPLE-3.1.2-SUBSCRIPTION-TERMS-LINKS`).
- Restore Purchases for non-consumables (`APPLE-RESTORE-PURCHASES-MISSING`).
- Self-service cancellation at least as easy as sign-up (`BOTH-SUBSCRIPTION-HARD-CANCEL`).
- EU: a prominent contract-withdrawal button (`BOTH-WITHDRAWAL-BUTTON-MISSING`).
- Full subscription lifecycle: price-increase consent, grace periods, billing retry, account hold, intro-offer eligibility.
- If we take card payments outside store billing, we own PCI DSS scope (never store a card number), refunds, chargebacks, and tax. EU/UK cards need PSD2 SCA / 3-D Secure.
- No random-reward mechanics; if ever added, disclose odds before purchase (`BOTH-LOOTBOX-ODDS`).

### 6.5 Finance-adjacent features

If the app holds deposits, moves money between users, or offers credit:

- Submitted by the company legal entity, not an individual (Apple 5.1.1(ix)); Play organization account.
- Licensing where required, geo-restricted to licensed regions.
- No personal loans over 36% APR or under 60-day terms (Apple 3.2.2(ix)).
- Answer Play's Financial Features Declaration accurately.
- Crypto: not applicable to us; never add it without reading `reference/references/guidelines/by-app-type/crypto-finance-and-trading.md`.

---

## 7. Privacy, data declarations, and account deletion

### 7.1 Privacy policy

- Published at a public URL, reachable from **inside the app** and set in Play Console / App Store Connect (`GOOGLE-MISSING-PRIVACY-POLICY`, `APPLE-5.1.1-MISSING-PRIVACY-POLICY`, both critical).
- Accurate: lists what we collect, why, who we share with (Firebase/Google, Razorpay, OpenAI, etc.), retention, and how to delete.
- A health app keeps a dedicated health privacy section.
- Every URL in the listing loads during the whole review window (`BOTH-UNREACHABLE-METADATA-URL`).

### 7.2 Consent and disclosure

- Consent before every data collection; users can withdraw consent and the app still works for non-core features.
- Sensitive data (location, documents, medical registration, identity evidence) gets a **prominent in-app disclosure** before collection (`ANDROID-USER-DATA-DISCLOSURE`, critical).
- Require only data relevant to the core feature; make the rest optional (`APPLE-5.1.1-UNNECESSARY-DATA`).
- No device fingerprinting for tracking (`BOTH-FINGERPRINTING`).

### 7.3 Account deletion (both stores, commonly missed)

- **In-app** deletion for any app that creates accounts. It must truly delete the account and its data, not deactivate, not a mailto, not a web form you must leave the app to reach (`APPLE-5.1.1-NO-ACCOUNT-DELETION`, `APPLE-ACCOUNT-DELETION-WEAK`).
- **Plus a public web deletion URL** that works after uninstall, returns 200, has no login wall, and is declared in the Data Safety form (`ANDROID-ACCOUNT-DELETION-URL`).
- Keep only what the law requires (Google also allows security, fraud-prevention, and regulatory records). Disclose what is kept and for how long.
- Test on a real device: delete, wait the stated completion time, confirm the account, sessions, and data are gone, and signing in again does not bring the old account back.
- Every new collection, subcollection, or Storage path must be added to the deletion job.

### 7.4 SDK supply chain

The developer is responsible for every SDK's behaviour. Vet each one, keep them current, remove any that collect or share undeclared data (`BOTH-SDK-SUPPLY-CHAIN`).

---

## 8. Mobile security baseline

From the upstream checklist and [reference/docs/MOBILE-SECURITY-2026.md](reference/docs/MOBILE-SECURITY-2026.md):

- **Secure storage:** tokens and keys in Keystore / Keychain (`flutter_secure_storage`), never plain SharedPreferences, files, or unencrypted databases.
- **Biometrics** (if added) are crypto-backed: biometric unlocks a key, not a bypassable boolean.
- **Root / jailbreak:** device integrity check backed by Play Integrity; block or degrade sensitive features.
- **TLS:** cleartext traffic disabled; consider SPKI pinning with backup pins on critical endpoints.
- **Backup exclusion** of token and database files.
- **Deep links** treated as untrusted; verified App Links instead of custom schemes.
- **Auth and sessions:** OAuth 2.1 / OIDC with PKCE, no hard-coded client secrets, session timeouts, all local tokens and caches destroyed on logout.
- **Private evidence** (verification documents) never exposed through public download URLs (already a project invariant in `AGENTS.md`).

---

## 9. Accessibility

Accessibility is a store-review dimension and, for EU users, a legal duty under the European Accessibility Act (EN 301 549, WCAG 2.1 AA, Annex V accessibility statement). Full detail: [reference/docs/ACCESSIBILITY.md](reference/docs/ACCESSIBILITY.md).

- Text scales with the system font size (Flutter: do not clamp `textScaler` to 1.0) (`ANDROID-ACCESSIBILITY-FONTSCALING`).
- Touch targets at least 48 x 48 dp (`ANDROID-ACCESSIBILITY-SCANNER`).
- Every informative image and icon button has a semantic label for TalkBack / VoiceOver (`ANDROID-ACCESSIBILITY-TALKBACK`).
- Colours from the theme so high-contrast and dark modes work; contrast at least WCAG AA (`ANDROID-ACCESSIBILITY-HIGHCONTRAST`).
- Respect Reduce Motion / animation scale.
- Keyboard and focus navigation on iPad / ChromeOS.

---

## 10. Store listing and metadata

| Field | Google Play | Apple |
|---|---|---|
| Name / title | 30 chars | 30 chars |
| Short description / subtitle | 80 chars | 30 chars |
| Keywords | n/a | 100 chars |
| Promotional text | n/a | 170 chars |
| Description | 4000 chars | 4000 chars |
| Icon | 512 px | 1024 px, no alpha |

Rules for both stores:

- Name, description, and screenshots match exactly what this build does. No "coming soon" (`APPLE-2.3-FUTURE-FUNCTIONALITY`).
- Screenshots show the app in use, not the splash or login screen; captured from this build; prices shown match real prices.
- No emoji or all caps in the title (except a brand), no "best", "#1", "top", "free" in title or icon, no fake notification badges (`BOTH-METADATA-DECORATION`).
- No keyword stuffing.
- No mention of the other platform or other marketplaces (`APPLE-2.3-CROSS-PLATFORM-REFERENCE`). Do not say "also on iOS" in the Play listing.
- No Apple device images or marks in the icon or screenshots (`APPLE-5.2.5-APPLE-DEVICE-IMAGE`); preview videos full-screen, no device frames (`APPLE-2.3.4-DEVICE-FRAMES-PREVIEW`).
- Creative assets carry no prices, discounts, ranking claims, or references to other apps (`APPLE-2.3.14-CREATIVE-ASSET-CONTENT`).
- Support URL (Apple), contact email (Google), privacy URL, terms URL all public and loading.
- What's New text accurate for every locale.

The upstream `scripts/metadata-audit.py` checks all of this against a fastlane-style `./metadata` folder.

---

## 11. Legal layer: India, EU, US, global

**Passing store review does not make the app legally compliant.** The store enforces a subset; regulators enforce the rest.

### 11.1 India (our primary market)

- **Digital Personal Data Protection Act 2023 and DPDP Rules 2025** (G.S.R. 846(E), notified 13 November 2025), commencing in three tranches:
  - Rules 1, 2, 17 to 21: in force immediately.
  - Rule 4 (registered Consent Managers): 13 November 2026.
  - Rules 3, 5 to 16, 22, 23 (consent notice, security safeguards, **breach reporting**, **verifiable parental consent**, data principal rights): **13 May 2027**.
- Everyone **under 18 is a child**: verifiable parental consent before processing their data; no behavioural tracking or targeted advertising to children. If medical or nursing students under 18 could sign up, gate them out or build parental consent.
- Age verification for age-restricted services must be document, biometric, or government-database based, not a checkbox.
- **IT Rules amendment (10 February 2026):** label synthetic (AI-generated) content; 3-hour and 2-hour takedown windows from 20 February 2026. Applies to our UGC and AI surfaces.
- Detail: [reference/docs/GLOBAL-REGULATORY-2026.md](reference/docs/GLOBAL-REGULATORY-2026.md) section 3.6.

### 11.2 EU (only if we distribute there)

DSA trader status, EU AI Act Article 50 disclosures and marking, GDPR (Article 9 for health data), European Accessibility Act, DMA payment rules, e-Evidence legal representative. Detail: [reference/docs/EU-REGULATORY-2026.md](reference/docs/EU-REGULATORY-2026.md).

### 11.3 USA (only if we distribute there)

COPPA for under-13; state App Store Accountability Acts (store age signals); California and state privacy rights (Do Not Sell, GPC); HIPAA or FTC Health Breach Notification Rule; ADA accessibility litigation risk; NCMEC reporting for UGC. Detail: [reference/docs/GLOBAL-REGULATORY-2026.md](reference/docs/GLOBAL-REGULATORY-2026.md).

### 11.4 Everywhere

- Not on the OFAC SDN list; exclude embargoed territories from country availability.
- Restrict distribution countries to where we actually operate and are licensed. Starting with India only is the lowest-risk choice.

---

## 12. Review notes template and readiness file

### 12.1 Review notes (Play "App access" instructions and Apple "Notes for Review")

Fill all six sections for a new submission. The template is in [reference/templates/REVIEW-NOTES-TEMPLATE.md](reference/templates/REVIEW-NOTES-TEMPLATE.md).

```text
1. SCREEN RECORDING
Demo video URL: <recording on a physical device>
Shows: launch and onboarding, core features, registration, login, account deletion,
purchase/subscription flow, posting + reporting + blocking UGC, every permission prompt.

2. APP PURPOSE
Problem it solves / value it provides / who it is for.

3. ACCESS INSTRUCTIONS AND TEST CREDENTIALS
Numbered steps to each core feature.
Test account(s): one per role (doctor, hospital/organization, admin if relevant).
Note: accounts stay active and free of OTP/2FA until <date at least two weeks out>.

4. EXTERNAL SERVICES
Firebase Auth / authentication; Cloud Firestore / data; Cloud Storage / documents;
FCM / notifications; Razorpay + UPI / booking fees for real-world duty shifts;
OpenAI / AI feature; Google Sign-In / login.

5. REGIONAL DIFFERENCES
Same in every region, or list the differences.

6. REGULATED INDUSTRY DOCUMENTATION
Company registration, any healthcare staffing / medical registration authority documents.
```

For an update: state exactly what changed, with screenshots of any new feature, purchase, restore, or delete-account control.

**Phone-OTP login and reviewers:** a reviewer cannot receive an Indian SMS OTP. Provide demo accounts that work without OTP (a Firebase Auth test phone number with a fixed code, or an email/password review account), and say so in section 3.

### 12.2 `.app-review-readiness.json`

Record the manual checks the scanner cannot see in `.app-review-readiness.json` at the app root. The upstream guard reads it, blocks on any `fail`, and lists what is open.

```json
{
  "build": "1.0.0 (1)",
  "checked_on": "YYYY-MM-DD",
  "enforce": false,
  "checks": {
    "demo_account": "todo",
    "live_backend": "todo",
    "review_notes": "todo",
    "screenshots_match_build": "todo",
    "account_deletion_device_test": "todo",
    "privacy_labels_match_runtime": "todo",
    "iap_reachable_by_reviewer": "todo"
  },
  "notes": {}
}
```

`n/a` needs a reason in `notes`; `privacy_labels_match_runtime` never accepts `n/a`.

---

## 13. Pre-submission checklist

Every box ends checked, or "N/A" with a one-line reason. An empty box is a release blocker. The complete ~100-item list is [reference/docs/PRE-SUBMISSION-CHECKLIST.md](reference/docs/PRE-SUBMISSION-CHECKLIST.md); the items that apply to meDiAC are below.

### Start here
- [ ] Working demo account(s) on the live backend in the review notes; login works today without OTP.
- [ ] Data Safety form matches runtime behaviour, every SDK included.

### Stability and completeness
- [ ] Launches and runs without a crash on a real device, oldest and newest supported Android.
- [ ] No placeholder text, lorem ipsum, dummy images, or test data visible.
- [ ] Every link, button, and navigation path works.
- [ ] Production backend live for the whole review window; release build points at production.
- [ ] Review notes give the tap path to every feature behind login, role, region, or payment.
- [ ] First launch works signed out, on a slow network, on the smallest supported device; a short screen recording attached.
- [ ] Debug menus, seed logins, emulator switches compiled out of release.

### Privacy and data
- [ ] Privacy policy published, linked in Play Console, reachable in-app, accurate.
- [ ] Consent before each data collection; withdrawal works.
- [ ] Each permission has a rationale naming the real feature; the app works if it is declined.
- [ ] In-app account deletion truly deletes; tested on a device.
- [ ] Public web deletion URL works without login and is declared.
- [ ] Every SDK's data behaviour known and declared.

### Security
- [ ] Tokens in secure storage; backups exclude sensitive files.
- [ ] No cleartext traffic; deep links validated.
- [ ] Logout clears all local tokens and caches.

### Listing
- [ ] Name, description, screenshots match the build; screenshots show the app in use.
- [ ] Prices in screenshots match real prices.
- [ ] No keyword stuffing, no other-platform mentions, no ranking claims.
- [ ] Content rating questionnaire answered honestly (chat, UGC, AI, location sharing).

### Monetization
- [ ] Digital goods and digital subscriptions through Play Billing (Library 8+).
- [ ] Real-world service fees through Razorpay/UPI, clearly described as such.
- [ ] Subscription terms, renewal, price, and cancellation shown before purchase; cancellation as easy as sign-up.

### Google Play specific
- [ ] `targetSdkVersion` 36 or higher.
- [ ] Organization account with D-U-N-S (health app).
- [ ] Package name registered for developer verification.
- [ ] Health Apps Declaration and medical disclaimer complete.
- [ ] Every sensitive permission declared with a core use case; photo picker used where possible.
- [ ] Every foreground service type declared in manifest and Play Console with a demo video.
- [ ] Closed test (12 testers x 14 days) done if the account is a new personal account.
- [ ] R8 minify and resource shrinking on; release not debuggable.
- [ ] Attestation through Play Integrity, verified server-side.

### UGC, AI, legal
- [ ] EULA accepted before posting; report, block, filter, published contact; moderation SLA in place.
- [ ] CSAE standards published and child-safety contact designated.
- [ ] AI consent modal names the provider and data types; output moderated; medical disclaimer shown.
- [ ] Distribution countries limited to where we operate; DPDP obligations tracked against 13 May 2027.

---

## 14. Why apps get rejected, and the appeal playbook

### 14.1 The eight root causes

1. **The invisible feature:** the reviewer could not reach it (login wall, paused backend, paywall, region lock). *Provide demo accounts and a live backend; walk every path in the notes.*
2. **The declaration mismatch:** runtime differs from the Data Safety form, a purpose string is generic, the listing promises a missing feature. *The declaration is a contract; make the app honour it exactly.*
3. **The payment shortcut:** selling digital goods outside store billing. *Store billing for digital goods, always.*
4. **The thin wrapper:** a website in a native shell. *Add native value.*
5. **The spam signature:** many near-identical apps or clones. *One app per concept.*
6. **The permission grab:** sensitive permissions without a matching core feature. *Request the minimum.*
7. **The missing exit:** no account deletion, no consent withdrawal, no privacy policy. *Every account app needs real deletion.*
8. **The compounding resubmit:** resubmitting an unchanged build. *Fix the cited rule first. On Google this is the fastest route to suspension.*

### 14.2 Top 20 mistakes to never make

1. No working demo account. 2. Backend down or on staging during review. 3. Data Safety / privacy labels not matching SDKs. 4. Generic permission purpose strings. 5. No in-app account deletion. 6. Digital goods outside IAP / Play Billing. 7. Random rewards without odds. 8. Screenshots of splash or login. 9. Keyword stuffing. 10. Third-party login without Sign in with Apple on iOS. 11. Background location or all-files access without a core feature. 12. Web wrapper. 13. Duplicate bundle IDs / template apps. 14. Skipping the 12-tester closed test. 15. Old target API. 16. AI that can produce sensitive content without an age restriction. 17. Personal data to a third-party AI without a consent modal. 18. Not answering Apple's 2026 age questionnaire. 19. Other-platform references. 20. Resubmitting an unchanged build.

### 14.3 Appeal playbook

**Google Play Console:**
1. Use the appeal link in the enforcement email.
2. State precisely what the app does, why it complies, what you changed.
3. Fix declaration mismatches first: correct the form or remove the SDK/permission rather than arguing.
4. Do not resubmit the same rejected build in parallel; it compounds strikes.
5. For an account-level action, the appeal is the only channel. Be complete and honest; a second wrong move can be terminal.

**Apple Resolution Center:**
1. Read the exact guideline cited.
2. If a misunderstanding, reply with a precise explanation, screenshot or recording, and the demo path.
3. If real, fix it and say exactly what changed and where.
4. Escalate to the App Review Board sparingly, with evidence.
5. Address the cited guideline, never "the spirit of the rule".

**Universal rule:** address the cited rule, show evidence, change the build if needed, reply once with everything.

**Approval is a moment, not a state.** Apps are removed later for going stale against current requirements (target API, privacy strings, SDK floors). Re-run this guide on every release, not just the first.

---

## 15. Deadlines that affect us

| Date | Store / law | What | Status for us |
|---|---|---|---|
| 31 Aug 2026 (ext. 1 Nov 2026) | Play | targetSdk 36; Play Billing Library 8 | targetSdk 36 set; Billing not yet used |
| 30 Sep 2026 | Play | Organization account + D-U-N-S for health apps; package registration | Check account type |
| 13 Nov 2026 | India DPDP | Rule 4, Consent Managers | Monitor |
| January 2027 | Android | Developer verification global rollout | Register package |
| 27 Jan 2027 | Play | `READ_CALL_LOG` phone-call verification not permitted | Not used |
| 31 Jan 2027 | Apple China | App Compliance declarations | Not a target |
| February 2027 | Play | R8 optimization report | Minify on; check shrinkResources |
| April 2027 | Play / Apple | Foldable Tier 3 + foldable screenshots; Apple 27 SDK floor, Duo screenshots | Plan |
| 13 May 2027 | India DPDP | Consent notice, security safeguards, breach reporting, parental consent, data rights | **Plan now** |
| August 2027 | Play | Next target API bump | Plan |
| 25 Aug 2027 | Play | Local Network / Manage Contacts declarations | Not used |

---

## 16. meDiAC: where we stand today (to be audited)

These are **first observations from a quick read on 2026-12-11, not an audit.** The next step is a full audit against this guide; each line below becomes a pass/fail item there.

**Build facts seen:**
- `targetSdkVersion 36` in `android/app/build.gradle` (meets the current floor).
- Release `minifyEnabled true` (confirm `shrinkResources true` too).
- No `ios/` folder yet, so the Apple sections are future work.

**Permissions in `AndroidManifest.xml` that need a core-feature justification and possibly a Play declaration:**
- `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`: needs a declared `foregroundServiceType="location"`, a Play Console FGS declaration with demo video, and a prominent disclosure. Check that no background location is requested.
- `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO`: Photo and Video Permissions policy. Use the photo picker / file picker unless there is a core gallery feature; otherwise remove.
- `CAMERA`, `RECORD_AUDIO`: each must map to a visible feature (document capture? voice messages?), or be removed.
- `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `POST_NOTIFICATIONS`, `VIBRATE`: low risk, but must be used.

**SDKs to declare in the Data Safety form:** Firebase Auth, Firestore, Storage, Messaging, App Check, Remote Config, Crashlytics, Performance, Analytics (may add `AD_ID`), Google Sign-In, Razorpay, `file_picker`, `image_picker`, `geolocator`, `url_launcher`, `flutter_secure_storage`, OpenAI (server-side, but user data is sent to it).

**Category risks to check in the audit:**
- **Subscriptions** (`functions/src/subscriptions/`: premium duty alerts): if they unlock in-app digital features they must use Play Billing, not UPI/Razorpay. Highest-risk item.
- **Booking fees / deposits / duty pay** via Razorpay and UPI: allowed as real-world services; make sure the listing and in-app copy describe them as fees for real-world staffing services.
- **Channels, direct messages, reactions, reviews** (`functions/src/channels/`): need EULA, report, block (a `blockUser` function exists), filter, published contact, moderation SLA, CSAE standards.
- **AI** (`functions/src/ai/`, `callOpenAi`): needs the provider-naming consent modal, output moderation, and the existing `AI_DISCLAIMER` on every surface.
- **Account deletion** (`functions/src/account/deleteMyAccount`, `exportMyData`): confirm it truly deletes all data, and add a public web deletion URL.
- **Health category**: organization account with D-U-N-S, Health Apps Declaration, not-a-medical-device disclaimer.
- **Reviewer access**: phone-OTP login needs OTP-free demo accounts for each role.
- **Remote Config / feature flags**: every flagged-off v1 feature must stay off and invisible, or be documented in the review notes; no flag may turn on unreviewed functionality.
- **Minors**: decide whether under-18 users can register; DPDP treats them as children.

---

## 17. Index of the reference files

Everything below was copied unchanged from the upstream repo into [`reference/`](reference/).

| File | What it covers |
|---|---|
| `reference/README.md`, `AGENTS.md` | Upstream overview and the release-review checklist for agents |
| `reference/docs/APPLE.md` | Full Apple App Store Review Guidelines rejection map |
| `reference/docs/GOOGLE-PLAY.md` | Full Google Play policy rejection map and 2026 policy rounds |
| `reference/docs/PRE-SUBMISSION-CHECKLIST.md` | The complete ~100-item checklist |
| `reference/docs/MISTAKE-PATTERNS.md` | Root causes, appeal playbook, case studies |
| `reference/docs/BY-APP-TYPE.md` | Rejection map by app type |
| `reference/docs/ADVANCED-2026.md` | Upload-time enforcement, account preconditions, IAP depth |
| `reference/docs/PLATFORM-MECHANICS-2026.md` | FGS types, Play Integrity, Billing v8, Health Connect, deletion URL, CSAM, PCI |
| `reference/docs/CROSS-PLATFORM-FRAMEWORKS.md` | Flutter / React Native / Ionic specific checks |
| `reference/docs/MOBILE-SECURITY-2026.md` | Mobile security best practices |
| `reference/docs/ACCESSIBILITY.md` | Accessibility requirements and checks |
| `reference/docs/EU-REGULATORY-2026.md` | EU legal layer (AI Act, DMA, DSA, EAA, GDPR) |
| `reference/docs/GLOBAL-REGULATORY-2026.md` | US and global legal layer, including India DPDP |
| `reference/docs/REGULATORY-TIMELINE.md`, `REGULATORY-GAP-REPORT-2026.md` | Dated timeline and gap report |
| `reference/docs/ANDROID-POLICY-MIGRATION.md`, `PRIVACY-POLICY-MIGRATION.md`, `SECURITY-POLICY-MIGRATION.md`, `AI-POLICY-MIGRATION.md` | How to migrate an app when a policy changes |
| `reference/docs/MOBILE-PRIVACY-MONITOR-2026.md` | Privacy-requirement monitoring |
| `reference/docs/OTHER-STORES.md` | Samsung, Huawei, Amazon and other stores |
| `reference/docs/GAMBLING-MATRIX.md` | Per-country gambling and loot-box rules |
| `reference/docs/RULING-REGISTER.md` | Court and regulator rulings register |
| `reference/docs/WHAT-THE-SCAN-PROVES.md` | What the automated scan can and cannot prove |
| `reference/docs/FAQ.md`, `questions.md` | Upstream FAQ and question bank |
| `reference/references/rules/*.md` | Every rule by category: android, privacy, payments, metadata, design, performance, safety, entitlements, export |
| `reference/references/guidelines/by-app-type/*.md` | Short per-app-type rule lists |
| `reference/data/rejection-patterns.json` | Machine-readable taxonomy of every rule ID |
| `reference/data/detection-recipes.json` | Detection commands per rule |
| `reference/data/regulatory-deadlines.json` | Machine-readable deadlines |
| `reference/data/ruling-register.json` | Machine-readable rulings |
| `reference/templates/REVIEW-NOTES-TEMPLATE.md`, `app-review-readiness.json` | Review notes and readiness templates |
| `reference/skills/*.SKILL.md` | The upstream audit skills (how to run a full audit) |
