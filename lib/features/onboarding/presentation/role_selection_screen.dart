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
import '../../../core/widgets/language_selector_dialog.dart';
import '../../../core/localization/language_provider.dart';
import '../../business/presentation/solo_practice_screen.dart' show SoloPracticeEntry;
import '../../../core/widgets/workspace_hero.dart';

class RoleSelectionScreen extends ConsumerWidget {
  const RoleSelectionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final loc = ref.watch(localizationProvider);
    final colors = context.appColors;
    return Scaffold(
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(loc.translate('chooseAccountType')),
        actions: [
          IconButton(
            tooltip: loc.translate('changeLanguage'),
            icon: const Icon(Icons.translate_rounded),
            onPressed: () => LanguageSelectorDialog.show(context),
          ),
        ],
      ),
      body: SafeArea(
        child: Padding(
          padding: AppSpacing.paddingScreen,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const OnboardingSteps(current: 1, labelKey: 'stepRole'),
              const SizedBox(height: AppSpacing.lg),
              Text(
                loc.translate('howWillYouUse'),
                style: AppTypography.headingLarge(colors.textPrimary),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                loc.translate('pickRoleHint'),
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
                            loc.translate('doctorRole'),
                            style: AppTypography.headingSmall(
                              colors.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            loc.translate('doctorRoleDesc'),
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
                            loc.translate('hospitalRole'),
                            style: AppTypography.headingSmall(
                              colors.textPrimary,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            loc.translate('hospitalRoleDesc'),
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
