# Healthcare Workforce Platform (Flutter Android + Firebase)

A secure, verified, and auditable healthcare workforce marketplace connecting verified doctors with verified hospitals and clinics.

**Android Package:** `com.geerthan.healthcareworkforce`  
**Firebase Project ID:** `doctor-c7c29`  
**Authoritative Blueprint:** `Healthcare_Workforce_Platform_Phase1_Phase2_Developer_Architecture_v1.0.pdf`

---

## Architecture Summary
- **Mobile Client:** Flutter Android with feature-based screens, GoRouter, Firebase SDK, and Riverpod. Riverpod currently owns app-wide theme/language state and selected screen state; several feature repositories still access Firebase directly.
- **Backend Services:** Cloud Functions v2 (TypeScript), Cloud Firestore, Cloud Storage, Firebase Cloud Messaging, Firebase App Check, Remote Config.
- **Admin Portal:** Modular, responsive Browser Web Portal with Firebase Auth and custom claims.
- **Security & Integrity:** Deny-by-default Security Rules, atomic selection transactions, date-scoped double-booking protection, leased transactional notification outbox, and step-up admin MFA.

---

## Quick Start Guide

### 1. Install dependencies
```sh
flutter pub get
cd functions && npm ci && cd ..
```

### 2. Start Firebase emulators
```powershell
npx firebase-tools emulators:start
```

### 3. Run the Flutter client
```sh
flutter run -d android --dart-define=USE_FIREBASE_EMULATOR=true
```

### 4. Run Cloud Functions checks
```sh
cd functions
npm run build
npm run test:emulator
```

---

## Governance & Architecture Documentation
- [CONSTITUTION.md](CONSTITUTION.md): Non-negotiable engineering laws.
- [AGENTS.md](AGENTS.md): Agent guidelines.
- [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md): Milestone progress tracker and current release blockers.
- [ADR-001](docs/adr/001-firebase-migration-and-concurrency.md): Firebase migration and concurrency strategy.
- [State Machines](docs/architecture/state-machines.md): Detailed lifecycle state machines.
- [Firestore Model](docs/architecture/firestore-model.md): Schema and dictionary.
- [Security Threat Model](docs/security/threat-model.md): Attack vectors and defenses.
- [Firestore Rules Matrix](docs/security/firebase-rule-matrix.md): Access control matrix.
