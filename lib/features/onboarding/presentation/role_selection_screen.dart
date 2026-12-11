/**
 * Onboarding — Role Selection Screen (Doctor vs Hospital Staff)
 */

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/onboarding_steps.dart';
import '../../business/presentation/solo_practice_screen.dart' show SoloPracticeEntry;

class RoleSelectionScreen extends ConsumerWidget {
  const RoleSelectionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.appColors;
    return Scaffold(
      appBar: AppBar(title: const Text('Choose Account Type')),
      body: SafeArea(
        child: Padding(
          padding: AppSpacing.paddingScreen,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const OnboardingSteps(current: 1, label: 'Your role'),
              const SizedBox(height: AppSpacing.lg),
              Text(
                'How will you use meDiAC?',
                style: AppTypography.headingLarge(colors.textPrimary),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Pick the one that fits you. You can add the other later.',
                style: AppTypography.bodyMedium(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xl),
              AppCard(
                onTap: () => context.go('/doctor-onboarding'),
                padding: const EdgeInsets.all(18),
                child: Row(
                  children: [
                    Icon(
                      Icons.medical_services_rounded,
                      size: 24,
                      color: colors.textPrimary,
                    ),
                    const SizedBox(width: AppSpacing.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Licensed Doctor / Consultant',
                            style: AppTypography.headingSmall(
                              colors.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Find verified hospital duties near you and get booked for shifts.',
                            style: AppTypography.bodySmall(
                              colors.textSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Icon(
                      Icons.chevron_right_rounded,
                      color: colors.textMuted,
                      size: 20,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              AppCard(
                onTap: () => context.go('/hospital-dashboard'),
                padding: const EdgeInsets.all(18),
                child: Row(
                  children: [
                    Icon(
                      Icons.local_hospital_rounded,
                      size: 24,
                      color: colors.textPrimary,
                    ),
                    const SizedBox(width: AppSpacing.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Hospital / Clinic Coordinator',
                            style: AppTypography.headingSmall(
                              colors.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Post duties, review verified doctors and fill shifts quickly.',
                            style: AppTypography.bodySmall(
                              colors.textSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    Icon(
                      Icons.chevron_right_rounded,
                      color: colors.textMuted,
                      size: 20,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: AppSpacing.md),
              const SoloPracticeEntry(),
            ],
          ),
        ),
      ),
    );
  }
}
