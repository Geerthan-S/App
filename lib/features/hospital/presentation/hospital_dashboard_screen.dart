import '../../../core/firebase/app_firebase.dart';
import '../../business/presentation/hospital_shifts_section.dart';
import '../../business/presentation/last_minute_button.dart';
import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/widgets/workspace_hero.dart';
import '../../doctor_profile/presentation/review_sheet.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/status_badge.dart';
import '../../../core/widgets/state_views.dart';
import '../../../core/widgets/language_selector_dialog.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../home/presentation/home_screen.dart' show NotificationBell;
import '../../chat/presentation/chats_screen.dart' show ChatButton;
import '../../../core/localization/language_provider.dart';
import '../data/hospital_repository.dart';
import 'edit_duty_sheet.dart';
import 'hospital_profile_screen.dart' show TestingModeBanner;
import 'current_hospital.dart';
import '../../doctor_profile/presentation/track_record.dart' show DoctorPublicProfileScreen;
import '../../../core/services/demo_content_service.dart';
import '../../../core/errors/error_envelope.dart';
import '../../../core/config/backend_config.dart';
import '../../business/presentation/booking_fee_note.dart';
import '../../business/presentation/booking_cancellation.dart' show CancellationDuesCard;
import '../../business/presentation/duty_pay_panel.dart';
import '../../business/data/cancellation_repository.dart' show BookingSide;

class HospitalDashboardScreen extends ConsumerStatefulWidget {
  const HospitalDashboardScreen({super.key});

  @override
  ConsumerState<HospitalDashboardScreen> createState() =>
      _HospitalDashboardScreenState();
}

class _HospitalDashboardScreenState
    extends ConsumerState<HospitalDashboardScreen> {
  List<Map<String, dynamic>> _organizations = [];
  String? _selectedOrgId;
  String _selectedOrgName = '';
  bool _loadingOrgs = true;
  String? _testingNotice;

  Map<String, dynamic>? get _selectedOrg =>
      _organizations.where((o) => o['organizationId'] == _selectedOrgId).firstOrNull;

  @override
  void initState() {
    super.initState();
    _loadOrgs();
  }

  void _publishSelection() => currentHospital.value =
      _selectedOrgId == null ? null : (id: _selectedOrgId!, name: _selectedOrgName);

  Future<void> _loadOrgs() async {
    try {
      final result = await BackendConfig.functions
          .httpsCallable('getMyOrganizations')
          .call<Map<String, dynamic>>();
      final orgs = (result.data['organizations'] as List<dynamic>? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (mounted) {
        setState(() {
          _organizations = orgs;
          _testingNotice = (result.data['verificationPolicy'] as Map?)?['testingModeNotice'] as String?;
          if (orgs.isNotEmpty) {
            final keep = orgs.where((o) => o['organizationId'] == _selectedOrgId).firstOrNull;
            final org = keep ?? orgs.first;
            _selectedOrgId = org['organizationId'] as String?;
            _selectedOrgName =
                org['displayName'] as String? ??
                org['legalName'] as String? ??
                'My Organization';
          }
          _loadingOrgs = false;
        });
        _publishSelection();
      }
      // Client-review sample chats and applicants (no-op unless enabled).
      if (orgs.isNotEmpty) unawaited(DemoContentService.ensure());
    } catch (_) {
      if (mounted) setState(() => _loadingOrgs = false);
    }
  }

  Future<void> _showApplicantsSheet(String dutyId) async {
    final colors = context.appColors;
    List<Map<String, dynamic>> applicants = [];
    bool loading = true;
    bool requested = false;
    bool loadFailed = false;

    showModalBottomSheet<void>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setSheet) {
            if (loading && !requested) {
              requested = true;
              HospitalRepository.getApplicationsForDuty(dutyId)
                  .then((apps) {
                    setSheet(() {
                      applicants = apps;
                      loading = false;
                    });
                  })
                  .catchError((Object _) {
                    setSheet(() {
                      loadFailed = true;
                      loading = false;
                    });
                  });
            }
            return Padding(
              padding: AppSpacing.paddingScreen,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        'Review Applicants',
                        style: AppTypography.headingSmall(colors.textPrimary),
                      ),
                      IconButton(
                        icon: Icon(
                          Icons.close_rounded,
                          color: colors.textMuted,
                        ),
                        onPressed: () => Navigator.pop(ctx),
                      ),
                    ],
                  ),
                  Text(
                    'Selecting a candidate atomically reserves a seat and sends a time-limited offer.',
                    style: AppTypography.bodySmall(colors.textMuted),
                  ),
                  const SizedBox(height: AppSpacing.md),
                  if (loading)
                    const Center(child: CircularProgressIndicator())
                  else if (loadFailed)
                    Text(
                      'Could not load applicants. Close and try again.',
                      style: AppTypography.bodyMedium(AppColors.rose),
                    )
                  else if (applicants.isEmpty)
                    Text(
                      'No applicants yet.',
                      style: AppTypography.bodyMedium(colors.textMuted),
                    )
                  else
                    ...applicants.map(
                      (app) => AppCard(
                        margin: const EdgeInsets.only(bottom: 12),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                CircleAvatar(
                                  radius: 22,
                                  backgroundColor: colors.surfaceElevated,
                                  child: Text(
                                    (app['name'] as String)
                                        .split(' ')
                                        .last
                                        .substring(0, 1),
                                    style: AppTypography.labelBold(
                                      colors.textPrimary,
                                    ).copyWith(fontSize: 15),
                                  ),
                                ),
                                const SizedBox(width: AppSpacing.sm),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Text(
                                            app['name'] as String,
                                            style: AppTypography.labelBold(
                                              colors.textPrimary,
                                            ),
                                          ),
                                          const SizedBox(width: 4),
                                          if (app['isVerified'] == true)
                                            const Icon(
                                              Icons.verified_rounded,
                                              color: AppColors.emerald,
                                              size: 14,
                                            ),
                                        ],
                                      ),
                                      Text(
                                        '${app['regNo']} • ${app['qualification']}',
                                        style: AppTypography.bodySmall(
                                          colors.textMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                            if ((app['note'] as String).isNotEmpty) ...[
                              const SizedBox(height: AppSpacing.sm),
                              Text(
                                '"${app['note']}"',
                                style: AppTypography.bodySmall(
                                  colors.textSecondary,
                                ),
                              ),
                            ],
                            const SizedBox(height: AppSpacing.sm),
                            Wrap(
                              alignment: WrapAlignment.end,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                TextButton.icon(
                                  icon: const Icon(Icons.person_outline_rounded, size: 16),
                                  label: const Text('Profile'),
                                  onPressed: () async {
                                    final accepted = await Navigator.of(context).push<bool>(MaterialPageRoute(
                                      builder: (_) => DoctorPublicProfileScreen(
                                        doctorId: app['doctorId'] as String,
                                        acceptLabel: 'Select this doctor',
                                      ),
                                    ));
                                    if (accepted != true || !ctx.mounted) return;
                                    Navigator.pop(ctx);
                                    await _selectDoctor(
                                      dutyId,
                                      app['doctorId'] as String,
                                      app['name'] as String,
                                    );
                                  },
                                ),
                                const SizedBox(width: 8),
                                ElevatedButton(
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: AppColors.emerald,
                                    foregroundColor: Colors.white,
                                  ),
                                  onPressed: () async {
                                    Navigator.pop(ctx);
                                    await _selectDoctor(
                                      dutyId,
                                      app['doctorId'] as String,
                                      app['name'] as String,
                                    );
                                  },
                                  child: const Text('Select Candidate'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  const BookingFeeNote(hospital: true),
                  const SizedBox(height: AppSpacing.md),
                ],
              ),
            );
          },
        );
      },
    );
  }

  Future<void> _selectDoctor(
    String dutyId,
    String doctorId,
    String doctorName,
  ) async {
    try {
      await HospitalRepository.selectDoctor(dutyId, doctorId);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: AppColors.emerald,
            content: Text(
              'Offer sent to $doctorName. It expires if not confirmed in time.',
            ),
          ),
        );
      }
    } on FirebaseFunctionsException catch (e) {
      if (mounted) {
        final msg = e.domainCode == 'DUTY_CAPACITY_FILLED'
            ? 'Duty is already fully filled.'
            : e.message ?? 'Selection failed. Try again.';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(backgroundColor: AppColors.rose, content: Text(msg)),
        );
      }
    }
  }

  void _showReviewModal(Map<String, dynamic> assignment) => showReviewSheet(
    context,
    title: 'Review doctor',
    subtitle:
        'Rate ${assignment['doctorName']} for their duty at ${assignment['facilityName']}',
    hint: 'Share your experience with this doctor...',
    targetId: assignment['doctorId'] as String,
    targetType: 'doctor',
    assignmentId: assignment['assignmentId'] as String,
  );

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final loc = ref.watch(localizationProvider);

    if (_loadingOrgs) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }

    if (_selectedOrgId == null) {
      return Scaffold(
        appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(loc.translate('hospitalOperations'))),
        body: EmptyStateView(
          icon: Icons.apartment_rounded,
          title: 'Register your hospital',
          description:
              'Add your hospital and submit it for verification. Once approved you can post duties and hire doctors. '
              'Invited by a hospital? Accept it in Settings › Hospital invitations.',
          actionLabel: 'Set up hospital',
          // Reload on return so the new organization appears straight away.
          onAction: () async {
            await context.push('/hospital-profile');
            if (mounted) _loadOrgs();
          },
        ),
      );
    }

    final verified = _selectedOrg?['verificationState'] == 'approved';
    final solo = _selectedOrg?['organizationType'] == 'solo_practice';
    return Scaffold(
      backgroundColor: colors.bg,
      body: WorkspaceCanvas(
        child: SingleChildScrollView(
          padding: const EdgeInsets.only(bottom: AppSpacing.navBarClearance),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              StreamBuilder<List<Map<String, dynamic>>>(
                stream: HospitalRepository.watchOrgDuties(_selectedOrgId!),
                builder: (context, snap) {
                  final duties = snap.data ?? const [];
                  final open = duties.fold<int>(0, (n, d) => n + ((d['remainingHeadcount'] as num?)?.toInt() ?? 0));
                  final filled = duties.fold<int>(
                    0,
                    (n, d) => n + (((d['headcount'] as num?)?.toInt() ?? 0) - ((d['remainingHeadcount'] as num?)?.toInt() ?? 0)),
                  );
                  return WorkspaceHero(
                    // Same header language as the doctor home: avatar, round actions, live headline.
                    topRow: Row(
                      children: [
                        Semantics(
                          button: true,
                          label: 'Hospital profile',
                          child: GestureDetector(
                            onTap: () async {
                              await context.push('/hospital-profile');
                              if (mounted) _loadOrgs();
                            },
                            child: InitialsAvatar(name: _selectedOrgName, size: 44),
                          ),
                        ),
                        const Spacer(),
                        CircleIconButton(
                          icon: Icons.translate_rounded,
                          tooltip: 'Language',
                          onPressed: () => LanguageSelectorDialog.show(context),
                        ),
                        const SizedBox(width: 8),
                        const ChatButton(),
                        const SizedBox(width: 8),
                        const NotificationBell(),
                      ],
                    ),
                    eyebrow: _organizations.length > 1
                        ? DropdownButtonFormField<String>(
                            initialValue: _selectedOrgId,
                            decoration: const InputDecoration(labelText: 'Organization'),
                            items: _organizations
                                .map(
                                  (o) => DropdownMenuItem<String>(
                                    value: o['organizationId'] as String,
                                    child: Text(o['displayName'] as String? ?? o['legalName'] as String? ?? ''),
                                  ),
                                )
                                .toList(),
                            onChanged: (v) => setState(() {
                              _selectedOrgId = v;
                              final org = _organizations.firstWhere((o) => o['organizationId'] == v, orElse: () => {});
                              _selectedOrgName = org['displayName'] as String? ?? org['legalName'] as String? ?? '';
                              _publishSelection();
                            }),
                          )
                        : Builder(
                            builder: (context) => Row(
                              children: [
                                Flexible(
                                  child: Text(
                                    _selectedOrgName,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: AppTypography.bodyMedium(context.appColors.textSecondary).copyWith(fontSize: 14),
                                  ),
                                ),
                                const SizedBox(width: 6),
                                if (verified) const VerifiedMark(),
                              ],
                            ),
                          ),
                    headline: '${duties.length} ${duties.length == 1 ? 'duty' : 'duties'} posted',
                    subline: open == 0 ? 'All positions filled' : '$open ${open == 1 ? 'position' : 'positions'} open',
                    stats: [
                      HeroStat('$open', 'Open slots'),
                      HeroStat('$filled', 'Filled'),
                      HeroStat('${duties.length}', 'Posted'),
                    ],
                  );
                },
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.gutter),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
              if (!verified)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(
                    solo ? 'Doctor verification pending' : 'Hospital verification pending',
                    style: AppTypography.bodySmall(AppColors.amber),
                  ),
                ),
              const SizedBox(height: AppSpacing.lg),

              if (_testingNotice != null) TestingModeBanner(message: _testingNotice!),
              const CancellationDuesCard(padding: EdgeInsets.only(bottom: AppSpacing.md)),
              if (_selectedOrg != null && _selectedOrg!['verificationState'] != 'approved')
                _VerificationCallout(
                  caseId: _selectedOrg!['verificationCaseId'] as String?,
                  onOpen: () async {
                    await context.push('/hospital-profile');
                    if (mounted) _loadOrgs();
                  },
                ),
              AppButton(
                label: loc.translate('postDuty'),
                icon: Icons.add_circle_outline_rounded,
                onPressed: () => context.push('/create-duty'),
              ),
              const SizedBox(height: AppSpacing.lg),

              // Active duties
              SectionHeader(title: loc.translate('activeDuties')),
              const SizedBox(height: AppSpacing.sm),
              StreamBuilder<List<Map<String, dynamic>>>(
                stream: HospitalRepository.watchOrgDuties(_selectedOrgId!),
                builder: (context, snap) {
                  if (snap.connectionState == ConnectionState.waiting) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  final duties = snap.data ?? [];
                  if (duties.isEmpty) {
                    return AppCard(
                      child: Text(
                        'No duties posted yet.',
                        style: AppTypography.bodyMedium(colors.textMuted),
                      ),
                    );
                  }
                  return ListView.separated(
                    shrinkWrap: true,
                    // A nested list must not add the status-bar inset again.
                    padding: EdgeInsets.zero,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: duties.length,
                    separatorBuilder: (_, __) =>
                        const SizedBox(height: AppSpacing.sm),
                    itemBuilder: (context, i) {
                      final duty = duties[i];
                      return AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Expanded(
                                  child: Text(
                                    duty['specialtyName'] as String,
                                    style: AppTypography.headingSmall(
                                      colors.textPrimary,
                                    ),
                                  ),
                                ),
                                StatusBadge(status: duty['status'] as String),
                                if (const ['draft', 'published', 'early_access', 'paused'].contains(duty['status']))
                                  IconButton(
                                    tooltip: 'Edit duty',
                                    visualDensity: VisualDensity.compact,
                                    icon: const Icon(Icons.edit_rounded, size: 18),
                                    onPressed: () async {
                                      final message = await EditDutySheet.show(context, duty);
                                      if (message != null && context.mounted) {
                                        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
                                      }
                                    },
                                  ),
                              ],
                            ),
                            const SizedBox(height: 2),
                            Text(
                              duty['department'] as String,
                              style: AppTypography.bodySmall(colors.textMuted),
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              duty['timing'] as String,
                              style: AppTypography.bodyMedium(
                                colors.textSecondary,
                              ),
                            ),
                            const SizedBox(height: AppSpacing.sm),
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Builder(builder: (_) {
                                  final open = (duty['remainingHeadcount'] as num?)?.toInt() ?? 0;
                                  return Text(
                                    open == 0 ? 'All slots filled' : '$open ${open == 1 ? 'slot' : 'slots'} open',
                                    style: AppTypography.bodySmall(open == 0 ? colors.textMuted : AppColors.amber),
                                  );
                                }),
                                OutlinedButton.icon(
                                  icon: const Icon(
                                    Icons.people_outline_rounded,
                                    size: 16,
                                  ),
                                  label: Text(
                                    loc.translate('reviewApplicants'),
                                  ),
                                  style: OutlinedButton.styleFrom(
                                    side: BorderSide(color: colors.border),
                                    foregroundColor: colors.textPrimary,
                                  ),
                                  onPressed: () => _showApplicantsSheet(
                                    duty['dutyId'] as String,
                                  ),
                                ),
                              ],
                            ),
                            if (LastMinuteButton.applies(duty))
                              Align(
                                alignment: Alignment.centerRight,
                                child: LastMinuteButton(duty: duty),
                              ),
                          ],
                        ),
                      );
                    },
                  );
                },
              ),
              const SizedBox(height: AppSpacing.lg),

              HospitalShiftsSection(organizationId: _selectedOrgId!),
              const SizedBox(height: AppSpacing.lg),

              // Completed assignments — review doctors
              const SectionHeader(title: 'Completed duties'),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Leave a review for doctors after their shift ends.',
                style: AppTypography.bodySmall(colors.textMuted),
              ),
              const SizedBox(height: AppSpacing.sm),
              StreamBuilder<List<Map<String, dynamic>>>(
                stream: HospitalRepository.watchOrgAssignments(_selectedOrgId!),
                builder: (context, snap) {
                  final all = snap.data ?? [];
                  final completed = all
                      .where((a) => a['status'] == 'completed')
                      .toList();
                  if (completed.isEmpty) {
                    return AppCard(
                      child: Text(
                        'No completed assignments yet.',
                        style: AppTypography.bodyMedium(colors.textMuted),
                      ),
                    );
                  }
                  return ListView.separated(
                    shrinkWrap: true,
                    // A nested list must not add the status-bar inset again.
                    padding: EdgeInsets.zero,
                    physics: const NeverScrollableScrollPhysics(),
                    itemCount: completed.length,
                    separatorBuilder: (_, __) =>
                        const SizedBox(height: AppSpacing.sm),
                    itemBuilder: (context, i) {
                      final asg = completed[i];
                      return AppCard(
                        child: Row(
                          children: [
                            CircleAvatar(
                              backgroundColor: AppColors.emerald.withValues(
                                alpha: 0.1,
                              ),
                              child: const Icon(
                                Icons.check_circle_rounded,
                                color: AppColors.emerald,
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    asg['doctorName'] as String,
                                    style: AppTypography.labelBold(
                                      colors.textPrimary,
                                    ),
                                  ),
                                  Text(
                                    '${asg['specialtyName']} • ${asg['startAt']}',
                                    style: AppTypography.bodySmall(
                                      colors.textMuted,
                                    ),
                                  ),
                                  if ((asg['assignmentId'] as String?) != null)
                                    DutyPayPanel(
                                      assignmentId: asg['assignmentId'] as String,
                                      side: BookingSide.poster,
                                    ),
                                ],
                              ),
                            ),
                            OutlinedButton(
                              style: OutlinedButton.styleFrom(
                                foregroundColor: colors.accent,
                              ),
                              onPressed: () => _showReviewModal(asg),
                              child: const Text('Review'),
                            ),
                          ],
                        ),
                      );
                    },
                  );
                },
              ),
              const SizedBox(height: AppSpacing.lg),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Shown until the hospital is approved: where verification stands and how to finish it.
class _VerificationCallout extends StatelessWidget {
  final String? caseId;
  final VoidCallback onOpen;

  const _VerificationCallout({required this.caseId, required this.onOpen});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final stream = caseId == null
        ? Stream<String>.value('draft')
        : AppFirebase.firestore.collection('verificationCases').doc(caseId).snapshots()
            .map((d) => d.data()?['status'] as String? ?? 'draft');
    return StreamBuilder<String>(
      stream: stream,
      builder: (context, snap) {
        final status = snap.data ?? 'draft';
        final (title, body, action) = switch (status) {
          'submitted' || 'under_review' => (
              'Verification in review',
              'A meDiAC admin is checking your hospital. You can prepare draft duties; publishing unlocks once approved.',
              'View status',
            ),
          'needs_information' => ('More information needed', 'The reviewer asked for changes before approving your hospital.', 'See what is needed'),
          'rejected' => ('Verification not approved', 'See the reason and how to appeal.', 'View details'),
          _ => ('Finish verifying your hospital', 'Submit your hospital for review to publish duties and select doctors.', 'Continue'),
        };
        return Container(
          margin: const EdgeInsets.only(bottom: AppSpacing.md),
          padding: const EdgeInsets.all(AppSpacing.md),
          decoration: BoxDecoration(
            color: colors.surface,
            border: Border.all(color: AppColors.amber.withValues(alpha: 0.6)),
            borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              const Icon(Icons.verified_user_rounded, color: AppColors.amber, size: 20),
              const SizedBox(width: 8),
              Expanded(child: Text(title, style: AppTypography.headingSmall(colors.textPrimary))),
            ]),
            const SizedBox(height: 4),
            Text(body, style: AppTypography.bodySmall(colors.textSecondary)),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(onPressed: onOpen, child: Text(action)),
            ),
          ]),
        );
      },
    );
  }
}
