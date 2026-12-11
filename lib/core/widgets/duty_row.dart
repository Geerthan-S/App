/**
 * Duty Row
 * Shared list row for a duty — used by Home, Search and the Marketplace.
 * A card that matches the home offer card at 75% scale; tapping opens Duty
 * Details.
 */

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:go_router/go_router.dart';
import '../design_system/app_colors.dart';
import '../design_system/app_typography.dart';
import '../design_system/app_spacing.dart';
import 'status_badge.dart';
import 'ui_kit.dart';

class DutyRow extends StatelessWidget {
  final Map<String, dynamic> duty;

  const DutyRow({super.key, required this.duty});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final specialty = duty['specialtyName'] as String? ?? '';
    final department = duty['department'] as String? ?? '';
    final city = duty['city'] as String? ?? '';
    final distance = duty['distanceKm'];
    final remaining = (duty['remainingHeadcount'] as num?)?.toInt() ?? 1;
    final status = duty['status'] as String? ?? 'published';
    final start = parseIsoLocal(duty['startAtIso']);
    final subtitle = [
      specialty,
      department,
    ].where((s) => s.isNotEmpty).join(' · ');
    final rating = duty['posterRating'] as num?;
    final place = [
      if (city.isNotEmpty) city,
      if (distance != null) '$distance km',
      if (rating != null) '★ ${rating.toStringAsFixed(1)}',
    ].join(' · ');
    final muted = colors.textSecondary;

    // The home offer card scaled to 75%: same layout, smaller type and padding.
    return Material(
      color: colors.surface,
      borderRadius: BorderRadius.circular(18),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/duty-details', extra: duty),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: status != 'published'
                          ? StatusBadge(status: status)
                          : Text(
                              remaining == 1
                                  ? '1 slot left'
                                  : '$remaining slots',
                              style: AppTypography.labelBold(
                                remaining == 1 ? AppColors.amber : muted,
                              ).copyWith(fontSize: 11),
                            ),
                    ),
                  ),
                  if (start != null)
                    Text(
                      DateFormat('d MMM').format(start),
                      style: AppTypography.bodySmall(
                        muted,
                      ).copyWith(fontSize: 11.5),
                    ),
                ],
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Flexible(
                    child: Text(
                      duty['facilityName'] as String? ?? '—',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.headingLarge(
                        colors.textPrimary,
                      ).copyWith(fontSize: 15),
                    ),
                  ),
                  if (duty['isVerifiedOrg'] == true) ...[
                    const SizedBox(width: 5),
                    const VerifiedMark(size: 13),
                  ],
                ],
              ),
              if (subtitle.isNotEmpty || place.isNotEmpty) ...[
                const SizedBox(height: 2),
                Text(
                  [subtitle, place].where((s) => s.isNotEmpty).join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTypography.bodySmall(muted).copyWith(fontSize: 11.5),
                ),
              ],
              const SizedBox(height: 12),
              Divider(height: 1, color: colors.border),
              const SizedBox(height: 10),
              Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  _Fact(label: 'Pay', value: formatInr(duty['amount'])),
                  const SizedBox(width: 18),
                  Flexible(
                    child: _Fact(label: 'Shift', value: shiftTimingLabel(duty)),
                  ),
                  const SizedBox(width: AppSpacing.sm),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 11,
                      vertical: 7,
                    ),
                    decoration: BoxDecoration(
                      color: colors.accent,
                      borderRadius: BorderRadius.circular(
                        AppSpacing.radiusPill,
                      ),
                    ),
                    child: Text(
                      'View duty',
                      style: AppTypography.labelBold(
                        colors.onAccent,
                      ).copyWith(fontSize: 11.5),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  final String label;
  final String value;

  const _Fact({required this.label, required this.value});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          label,
          style: AppTypography.bodySmall(
            colors.textSecondary,
          ).copyWith(fontSize: 10),
        ),
        const SizedBox(height: 2),
        Text(
          value,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.amount(colors.textPrimary, fontSize: 12.5),
        ),
      ],
    );
  }
}

/// A non-scrolling column of [DutyRow] cards, for embedding inside an outer
/// scroll view.
class DutyList extends StatelessWidget {
  final List<Map<String, dynamic>> duties;

  const DutyList({super.key, required this.duties});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (var i = 0; i < duties.length; i++) ...[
          if (i > 0) const SizedBox(height: 10),
          DutyRow(duty: duties[i]),
        ],
      ],
    );
  }
}
