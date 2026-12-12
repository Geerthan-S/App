import 'package:flutter/material.dart';
import 'review_sheet.dart' show lowRatingReasons;
import 'package:go_router/go_router.dart';
import '../../../core/widgets/report_sheet.dart';
import '../../../core/widgets/ui_kit.dart' show AssuredBadge;
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/state_views.dart';
import '../../business/presentation/booking_cancellation.dart' show CancellationDisclosure;
import '../../hospital/data/hospital_repository.dart';
import 'track_record.dart';
import '../../../core/widgets/workspace_hero.dart';

class HospitalInfoScreen extends StatefulWidget {
  final String? organizationId;
  /// Set when opened from a duty: shows Accept / Call, and Accept pops `true`.
  final String? acceptLabel;
  const HospitalInfoScreen({super.key, this.organizationId, this.acceptLabel});

  @override
  State<HospitalInfoScreen> createState() => _HospitalInfoScreenState();
}

class _HospitalInfoScreenState extends State<HospitalInfoScreen> {
  Map<String, dynamic>? _org;
  List<Map<String, dynamic>> _reviews = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    if (widget.organizationId != null) {
      _load();
    } else {
      setState(() => _loading = false);
    }
  }

  Future<void> _load() async {
    Map<String, dynamic>? profile;
    try {
      profile = await HospitalRepository.getHospitalProfile(widget.organizationId!);
    } catch (_) {
      // Not approved yet, or not visible to this user: shown as "not found".
      profile = null;
    }
    if (!mounted) return;
    // A solo practice is one doctor: show their doctor profile instead.
    final soloDoctorId = profile?['soloDoctorId'] as String?;
    if (soloDoctorId != null) {
      final accepted = await Navigator.of(context).push<bool>(MaterialPageRoute(
        builder: (_) => DoctorPublicProfileScreen(doctorId: soloDoctorId, acceptLabel: widget.acceptLabel),
      ));
      if (mounted) Navigator.of(context).pop(accepted);
      return;
    }
    setState(() {
      _org = profile == null
          ? null
          : {...profile, 'verificationStatus': profile['verified'] == true ? 'approved' : 'pending'};
      _reviews = ((profile?['reviews'] as List?) ?? [])
          .map((r) => Map<String, dynamic>.from(r as Map))
          .map((r) => {...r, 'reviewerName': r['reviewer'] ?? 'Doctor', 'rating': (r['rating'] as num?)?.toInt() ?? 0})
          .toList();
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;

    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text('Hospital Profile')),
      bottomNavigationBar: widget.acceptLabel == null || _org == null
          ? null
          : ProfileDecisionBar(acceptLabel: widget.acceptLabel!),
      body: SafeArea(
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : widget.organizationId == null
            ? const EmptyStateView(
                icon: Icons.local_hospital_rounded,
                title: 'No hospital selected',
                description:
                    'Tap a hospital from your duty assignments to view their profile.',
              )
            : _org == null
            ? const EmptyStateView(
                icon: Icons.error_outline_rounded,
                title: 'Organization not found',
                description: 'This hospital profile could not be loaded.',
              )
            : _buildContent(colors),
      ),
    );
  }

  Widget _buildContent(AppColorsExtension colors) {
    final org = _org!;
    final isVerified = org['verificationStatus'] == 'approved';
    final avgRating = _reviews.isEmpty
        ? 0.0
        : _reviews
                  .map((r) => (r['rating'] as num).toDouble())
                  .reduce((a, b) => a + b) /
              _reviews.length;

    return SingleChildScrollView(
      padding: AppSpacing.paddingScreen,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        color: colors.surfaceElevated,
                        borderRadius: BorderRadius.circular(
                          AppSpacing.radiusMd,
                        ),
                      ),
                      child: Icon(
                        Icons.local_hospital_rounded,
                        color: colors.textPrimary,
                        size: 26,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  org['displayName'] as String? ??
                                      org['legalName'] as String? ??
                                      '—',
                                  style: AppTypography.headingSmall(
                                    colors.textPrimary,
                                  ),
                                ),
                              ),
                              if (isVerified) ...[
                                const SizedBox(width: 4),
                                const Icon(
                                  Icons.verified_rounded,
                                  color: AppColors.emerald,
                                  size: 18,
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 2),
                          Text(
                            org['organizationType'] as String? ??
                                'Healthcare Organization',
                            style: AppTypography.bodySmall(
                              colors.textSecondary,
                            ),
                          ),
                          if (memberSinceLabel(org['memberSince']) != null)
                            Text(
                              memberSinceLabel(org['memberSince'])!,
                              style: AppTypography.bodySmall(colors.textSecondary),
                            ),
                          if (org['assured'] == true) const AssuredBadge(),
                        ],
                      ),
                    ),
                  ],
                ),
                if (_reviews.isNotEmpty) ...[
                  const SizedBox(height: AppSpacing.sm),
                  Row(
                    children: [
                      const Icon(
                        Icons.star_rounded,
                        color: AppColors.amber,
                        size: 18,
                      ),
                      const SizedBox(width: 4),
                      Text(
                        '${avgRating.toStringAsFixed(1)} (${_reviews.length} review${_reviews.length == 1 ? '' : 's'})',
                        style: AppTypography.labelBold(colors.textPrimary),
                      ),
                    ],
                  ),
                ],
                CancellationDisclosure(cancellations: org['cancellations'] as Map?),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.md),
          TrackRecordCard(
            trackRecord: org['trackRecord'] as Map?,
            side: 'organization',
            id: widget.organizationId,
          ),
          const SizedBox(height: AppSpacing.md),

          Text(
            'Contact & Location',
            style: AppTypography.headingSmall(colors.textPrimary),
          ),
          const SizedBox(height: AppSpacing.xs),
          AppCard(
            child: Column(
              children: [
                _infoRow(
                  colors,
                  Icons.location_on_rounded,
                  org['address'] as String? ?? '—',
                ),
                const Divider(),
                _infoRow(
                  colors,
                  Icons.location_city_rounded,
                  org['city'] as String? ?? '—',
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.lg),

          if (_reviews.isNotEmpty) ...[
            Text(
              'Reviews (${_reviews.length})',
              style: AppTypography.headingSmall(colors.textPrimary),
            ),
            const SizedBox(height: AppSpacing.sm),
            ...(_reviews
                .take(5)
                .map(
                  (r) => AppCard(
                    margin: const EdgeInsets.only(bottom: AppSpacing.sm),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(
                              r['reviewerName'] as String,
                              style: AppTypography.labelBold(
                                colors.textPrimary,
                              ),
                            ),
                            Row(
                              children: List.generate(
                                r['rating'] as int,
                                (_) => const Icon(
                                  Icons.star_rounded,
                                  color: AppColors.amber,
                                  size: 14,
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (lowRatingReasons[r['lowRatingReason']] != null) ...[
                          const SizedBox(height: 4),
                          Text(
                            lowRatingReasons[r['lowRatingReason']]!,
                            style: AppTypography.labelBold(AppColors.rose),
                          ),
                        ],
                        const SizedBox(height: 4),
                        Text(
                          r['comment'] as String,
                          style: AppTypography.bodyMedium(colors.textSecondary),
                        ),
                        ReportReviewButton(feedbackId: r['feedbackId']),
                      ],
                    ),
                  ),
                )),
          ] else ...[
            OutlinedButton.icon(
              icon: const Icon(Icons.reviews_rounded, size: 18),
              label: const Text('No reviews yet'),
              style: OutlinedButton.styleFrom(
                foregroundColor: colors.accent,
                padding: const EdgeInsets.symmetric(vertical: 14),
              ),
              onPressed: null,
            ),
          ],

          const SizedBox(height: AppSpacing.lg),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              icon: const Icon(Icons.arrow_back_rounded, size: 18),
              label: const Text('Back to Profile'),
              style: OutlinedButton.styleFrom(
                foregroundColor: colors.accent,
                padding: const EdgeInsets.symmetric(vertical: 14),
              ),
              onPressed: () => context.pop(),
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
        ],
      ),
    );
  }

  Widget _infoRow(AppColorsExtension colors, IconData icon, String text) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Icon(icon, color: colors.textSecondary, size: 20),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text,
              style: AppTypography.bodyMedium(colors.textPrimary),
            ),
          ),
        ],
      ),
    );
  }
}
