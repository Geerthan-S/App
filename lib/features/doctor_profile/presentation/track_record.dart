import 'package:flutter/material.dart';
import 'review_sheet.dart' show lowRatingReasons;
import 'package:intl/intl.dart';
import '../../../core/widgets/report_sheet.dart';
import '../../../core/widgets/ui_kit.dart' show AssuredBadge, InitialsAvatar;
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/state_views.dart';
import '../data/doctor_repository.dart';
import '../../../core/widgets/workspace_hero.dart';

/// Standing label and colour from the server (`standingOf`).
const _standing = {
  'new': ('New member', AppColors.amber),
  'good': ('Reliable', AppColors.emerald),
  'fair': ('Fair', AppColors.amber),
  'poor': ('Often cancels or rated low', AppColors.rose),
};

const _cancelCategory = {
  'personal': 'personal reason',
  'travel': 'travel problem',
  'schedule': 'schedule clash',
  'duty_changed': 'duty changed',
  'other': 'other reason',
};

/// One line describing how a past duty went, e.g. "Completed on time".
String trackRecordStatusLine(Map<dynamic, dynamic> item) {
  if (item['status'] == 'cancelled') {
    final who = switch (item['cancelledBy']) {
      'doctor' => 'Cancelled by the doctor',
      'poster' => 'Cancelled by the poster',
      _ => 'Withdrawn before confirmation',
    };
    final why = _cancelCategory[item['cancellationCategory']];
    return item['cancelledBy'] != null && why != null ? '$who · $why' : who;
  }
  final late = item['lateMinutes'] as num?;
  final arrival = late != null && late > 0 ? ' · arrived ${late.round()} min late' : '';
  return switch (item['outcome']) {
    'completed_on_time' => 'Completed on time$arrival',
    'completed_delayed' => 'Completed · paid ${item['paymentDaysLate']} days late$arrival',
    'payment_pending' => 'Completed · payment pending$arrival',
    _ => late == null ? 'Completed' : (late > 0 ? 'Completed$arrival' : 'Completed on time'),
  };
}

/// "Member since Mar 2026" from an ISO date, or null.
String? memberSinceLabel(Object? iso) {
  final at = iso is String ? DateTime.tryParse(iso) : null;
  return at == null ? null : 'Member since ${DateFormat('MMM yyyy').format(at.toLocal())}';
}

class _HistoryLine extends StatelessWidget {
  final Map<dynamic, dynamic> item;
  const _HistoryLine(this.item);

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final cancelled = item['status'] == 'cancelled';
    final bad = (cancelled && item['cancelledBy'] != null) ||
        item['outcome'] == 'completed_delayed' || item['outcome'] == 'payment_pending';
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.xs),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            cancelled ? Icons.cancel_rounded : (bad ? Icons.schedule_rounded : Icons.check_circle_outline_rounded),
            size: 18,
            color: cancelled ? AppColors.rose : (bad ? AppColors.amber : AppColors.emerald),
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              [
                if (item['startAt'] != null)
                  DateFormat('d MMM yyyy').format(DateTime.parse(item['startAt'] as String).toLocal()),
                item['specialtyName'] ?? item['facilityName'],
                trackRecordStatusLine(item),
              ].whereType<String>().join(' · '),
              style: AppTypography.bodySmall(cancelled && item['cancelledBy'] != null ? AppColors.rose : colors.textSecondary),
            ),
          ),
        ],
      ),
    );
  }
}

/// Every finished duty behind a profile, newest first, loaded 20 at a time.
class ProfileHistoryScreen extends StatefulWidget {
  final String side; // 'doctor' or 'organization'
  final String id;
  const ProfileHistoryScreen({super.key, required this.side, required this.id});

  @override
  State<ProfileHistoryScreen> createState() => _ProfileHistoryScreenState();
}

class _ProfileHistoryScreenState extends State<ProfileHistoryScreen> {
  final _entries = <Map<dynamic, dynamic>>[];
  String? _cursor;
  bool _loading = true;
  bool _done = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _more();
  }

  Future<void> _more() async {
    setState(() => _loading = true);
    try {
      final page = await DoctorRepository.getProfileHistory(widget.side, widget.id, cursor: _cursor);
      if (!mounted) return;
      setState(() {
        _entries.addAll(((page['entries'] as List?) ?? const []).cast<Map<dynamic, dynamic>>());
        _cursor = page['nextCursor'] as String?;
        _done = _cursor == null;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() { _loading = false; _failed = true; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('Duty history')),
      body: SafeArea(
        child: _entries.isEmpty && !_loading
            ? EmptyStateView(
                icon: _failed ? Icons.error_outline_rounded : Icons.history_rounded,
                title: _failed ? 'History not available' : 'No finished duties yet',
                description: _failed ? 'Check your connection and try again.' : 'Completed and cancelled duties appear here.',
              )
            : ListView(
                padding: AppSpacing.paddingScreen,
                children: [
                  for (final e in _entries) _HistoryLine(e),
                  const SizedBox(height: AppSpacing.md),
                  if (_loading)
                    const Center(child: CircularProgressIndicator())
                  else if (!_done)
                    Center(child: TextButton(onPressed: _more, child: const Text('Load more'))),
                ],
              ),
      ),
    );
  }
}

/// Accept / Call under a profile opened from a duty. Phone numbers are shared
/// only once both sides are confirmed, so Call explains that until then.
class ProfileDecisionBar extends StatelessWidget {
  final String acceptLabel;
  const ProfileDecisionBar({super.key, required this.acceptLabel});

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      minimum: const EdgeInsets.fromLTRB(AppSpacing.gutter, AppSpacing.sm, AppSpacing.gutter, AppSpacing.sm),
      child: Row(
        children: [
          Expanded(
            child: OutlinedButton.icon(
              icon: const Icon(Icons.call_rounded, size: 18),
              label: const Text('Call'),
              onPressed: () => ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                content: Text('Phone numbers are shared once you are both confirmed for the duty.'),
              )),
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            flex: 2,
            child: ElevatedButton(
              onPressed: () => Navigator.of(context).pop(true),
              child: Text(acceptLabel),
            ),
          ),
        ],
      ),
    );
  }
}

/// Counts and the last three duties from `trackRecord` (getDoctorPublicProfile / getHospitalProfile).
class TrackRecordCard extends StatelessWidget {
  final Map<dynamic, dynamic>? trackRecord;
  /// With both set, a "See full history" link opens [ProfileHistoryScreen].
  final String? side;
  final String? id;
  const TrackRecordCard({super.key, required this.trackRecord, this.side, this.id});

  @override
  Widget build(BuildContext context) {
    final record = trackRecord;
    if (record == null) return const SizedBox.shrink();
    final colors = context.appColors;
    final recent = ((record['recent'] as List?) ?? const []).cast<Map<dynamic, dynamic>>();
    final stats = <(String, Object?)>[
      if (record.containsKey('dutiesPosted')) ('Posted', record['dutiesPosted']),
      ('Completed', record['completed']),
      ('Upcoming', record['upcoming']),
      ('Cancelled', record['cancelled']),
    ];

    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text('Track record', style: AppTypography.headingSmall(colors.textPrimary))),
              if (_standing[record['standing']] != null)
                Text(
                  _standing[record['standing']]!.$1,
                  style: AppTypography.labelBold(_standing[record['standing']]!.$2),
                ),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          Row(
            children: [
              for (final (label, value) in stats)
                Expanded(
                  child: Column(
                    children: [
                      Text('${value ?? 0}', style: AppTypography.headingMedium(
                        label == 'Cancelled' && (value as num? ?? 0) > 0 ? AppColors.rose : colors.textPrimary)),
                      Text(label, style: AppTypography.bodySmall(colors.textSecondary)),
                    ],
                  ),
                ),
            ],
          ),
          if (recent.isNotEmpty) ...[
            const Divider(height: AppSpacing.lg),
            Text('Last duties', style: AppTypography.labelBold(colors.textPrimary)),
            for (final item in recent) _HistoryLine(item),
            if (side != null && id != null)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                    builder: (_) => ProfileHistoryScreen(side: side!, id: id!),
                  )),
                  child: const Text('See full history'),
                ),
              ),
          ],
        ],
      ),
    );
  }
}

/// What a hospital sees before selecting a doctor: credentials, track record and reviews.
class DoctorPublicProfileScreen extends StatelessWidget {
  final String doctorId;
  /// Set when opened from a duty: shows Accept / Call, and Accept pops `true`.
  final String? acceptLabel;
  const DoctorPublicProfileScreen({super.key, required this.doctorId, this.acceptLabel});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('Doctor profile')),
      bottomNavigationBar: acceptLabel == null ? null : ProfileDecisionBar(acceptLabel: acceptLabel!),
      body: SafeArea(
        child: FutureBuilder<Map<String, dynamic>>(
          future: DoctorRepository.getDoctorPublicProfile(doctorId),
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            final profile = snap.data;
            if (profile == null) {
              return const EmptyStateView(
                icon: Icons.error_outline_rounded,
                title: 'Profile not available',
                description: 'This doctor profile could not be loaded.',
              );
            }
            final record = profile['trackRecord'] as Map?;
            final rating = record?['rating'] as Map?;
            final reviews = ((profile['reviews'] as List?) ?? const []).cast<Map<dynamic, dynamic>>();
            return ListView(
              padding: AppSpacing.paddingScreen,
              children: [
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        InitialsAvatar(
                          name: '${profile['fullName']}',
                          size: 52,
                          fallback: 'Dr',
                          photoPath: profile['photoPath'] as String?,
                        ),
                        const SizedBox(width: 12),
                        Flexible(child: Text('${profile['fullName']}', style: AppTypography.headingMedium(colors.textPrimary))),
                        const SizedBox(width: 4),
                        const Icon(Icons.verified_rounded, color: AppColors.emerald, size: 18),
                      ]),
                      const SizedBox(height: 2),
                      Text(
                        [
                          profile['qualification'],
                          profile['primarySpecialty'],
                          if (profile['yearsOfExperience'] != null) '${profile['yearsOfExperience']} yrs',
                        ].whereType<String>().join(' · '),
                        style: AppTypography.bodySmall(colors.textSecondary),
                      ),
                      if (memberSinceLabel(profile['memberSince']) != null)
                        Text(memberSinceLabel(profile['memberSince'])!,
                            style: AppTypography.bodySmall(colors.textSecondary)),
                      if (profile['assured'] == true) const AssuredBadge(),
                      if (rating?['average'] != null) ...[
                        const SizedBox(height: AppSpacing.sm),
                        Row(children: [
                          const Icon(Icons.star_rounded, color: AppColors.amber, size: 18),
                          const SizedBox(width: 4),
                          Text('${rating!['average']} (${rating['count']} reviews)',
                              style: AppTypography.labelBold(colors.textPrimary)),
                        ]),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                TrackRecordCard(trackRecord: record, side: 'doctor', id: doctorId),
                const SizedBox(height: AppSpacing.md),
                Text(reviews.isEmpty ? 'No reviews yet' : 'Reviews (${reviews.length})',
                    style: AppTypography.headingSmall(colors.textPrimary)),
                for (final r in reviews)
                  AppCard(
                    margin: const EdgeInsets.only(top: AppSpacing.sm),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Flexible(child: Text('${r['reviewer']}', style: AppTypography.labelBold(colors.textPrimary))),
                            Row(children: List.generate(
                              (r['rating'] as num?)?.toInt() ?? 0,
                              (_) => const Icon(Icons.star_rounded, color: AppColors.amber, size: 14),
                            )),
                          ],
                        ),
                        if (lowRatingReasons[r['lowRatingReason']] != null) ...[
                          const SizedBox(height: 4),
                          Text(lowRatingReasons[r['lowRatingReason']]!, style: AppTypography.labelBold(AppColors.rose)),
                        ],
                        const SizedBox(height: 4),
                        Text('${r['comment']}', style: AppTypography.bodyMedium(colors.textSecondary)),
                        ReportReviewButton(feedbackId: r['feedbackId']),
                      ],
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
