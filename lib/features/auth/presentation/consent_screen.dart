/**
 * Authentication — Professional Consent & Privacy Notice
 */

import '../../../core/firebase/app_firebase.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/config/legal_links.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/constants/app_constants.dart';
import '../../../core/navigation/onboarding_gate.dart';
import '../../../core/config/backend_config.dart';
import '../../../core/widgets/workspace_hero.dart';

class ConsentScreen extends ConsumerStatefulWidget {
  const ConsentScreen({super.key});

  @override
  ConsumerState<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends ConsumerState<ConsentScreen> {
  bool _submitting = false;
  String? _error;

  /// Onboarding only advances after the server has persisted this consent version.
  Future<void> _accept() async {
    final uid = AppFirebase.auth.currentUser?.uid;
    if (uid == null) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await BackendConfig.functions.httpsCallable('recordConsent').call<Map<String, dynamic>>({
        'consentVersion': AppConstants.currentConsentVersion,
      });
      OnboardingGate.markConsented(uid);
      final landing = await OnboardingGate.landingFor(uid).catchError((_) => '/role-selection');
      if (mounted) context.go(landing);
    } on FirebaseFunctionsException catch (e) {
      if (mounted) setState(() => _error = e.message ?? 'Could not record your consent. Try again.');
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not record your consent. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('Terms & Privacy'),
      ),
      body: SafeArea(
        child: Padding(
          padding: AppSpacing.paddingScreen,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Healthcare Integrity Consent',
                style: AppTypography.headingLarge(colors.textPrimary),
              ),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Please review our professional operational terms before selecting your role.',
                style: AppTypography.bodyMedium(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.lg),
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    children: [
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '1. Verified Medical Identity',
                              style: AppTypography.headingSmall(colors.textPrimary),
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              'All doctors must hold active, valid registration with the National Medical Commission (NMC) or relevant State Medical Council. False claims result in permanent revocation.',
                              style: AppTypography.bodyMedium(colors.textSecondary),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '2. Atomic Shift Contract',
                              style: AppTypography.headingSmall(colors.textPrimary),
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              'Confirmed duty shifts represent binding operational commitments. Contact details are released strictly after mutual confirmation.',
                              style: AppTypography.bodyMedium(colors.textSecondary),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: AppSpacing.md),
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '3. Privacy & Clinical Record Policy',
                              style: AppTypography.headingSmall(colors.textPrimary),
                            ),
                            const SizedBox(height: AppSpacing.xs),
                            Text(
                              'This platform is strictly for duty staffing coordination. No patient clinical records, diagnoses, or prescriptions are stored or processed.',
                              style: AppTypography.bodyMedium(colors.textSecondary),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: AppSpacing.sm),
              // Store UGC rule: users agree to terms with zero tolerance for objectionable content.
              Text(
                'By continuing you agree to the Terms of Use, which do not allow abusive, false or objectionable '
                'content, and to the Privacy Policy.',
                style: AppTypography.bodySmall(colors.textSecondary),
              ),
              Row(children: [
                TextButton(onPressed: () => LegalLinks.open(context, LegalLinks.termsOfUse), child: const Text('Terms of Use')),
                TextButton(onPressed: () => LegalLinks.open(context, LegalLinks.privacyPolicy), child: const Text('Privacy Policy')),
              ]),
              const SizedBox(height: AppSpacing.sm),
              if (_error != null) ...[
                Text(_error!, style: AppTypography.bodySmall(AppColors.rose)),
                const SizedBox(height: AppSpacing.xs),
              ],
              AppButton(
                label: _submitting ? 'Recording consent…' : 'I Accept & Agree',
                onPressed: _submitting ? null : _accept,
              ),
              const SizedBox(height: AppSpacing.xs),
            ],
          ),
        ),
      ),
    );
  }
}
