/**
 * Cloud Functions Entry Point
 * Healthcare Workforce Platform
 */

import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';

// Run every function in Mumbai, next to the Firestore database and the app's users.
// Clients must call the same region (lib/core/config/backend_config.dart, admin/js/app.js).
// maxInstances caps how far a traffic flood can scale (and bill) any single function.
setGlobalOptions({ region: 'asia-south1', maxInstances: 20 });

// Initialize Firebase Admin SDK
initializeApp();

// Auth & Identity
export { recordConsent } from './auth/authFunctions';
export { setCustomClaims, listStaff, createStaffAccount, getSessionPolicy } from './auth/staffFunctions';
export { restrictSignUpProviders } from './auth/blockingFunctions';

// Community reports (rate limited)
export { submitModerationReport, reportDutyMisconduct } from './moderation/reportFunctions';

// Doctors
export { submitDoctorProfile, setProfilePhoto } from './doctors/doctorFunctions';

// Hospitals & Facilities
export { createOrganizationDraft, addFacility, setFacilityLocation, getMyOrganizations, getHospitalProfile } from './hospitals/hospitalFunctions';

// Duties
export { createDuty, publishDuty } from './duties/dutyFunctions';

// Applications
export { applyToDuty, shortlistApplication } from './applications/applicationFunctions';

// Assignments, Selection & Contact Privacy
export { atomicSelectDoctor, confirmAssignment, getAssignmentContact, completeAssignment, cancelAssignment, staffCancelAssignment } from './assignments/assignmentFunctions';
export { expireAssignmentOffers } from './assignments/offerExpiryWorker';

// Verification Engine
export {
  createVerificationCase,
  getVerificationQueue,
  getVerificationCaseDetails,
  submitVerificationCase,
  getEvidenceReadUrl,
  recordVerificationDecision,
  verifyDoctorRegistration,
} from './verification/verificationFunctions';
export { claimVerificationCase, releaseVerificationCase, escalateVerificationCase } from './verification/caseWorkflowFunctions';
export { indexVerificationEvidence, ingestEvidenceScanResult } from './verification/evidenceIngest';

// Notifications: outbox delivery, retry recovery and device registration
export { processNotificationOutbox, retryNotificationOutbox } from './notifications/outboxWorker';
export { registerDeviceToken, unregisterDeviceToken } from './notifications/deviceTokenFunctions';

// Admin & Moderation
export {
  getAdminDashboard,
  getAdminQueues,
  submitModerationAction,
  getAuditLogs,
  getPlatformConfig,
  updatePlatformConfig,
  setFeatureFlag,
} from './admin/adminFunctions';
export {
  listDoctors, getDoctorProfile, listOrganizations, getOrganizationProfile, listDuties,
  setDutyVisibility, setAccountStatus, adminSearch, getDuty,
} from './admin/directoryFunctions';
export {
  getAttentionItems, getSystemHealth, listNotificationOutbox, requeueNotification, listRenewalsDue, sendRenewalReminder,
} from './admin/operationsFunctions';
export { createSupportCase, listSupportCases, getSupportCase, updateSupportCase } from './admin/supportFunctions';

// Feedback & Reviews
export { submitFeedback } from './feedback/feedbackFunctions';
export { getDoctorPublicProfile, getProfileHistory } from './profiles/trackRecord';

// Phase 2 Modules (Gated behind feature flags)
export { createAvailabilityRule, requestDutyReplacement, openDispute } from './phase2/phase2Functions';

// Phase 1 completion (docs/phase1/phase1-completion-spec.md)
export {
  inviteOrgMember, listMyInvitations, respondToInvitation, listOrgMembers, updateOrgMemberRole,
  removeOrgMember, revokeOrgInvitation,
} from './hospitals/teamFunctions';
export {
  exportMyData, submitPrivacyRequest, deleteMyAccount, listMyDevices, signOutEverywhere,
  getNotificationPreferences, updateNotificationPreferences,
} from './account/accountFunctions';
export { submitVerificationAppeal, listVerificationAppeals, decideVerificationAppeal } from './verification/appealFunctions';
export { updateDuty } from './duties/dutyEditFunctions';
export { saveSearch, listSavedSearches, updateSavedSearch, alertSavedSearches } from './search/savedSearchFunctions';
export { scheduledFirestoreExport } from './ops/backupFunctions';

// Doctor–hospital chat and the client-review demo workspace
export { startConversation, sendChatMessage, setConversationBlock, markConversationRead, syncChatWindow } from './chat/chatFunctions';
export {
  seedDemoWorkspace, refreshDemoWorkspace, ensureDemoContent, getDemoWorkspaceStatus, clearDemoWorkspace,
} from './demo/demoFunctions';

// Business modules (docs/business/): QR attendance, payments, plans, last-minute
// confirmation, community channels and the AI assistant.
export { issueAttendanceCode, scanAttendanceCode, acknowledgeAttendance } from './attendance/attendanceFunctions';
export { recordPaymentAction, listPaymentOrders, syncDutyBookingOrder } from './payments/paymentFunctions';
export { startRazorpayPayment, confirmRazorpayPayment, razorpayWebhook, refundRazorpayOrder } from './payments/razorpay';
export { startUpiPayment, bankAlertInbound, getBookingFees, listUnmatchedUpiCredits, resolveUpiCredit } from './payments/upi';
export { setDutyAlertPreferences, releaseDelayedAlerts } from './subscriptions/alertPreferences';
export {
  requestSubscription, grantSubscription, listSubscribers, releaseEarlyAccessDuties, getBusinessFeatures,
} from './subscriptions/subscriptionFunctions';
export {
  setStandbyAvailability, requestLastMinuteConfirmation, acceptLastMinuteDuty, onLastMinuteSearchStarted,
  closeLastMinuteSearches, listStandbyPool, listLastMinuteRequests,
} from './lastMinute/lastMinuteFunctions';
export {
  createChannel, joinChannel, joinChannelByCode, leaveChannel, sendChannelMessage, deleteChannelMessage,
  removeChannelMember, reportChannelMessage, listRecommendedChannels, listChannelReports, moderateChannelReport,
  closeChannel, getChannelInvite, setMemberRole, addChannelMember, updateChannel,
} from './channels/channelFunctions';
export { startDirectThread, sendDirectMessage, blockUser, unblockUser } from './channels/directFunctions';
export {
  markChannelRead, muteChannel, reactToMessage, forwardMessage, searchChannelMessages, pinMessage,
  onChannelMessageCreated, onDirectMessageCreated,
} from './channels/messageFunctions';
export { askAssistant, getAssistantStatus } from './ai/aiFunctions';

// Trust and safety phase (docs/business/). Withdrawals of last-minute requests.
export {
  withdrawLastMinuteRequest, checkWithdrawalReposts, decideLastMinuteApproval, listWithdrawalReviews, decideWithdrawalReview,
} from './lastMinute/withdrawalFunctions';

// Mutual cancellation of confirmed bookings.
export {
  requestAssignmentCancellation, respondToCancellation, expireCancellationRequests, resolveCancellationRequest, listCancellationRequests,
} from './cancellations/cancellationFunctions';

// SOS during a shift and its public tracking page.
export {
  setEmergencyContacts, triggerSos, updateSosLocation, cancelSos, listSosIncidents, acknowledgeSos, resolveSos, purgeSosLocations,
} from './sos/sosFunctions';
export { sosTrack } from './sos/sosTrack';

// Instant payout through a regulated lender: platform side only, no provider connected.
export { requestInstantPayout, acceptKfs, onAssignmentFinancing, listFinancingRequests } from './lending/lendingFunctions';
export { confirmCancellationDuePaid, waiveCancellationDue, listMyCancellationDues } from './cancellations/cancellationDues';
export { markDutyPaid, confirmDutyPayment, proposeOvertime, respondToOvertime } from './assignments/dutyPayments';
export { syncRatingToDuties } from './feedback/feedbackFunctions';
export { recordAssuredDeposit, settleDueFromDeposit } from './assured/assuredDeposits';
export { exportAdminData, saveLead, listLeads, listCancellationDuesAdmin } from './admin/exportFunctions';
