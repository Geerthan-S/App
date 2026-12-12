/**
 * Onboarding — "Are you a doctor?"
 *
 * meDiAC signs up doctors only for now. Hospital and solo-practice sign-up
 * come back when staff switch on the `hospital_signup_enabled` flag.
 */

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/widgets/onboarding_steps.dart';
import '../../../core/widgets/language_selector_dialog.dart';
import '../../../core/localization/language_provider.dart';
import '../../business/data/business_repository.dart';
import '../../business/presentation/solo_practice_screen.dart' show SoloPracticeEntry;
import '../../../core/widgets/workspace_hero.dart';

/// Whether hospitals may sign up from the app. Off unless staff switch it on.
final hospitalSignupEnabledProvider = FutureProvider<bool>((ref) async {
  final features = await BusinessFeatures.load();
  return BusinessFeatures.isOn(features, 'hospital_signup_enabled');
});

class RoleSelectionScreen extends ConsumerStatefulWidget {
  const RoleSelectionScreen({super.key});

  @override
  ConsumerState<RoleSelectionScreen> createState() => _RoleSelectionScreenState();
}

class _RoleSelectionScreenState extends ConsumerState<RoleSelectionScreen> {
  bool _saidNo = false;

  @override
  Widget build(BuildContext context) {
    final loc = ref.watch(localizationProvider);
    final colors = context.appColors;
    final hospitalsOpen = ref.watch(hospitalSignupEnabledProvider).valueOrNull ?? false;
    return Scaffold(
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(loc.translate('appName')),
        actions: [
          IconButton(
            tooltip: loc.translate('changeLanguage'),
            icon: const Icon(Icons.translate_rounded),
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
              const OnboardingSteps(current: 1, labelKey: 'stepRole'),
              const SizedBox(height: AppSpacing.lg),
              Text(
                loc.translate('areYouDoctor'),
                style: AppTypography.headingLarge(colors.textPrimary),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                loc.translate('doctorsOnlyHint'),
                style: AppTypography.bodyMedium(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.xl),
              AppButton(
                key: const Key('yes-doctor'),
                label: loc.translate('yesDoctor'),
                icon: Icons.medical_services_rounded,
                onPressed: () => context.go('/doctor-onboarding'),
              ),
              const SizedBox(height: AppSpacing.md),
              AppSecondaryButton(
                key: const Key('not-doctor'),
                label: loc.translate('notDoctor'),
                foregroundColor: colors.accent,
                onPressed: () => setState(() => _saidNo = true),
              ),
              if (_saidNo) ...[
                const SizedBox(height: AppSpacing.md),
                Container(
                  key: const Key('doctors-only-note'),
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: colors.surfaceElevated,
                    borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
                  ),
                  child: Text(
                    loc.translate('notDoctorInfo'),
                    style: AppTypography.bodyMedium(colors.textPrimary),
                  ),
                ),
              ],
              if (hospitalsOpen) ...[
                const SizedBox(height: AppSpacing.xl),
                AppCard(
                  key: const Key('hospital-signup'),
                  onTap: () => context.go('/hospital-dashboard'),
                  padding: const EdgeInsets.all(18),
                  child: Row(
                    children: [
                      Icon(Icons.local_hospital_rounded, size: 24, color: colors.textPrimary),
                      const SizedBox(width: AppSpacing.md),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(loc.translate('hospitalRole'),
                                style: AppTypography.headingSmall(colors.textPrimary)),
                            const SizedBox(height: 2),
                            Text(loc.translate('hospitalRoleDesc'),
                                style: AppTypography.bodySmall(colors.textSecondary)),
                          ],
                        ),
                      ),
                      Icon(Icons.chevron_right_rounded, color: colors.textMuted, size: 20),
                    ],
                  ),
                ),
                const SizedBox(height: AppSpacing.md),
                const SoloPracticeEntry(),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
