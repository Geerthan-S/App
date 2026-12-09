# Evidence malware scanning

Status: the platform side and the scanner (`scanner/`, ClamAV on Cloud Run) are
built and tested. Deploying the scanner is an owner action (below); until then
approvals stay blocked, which is the safe default.

## What the platform does

1. `indexVerificationEvidence` (Storage finalize trigger) records every upload
   under `verificationDocuments/{sha256(bucket/objectKey)}` with the object
   `generation`, the file's `sha256`, a signature check, and `scanStatus: pending`.
   Uploads for closed cases (approved, rejected, superseded, …) are recorded as
   `rejected` with `rejectionReason: CASE_CLOSED`.
2. A trusted scanner publishes one message per scanned object to the Pub/Sub
   topic `evidence-scan-results`. `ingestEvidenceScanResult` validates it
   (`ScanResultMessageSchema` in `functions/src/verification/malwareScannerAdapter.ts`)
   and applies it only if `bucket`, `objectKey`, `generation` **and** `sha256`
   match the indexed record. Anything else is ignored and the evidence stays untrusted.
3. Evidence counts as trusted only when `scanStatus == 'clean'` and
   `scannedGeneration == generation`. `recordVerificationDecision` refuses
   approval unless every document on the case is trusted, reading the evidence
   set inside the decision transaction, and records the reviewed document IDs,
   hashes and generations on the `verificationChecks` record.
4. `getEvidenceReadUrl` signs URLs pinned to the scanned generation, so a
   replaced object is never served.

Storage rules accept evidence only while a case is `draft` or `needs_information`,
so the evidence set cannot change while a verifier is reviewing it.

## Message contract

```json
{
  "documentId": "<64 hex: sha256 of bucket/objectKey>",
  "bucket": "<bucket>",
  "objectKey": "verification/doctor/<uid>/<caseId>/<uuid>.pdf",
  "generation": "<object generation as a decimal string>",
  "sha256": "<64 hex sha256 of the scanned bytes>",
  "verdict": "clean | infected | error",
  "scannerId": "<scanner identity>",
  "engineVersion": "<optional>",
  "scannedAt": "<ISO-8601>",
  "details": "<optional, max 1000 chars>"
}
```

`error` verdicts are logged in `verificationDocuments/{id}/scanAttempts` and
leave the document `pending` so the scanner can retry.

## Deploying the scanner (owner action, once)

`scanner/` is a container with ClamAV (signatures refreshed at every start) and
a small Node server. Eventarc posts each upload's finalize event to it; it
downloads the object **at that generation**, scans it, and publishes the
message above. Errors return 500 so Eventarc retries; the document stays `pending`.

Needs the gcloud CLI and the Blaze plan. Region and project as in production:

```sh
P=doctor-c7c29; R=asia-south1; B=doctor-c7c29.firebasestorage.app
SA=evidence-scanner@$P.iam.gserviceaccount.com

gcloud services enable run.googleapis.com eventarc.googleapis.com pubsub.googleapis.com cloudbuild.googleapis.com --project $P
gcloud pubsub topics create evidence-scan-results --project $P   # skip if functions deploy created it
gcloud iam service-accounts create evidence-scanner --project $P

# Read the evidence bucket, publish results — nothing else.
gcloud storage buckets add-iam-policy-binding gs://$B --member serviceAccount:$SA --role roles/storage.objectViewer
gcloud pubsub topics add-iam-policy-binding evidence-scan-results --project $P --member serviceAccount:$SA --role roles/pubsub.publisher

gcloud run deploy evidence-scanner --source scanner --project $P --region $R \
  --service-account $SA --no-allow-unauthenticated \
  --memory 4Gi --cpu 2 --concurrency 4 --max-instances 3 --timeout 300

# Storage's own agent must be able to publish Eventarc events.
GCS_SA=$(gcloud storage service-agent --project $P)
gcloud projects add-iam-policy-binding $P --member serviceAccount:$GCS_SA --role roles/pubsub.publisher
gcloud run services add-iam-policy-binding evidence-scanner --project $P --region $R --member serviceAccount:$SA --role roles/run.invoker
gcloud projects add-iam-policy-binding $P --member serviceAccount:$SA --role roles/eventarc.eventReceiver

gcloud eventarc triggers create evidence-scan --project $P --location $R \
  --destination-run-service evidence-scanner --destination-run-region $R \
  --event-filters type=google.cloud.storage.object.v1.finalized --event-filters bucket=$B \
  --service-account $SA
```

If the bucket is not in `asia-south1`, use the bucket's location for the trigger
(`gcloud storage buckets describe gs://$B --format='value(location)'`).

**Check it**: upload a document as a test doctor; within a minute the case in
Admin › Verification shows the document as clean. Logs: Cloud Run › evidence-scanner.
To test detection, upload a `.pdf` whose content is the EICAR test string: it
must show as infected and the case cannot be approved.

**Tests**: `cd scanner && npm test` (unit). The real-ClamAV test runs inside the image:
`docker build -t hf-scanner scanner` then run `node --test` in it with `RUN_CLAMD_TEST=1` after starting `clamd`.

## Still open (owner action)

- Quarantine/retention for `infected` objects (today they stay in the bucket, unreadable to everyone except via staff tooling, and can never be approved).
- Only the scanner's service account should hold `roles/pubsub.publisher` on
  `evidence-scan-results`. Eventarc needs Storage's Google-managed agent to have
  it project-wide; that agent only publishes object notifications, which fail
  the strict result schema, so it cannot fake a verdict. No person or other
  service account should have a project-wide publisher role.
