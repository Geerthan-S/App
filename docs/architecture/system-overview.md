# System Overview & Context Architecture

## 1. Executive Summary
The **Healthcare Workforce Platform** (`com.geerthan.healthcareworkforce`) is a mobile-first, permissioned, auditable marketplace connecting verified healthcare professionals (doctors) with verified healthcare facilities (hospitals and clinics). It replaces unstructured, unsafe communication channels (WhatsApp/Telegram groups) with a robust, structured digital system ensuring verified identities, atomic shift selections, double-booking prevention, auditable contact disclosures, and operational trust.

---

## 2. System Context & Boundaries

```mermaid
graph TB
    subgraph Users
        DOC[Verified Doctor<br/>Flutter Android]
        HOSP[Hospital Staff / Admin<br/>Flutter Android / Web]
        VERIF[Verification Admin<br/>Admin Web Portal]
        SUPP[Support Admin<br/>Admin Web Portal]
        SUPER[Super Admin<br/>Admin Web Portal]
    end

    subgraph Platform Services
        AUTH[Firebase Auth<br/>Phone OTP + Claims]
        GATEWAY[Cloud Functions API<br/>TypeScript v2]
        STORE[(Cloud Firestore)]
        BLOB[(Cloud Storage<br/>Private Buckets)]
        OUTBOX[Outbox Worker]
        FCM[Firebase Cloud Messaging]
    end

    subgraph External Integrations
        NMC[Medical Council Registry<br/>Verification Adapter]
        MAPS[Google Maps Intent<br/>Navigation Hand-off]
    end

    DOC --> AUTH
    DOC --> GATEWAY
    DOC --> BLOB
    DOC --> MAPS

    HOSP --> AUTH
    HOSP --> GATEWAY
    HOSP --> BLOB

    VERIF --> AUTH
    VERIF --> GATEWAY
    VERIF --> NMC

    SUPP --> AUTH
    SUPP --> GATEWAY

    SUPER --> AUTH
    SUPER --> GATEWAY

    GATEWAY --> STORE
    GATEWAY --> BLOB
    GATEWAY --> OUTBOX
    OUTBOX --> FCM
```

---

## 3. Core Architectural Tenets
1. **Server-Owned Business State**: Sensitive lifecycle state is changed by Cloud Functions and constrained by Firestore/Storage rules. Flutter screens are grouped by feature; repositories currently call Firebase SDKs directly, and Riverpod use is concentrated in app-wide preferences and selected screens. New feature state should be exposed through typed Riverpod providers before expanding direct SDK access.
2. **Strict Privacy Minimization**: Direct phone numbers and personal emails are never exposed on public marketplace cards. They are resolved on-demand via authenticated server functions only after a confirmed assignment and active contact grant exist.
3. **Immutability of Historical Facts**: Application snapshots, duty terms snapshots, assignment event streams, and audit logs are append-only and never overwritten when user profiles change.
4. **Canonical Server Validation**: Firebase client caching can support read continuity, but the app does not yet provide a consistent optimistic/offline mutation layer. Server functions remain authoritative for business mutations; offline write behavior must be defined per feature before it is presented as supported.

## 4. Client architecture status

The current Flutter code is feature-organized, but it is not yet a fully layered
Clean Architecture implementation. Firebase repositories are commonly static
classes referenced by presentation widgets, while Riverpod is used mainly for
theme/language preferences and selected state. This keeps server authorization
intact, but it couples screens to Firebase and makes isolated presentation and
domain tests harder. Future feature work should inject repository interfaces
through Riverpod providers and keep business rules in domain/application
services. Migrate existing features incrementally when they are changed; avoid a
large behavior-only rewrite.
