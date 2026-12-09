import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/state_views.dart';
import '../data/doctor_repository.dart';

/// One line describing how a past duty went, e.g. "Completed · on time".
String trackRecordStatusLine(Map<dynamic, dynamic> item) {
  if (item['status'] == 'cancelled') {
    return switch (item['cancelledBy']) {
      'doctor' => 'Cancelled by the doctor',
      'poster' => 'Cancelled by the hospital',
      _ => 'Cancelled before confirmation',
    };
  }
  final late = item['lateMinutes'] as num?;
  if (late == null) return 'Completed';
  return late > 0 ? 'Completed · checked in ${late.round()} min late' : 'Completed · on time';
}

/// Counts and the last three duties from `trackRecord` (getDoctorPublicProfile / getHospitalProfile).
class TrackRecordCard extends StatelessWidget {
  final Map<dynamic, dynamic>? trackRecord;
  const TrackRecordCard({super.key, required this.trackRecord});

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
          Text('Track record', style: AppTypography.headingSmall(colors.textPrimary)),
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
            for (final item in recent)
              Padding(
                padding: const EdgeInsets.only(top: AppSpacing.xs),
                child: Row(
                  children: [
                    Icon(
                      item['status'] == 'cancelled' ? Icons.cancel_outlined : Icons.check_circle_outline,
                      size: 18,
                      color: item['status'] == 'cancelled' ? AppColors.rose : AppColors.emerald,
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(
                        [
                          if (item['startAt'] != null)
                            DateFormat('d MMM').format(DateTime.parse(item['startAt'] as String).toLocal()),
                          item['specialtyName'] ?? item['facilityName'],
                          trackRecordStatusLine(item),
                        ].whereType<String>().join(' · '),
                        style: AppTypography.bodySmall(
                          item['status'] == 'cancelled' && item['cancelledBy'] != null ? AppColors.rose : colors.textSecondary,
                        ),
                      ),
                    ),
                  ],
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
  const DoctorPublicProfileScreen({super.key, required this.doctorId});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(title: const Text('Doctor profile')),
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
                icon: Icons.error_outline_outlined,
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
                        Flexible(child: Text('${profile['fullName']}', style: AppTypography.headingMedium(colors.textPrimary))),
                        const SizedBox(width: 4),
                        const Icon(Icons.verified_outlined, color: AppColors.emerald, size: 18),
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
                TrackRecordCard(trackRecord: record),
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
                        const SizedBox(height: 4),
                        Text('${r['comment']}', style: AppTypography.bodyMedium(colors.textSecondary)),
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
