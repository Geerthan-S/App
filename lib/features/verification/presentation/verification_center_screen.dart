/**
 * Doctor Verification Center Screen
 * Hybrid Verification Architecture & Official Council Match Interface
 */

import '../../../core/firebase/app_firebase.dart';
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/status_badge.dart';
import '../../../core/widgets/language_selector_dialog.dart';
import '../../../core/localization/language_provider.dart';
import '../data/verification_repository.dart';
import '../../../core/widgets/onboarding_steps.dart';
import '../../doctor_profile/data/doctor_repository.dart';
import '../../settings/data/account_repository.dart' show callableErrorMessage;
import '../../../core/widgets/workspace_hero.dart';

class VerificationCenterScreen extends ConsumerStatefulWidget {
  const VerificationCenterScreen({super.key});

  @override
  ConsumerState<VerificationCenterScreen> createState() =>
      _VerificationCenterScreenState();
}

class _VerificationCenterScreenState
    extends ConsumerState<VerificationCenterScreen> {
  final _repo = VerificationRepository();
  Map<String, dynamic>? _profile;

  String _caseStatus = 'loading';
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _caseSubscription;
  StreamSubscription<QuerySnapshot<Map<String, dynamic>>>?
  _evidenceSubscription;
  /// The most recent rejected case (the current one, or the one a fresh draft
  /// follows), which the doctor may appeal.
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _rejectedSubscription;
  String? _rejectedCaseId;
  Map<String, dynamic>? _rejectedCase;
  bool _isAppealing = false;
  bool _isSubmitting = false;
  bool _isUploading = false;

  final List<Map<String, dynamic>> _uploadedDocuments = [];

  bool get _canEdit => _caseStatus == 'draft' || _caseStatus == 'needs_information' || _caseStatus == 'not_started';

  /// Submits the case and asks for the registry review in one step, so the
  /// doctor never has to press two buttons in the right order.
  Future<void> _submitForVerification() async {
    setState(() => _isSubmitting = true);
    try {
      if (_caseStatus == 'draft' || _caseStatus == 'needs_information') {
        await _repo.submitCurrentCase();
      }
      final profile = _profile ?? const <String, dynamic>{};
      final result = await _repo.verifyRegistration(
        caseId: await _repo.currentDoctorCaseId(),
        council: profile['council'] as String? ?? '',
        registrationNumber: profile['registrationNo'] as String? ?? '',
        fullName: profile['fullName'] as String? ?? '',
        qualification: profile['qualification'] as String? ?? '',
      );
      if (!mounted) return;
      setState(() => _caseStatus = result.caseStatus);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: AppColors.emerald,
          content: Text('Sent for review. We will notify you when a reviewer decides.'),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(callableErrorMessage(e, 'Could not send for review. Try again.'))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Widget _detailRow(AppColorsExtension colors, String label, Object? value) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 120,
            child: Text(label, style: AppTypography.bodySmall(colors.textMuted)),
          ),
          Expanded(
            child: Text(
              '${value ?? ''}'.isEmpty ? '-' : '$value',
              style: AppTypography.bodyMedium(colors.textPrimary),
            ),
          ),
        ],
      ),
    );
  }

  @override
  void initState() {
    super.initState();
    _loadPersistedCaseStatus();
    DoctorRepository.getProfile().then((p) {
      if (mounted) setState(() => _profile = p);
    });
  }

  Future<void> _loadPersistedCaseStatus() async {
    try {
      final caseId = await _repo.currentDoctorCaseId();
      if (!mounted) return;
      _caseSubscription = AppFirebase.firestore
          .collection('verificationCases')
          .doc(caseId)
          .snapshots()
          .listen(
            (snapshot) {
              if (!mounted) return;
              final data = snapshot.data();
              final status = data?['status'] as String?;
              if (status == 'superseded') {
                // An overturned appeal replaced this draft; follow the new case.
                _caseSubscription?.cancel();
                _evidenceSubscription?.cancel();
                _loadPersistedCaseStatus();
                return;
              }
              setState(() => _caseStatus = status ?? 'not_started');
              _watchRejectedCase(
                status == 'rejected' ? caseId : (status == 'draft' ? (data?['previousCaseId'] as String?) : null),
              );
            },
            onError: (_) {
              if (mounted) setState(() => _caseStatus = 'unavailable');
            },
          );
      final uid = AppFirebase.auth.currentUser?.uid;
      if (uid != null) {
        _evidenceSubscription = AppFirebase.firestore
            .collection('verificationDocuments')
            .where('uploadedBy', isEqualTo: uid)
            .limit(50)
            .snapshots()
            .listen((snapshot) {
              if (!mounted) return;
              final records = snapshot.docs
                  .where((doc) => doc.data()['caseId'] == caseId)
                  .map((doc) {
                    final data = doc.data();
                    return <String, dynamic>{
                      'fileName': 'Evidence ${doc.id.substring(0, 8)}',
                      'size':
                          '${((data['sizeBytes'] as num? ?? 0) / 1024).round()} KB',
                      'scanStatus': data['scanStatus'] ?? 'pending',
                    };
                  })
                  .toList();
              setState(() {
                _uploadedDocuments
                  ..clear()
                  ..addAll(records);
              });
            });
      }
    } catch (_) {
      if (mounted) setState(() => _caseStatus = 'not_started');
    }
  }

  void _watchRejectedCase(String? caseId) {
    if (caseId == _rejectedCaseId) return;
    _rejectedSubscription?.cancel();
    _rejectedCaseId = caseId;
    if (caseId == null) {
      setState(() => _rejectedCase = null);
      return;
    }
    _rejectedSubscription = AppFirebase.firestore
        .collection('verificationCases')
        .doc(caseId)
        .snapshots()
        .listen((snap) {
      if (!mounted) return;
      final data = snap.data();
      setState(() => _rejectedCase = data?['status'] == 'rejected' ? data : null);
    }, onError: (_) {});
  }

  Future<void> _appeal() async {
    final caseId = _rejectedCaseId;
    if (caseId == null) return;
    final statement = await showModalBottomSheet<String>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _AppealSheet(),
    );
    if (statement == null || !mounted) return;
    setState(() => _isAppealing = true);
    try {
      await _repo.submitAppeal(caseId: caseId, statement: statement);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Appeal sent. A different verifier will review it.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(callableErrorMessage(e))));
      }
    } finally {
      if (mounted) setState(() => _isAppealing = false);
    }
  }

  Widget _buildAppealSection(AppColorsExtension colors) {
    final rejected = _rejectedCase;
    if (rejected == null) {
      return Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(Icons.support_agent_rounded, size: 16, color: colors.textMuted),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              'If a verifier rejects your registration, you can appeal it here within 30 days.',
              style: AppTypography.bodySmall(colors.textSecondary),
            ),
          ),
        ],
      );
    }
    final appeal = rejected['appeal'] as Map<String, dynamic>?;
    final decidedAt = (rejected['decidedAt'] as Timestamp?)?.toDate();
    final windowOpen = decidedAt != null && DateTime.now().difference(decidedAt).inDays < 30;
    final reason = rejected['decisionReason'] as String?;
    final String body;
    if (appeal == null) {
      body = windowOpen
          ? 'Your last verification was rejected${reason == null ? '' : ': $reason'}. '
              'If you think this is wrong, appeal within 30 days and a different verifier will review it.'
          : 'The 30-day appeal window for your last rejection has closed. Submit a new verification instead.';
    } else {
      body = switch (appeal['status']) {
        'pending' => 'Your appeal is with a different verifier. We will notify you of the outcome.',
        'overturned' => 'Your appeal was accepted and your verification is back in review.',
        _ => 'Your appeal was reviewed and the original decision stands. Submit a new verification with corrected details.',
      };
    }
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Icon(Icons.gavel_rounded, size: 18),
            const SizedBox(width: 8),
            Text('Appeal', style: AppTypography.headingSmall(colors.textPrimary)),
            const Spacer(),
            if (appeal != null)
              StatusBadge(
                status: appeal['status'] as String? ?? 'pending',
                color: appeal['status'] == 'overturned' ? AppColors.emerald : AppColors.rose,
              ),
          ]),
          const SizedBox(height: AppSpacing.xs),
          Text(body, style: AppTypography.bodySmall(colors.textSecondary)),
          if (appeal == null && windowOpen) ...[
            const SizedBox(height: AppSpacing.sm),
            AppSecondaryButton(
              label: 'Appeal this decision',
              icon: Icons.gavel_rounded,
              isLoading: _isAppealing,
              onPressed: _isAppealing ? null : _appeal,
            ),
          ],
        ],
      ),
    );
  }

  @override
  void dispose() {
    _caseSubscription?.cancel();
    _rejectedSubscription?.cancel();
    _evidenceSubscription?.cancel();
    super.dispose();
  }

  Future<void> _uploadEvidenceDocument() async {
    setState(() => _isUploading = true);
    try {
      final uid = AppFirebase.auth.currentUser?.uid;
      if (uid == null) throw StateError('Sign in first.');
      final uploaded = await _repo.pickAndUploadEvidence(
        caseId: await _repo.currentDoctorCaseId(),
        doctorUid: uid,
      );

      if (mounted) {
        setState(() {
          _isUploading = false;
        });

        if (uploaded != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              backgroundColor: AppColors.emerald,
              content: Text(
                'Document uploaded. Security screening is pending.',
              ),
            ),
          );
        }
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Upload failed. Check your connection and complete onboarding before retrying.',
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isUploading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final loc = ref.watch(localizationProvider);

    return Scaffold(
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(loc.translate('verificationCenter')),
        actions: [
          IconButton(
            icon: const Icon(Icons.translate_rounded),
            tooltip: 'Language Navigation',
            onPressed: () => LanguageSelectorDialog.show(context),
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: AppSpacing.paddingScreen,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_canEdit) ...[
                const OnboardingSteps(current: 3, labelKey: 'stepVerify'),
                const SizedBox(height: AppSpacing.lg),
              ],
              // Case Status Header Card
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          loc.translate('verificationStatus'),
                          style: AppTypography.headingSmall(colors.textPrimary),
                        ),
                        StatusBadge(status: _caseStatus),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Text(
                      _caseStatus == 'approved'
                          ? 'An authorized reviewer approved this verification case.'
                          : _caseStatus == 'needs_information'
                          ? 'A reviewer needs more information. Please upload the requested proof.'
                          : _caseStatus == 'under_review'
                          ? 'Your case is waiting for an authorized reviewer to check the official source.'
                          : _caseStatus == 'loading'
                          ? 'Loading your current verification case.'
                          : _caseStatus == 'unavailable'
                          ? 'Verification status is temporarily unavailable. Please try again.'
                          : 'Complete your doctor profile and submit your evidence for review.',
                      style: AppTypography.bodyMedium(colors.textSecondary),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.lg),

              _StepCard(
                number: 1,
                title: loc.translate('regDetails'),
                done: _profile != null,
                child: _profile == null
                    ? Text(
                        'Finish your doctor profile first.',
                        style: AppTypography.bodyMedium(colors.textSecondary),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _detailRow(colors, 'Name', _profile!['fullName']),
                          _detailRow(colors, 'Council', _profile!['council']),
                          _detailRow(colors, 'Registration no.', _profile!['registrationNo']),
                          _detailRow(colors, 'Qualification', _profile!['qualification']),
                          const SizedBox(height: 4),
                          Text(
                            'These come from your profile. To change them, edit your profile; a change starts a new review.',
                            style: AppTypography.bodySmall(colors.textMuted),
                          ),
                        ],
                      ),
              ),
              const SizedBox(height: AppSpacing.md),
              _StepCard(
                number: 2,
                title: loc.translate('uploadCertificate'),
                done: _uploadedDocuments.isNotEmpty,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      loc.translate('certificateHint'),
                      style: AppTypography.bodyMedium(colors.textSecondary),
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    Row(
                      key: const Key('certificate-why'),
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(Icons.verified_user_rounded, color: colors.accent, size: 18),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            loc.translate('certificateWhy'),
                            style: AppTypography.bodySmall(colors.textPrimary),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.sm),
                    for (final doc in _uploadedDocuments)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Row(
                          children: [
                            Icon(Icons.description_rounded, color: colors.textSecondary, size: 20),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                '${doc['fileName']} · ${doc['size']}',
                                style: AppTypography.bodyMedium(colors.textPrimary),
                              ),
                            ),
                            Text(
                              doc['scanStatus'] == 'clean' ? 'Checked' : 'Checking',
                              style: AppTypography.bodySmall(
                                doc['scanStatus'] == 'clean' ? AppColors.emerald : colors.textMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (_canEdit)
                      AppSecondaryButton(
                        label: loc.translate(_uploadedDocuments.isEmpty ? 'uploadCertButton' : 'addAnotherPage'),
                        isLoading: _isUploading,
                        icon: Icons.upload_file_rounded,
                        foregroundColor: colors.accent,
                        onPressed: _uploadEvidenceDocument,
                      ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              _StepCard(
                number: 3,
                title: loc.translate('sendForReview'),
                done: ['submitted', 'under_review', 'approved'].contains(_caseStatus),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'A reviewer checks your details against the official National Medical Commission or state council register, then approves your profile. You get a notification either way.',
                      style: AppTypography.bodyMedium(colors.textSecondary),
                    ),
                    if (_canEdit) ...[
                      const SizedBox(height: AppSpacing.md),
                      AppButton(
                        label: loc.translate('sendForReview'),
                        isLoading: _isSubmitting,
                        icon: Icons.send_rounded,
                        onPressed: _profile != null && _uploadedDocuments.isNotEmpty
                            ? _submitForVerification
                            : null,
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.lg),

              // Appeal & Human Review Section
              _buildAppealSection(colors),
              const SizedBox(height: AppSpacing.lg),
            ],
          ),
        ),
      ),
    );
  }
}

class _AppealSheet extends StatefulWidget {
  const _AppealSheet();

  @override
  State<_AppealSheet> createState() => _AppealSheetState();
}

class _AppealSheetState extends State<_AppealSheet> {
  final _statement = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _statement.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        AppSpacing.gutter, 0, AppSpacing.gutter, MediaQuery.of(context).viewInsets.bottom + AppSpacing.lg),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Appeal the decision', style: AppTypography.headingMedium(colors.textPrimary)),
          const SizedBox(height: AppSpacing.xs),
          Text(
            'You can appeal once. Your documents carry over; explain what the reviewer missed.',
            style: AppTypography.bodySmall(colors.textSecondary),
          ),
          const SizedBox(height: AppSpacing.md),
          TextField(
            controller: _statement,
            maxLines: 6,
            maxLength: 2000,
            decoration: InputDecoration(hintText: 'Why is the decision wrong?', errorText: _error),
          ),
          const SizedBox(height: AppSpacing.sm),
          AppButton(
            label: 'Send appeal',
            onPressed: () {
              final text = _statement.text.trim();
              if (text.length < 20) {
                setState(() => _error = 'Explain why the decision is wrong (at least 20 characters)');
                return;
              }
              Navigator.pop(context, text);
            },
          ),
        ],
      ),
    );
  }
}

/// One numbered step of the verification checklist.
class _StepCard extends StatelessWidget {
  final int number;
  final String title;
  final bool done;
  final Widget child;

  const _StepCard({required this.number, required this.title, required this.done, required this.child});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 28,
                height: 28,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: done ? AppColors.emerald : colors.accent.withValues(alpha: 0.12),
                ),
                child: done
                    ? const Icon(Icons.check_rounded, size: 16, color: Colors.white)
                    : Text('$number', style: AppTypography.labelBold(colors.accent)),
              ),
              const SizedBox(width: 10),
              Expanded(child: Text(title, style: AppTypography.headingSmall(colors.textPrimary))),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          child,
        ],
      ),
    );
  }
}
