/**
 * App Settings & Session Management Screen
 */

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/theme_provider.dart';
import '../../../core/localization/language_provider.dart';
import '../../../core/widgets/language_selector_dialog.dart';
import '../../../core/widgets/theme_selector_dialog.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../auth/data/auth_repository.dart';
import '../../business/data/business_repository.dart';
import '../../business/presentation/solo_practice_screen.dart' show SoloPracticeEntry;
import '../../../core/services/push_registration_service.dart';
import '../../business/presentation/hospital_payments_screen.dart';
import '../../../core/widgets/workspace_hero.dart';

class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors = context.appColors;
    final themeMode = ref.watch(themeModeProvider);
    final language = ref.watch(localizationProvider);

    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('Settings')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.gutter,
            8,
            AppSpacing.gutter,
            AppSpacing.lg,
          ),
          children: [
            const GroupLabel('Preferences'),
            RowGroup(
              children: [
                ListRow(
                  icon: Icons.contrast_rounded,
                  title: 'Theme',
                  subtitle: themeModeLabel(themeMode),
                  onTap: () => ThemeSelectorDialog.show(context),
                ),
                ListRow(
                  icon: Icons.translate_rounded,
                  title: 'Language',
                  subtitle: language.translate('languageName'),
                  onTap: () => LanguageSelectorDialog.show(context),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.lg),

            const GroupLabel('meDiAC'),
            // Rows for switched-off modules stay hidden: store review rejects empty or
            // "coming soon" screens (docs/store-compliance, APPLE-2.3-FUTURE-FUNCTIONALITY).
            FutureBuilder<Map<String, dynamic>>(
              future: BusinessFeatures.load(),
              builder: (context, snap) {
                final features = snap.data ?? const <String, dynamic>{};
                bool on(String flag) => BusinessFeatures.isOn(features, flag);
                return RowGroup(
                  children: [
                    if (on('premium_enabled') || on('last_minute_enabled'))
                      ListRow(
                        icon: Icons.workspace_premium_rounded,
                        title: 'Premium & standby',
                        subtitle: 'Early access, last-minute duties and plans',
                        onTap: () => context.push('/premium'),
                      ),
                    ListRow(
                      icon: Icons.receipt_long_rounded,
                      title: 'Payments',
                      subtitle: 'Booking fees and receipts',
                      onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const HospitalPaymentsScreen())),
                    ),
                    if (on('channels_enabled') || on('ai_assistant_enabled'))
                      ListRow(
                        icon: Icons.forum_rounded,
                        title: 'Community',
                        subtitle: 'Doctor channels and meDiAC AI',
                        onTap: () => context.push('/channels'),
                      ),
                  ],
                );
              },
            ),
            const SizedBox(height: AppSpacing.lg),
            const SoloPracticeEntry(),
            FutureBuilder<Map<String, dynamic>>(
              future: BusinessFeatures.load(),
              builder: (context, snap) => !BusinessFeatures.isOn(snap.data ?? const {}, 'sos_enabled')
                  ? const SizedBox.shrink()
                  : Padding(
                      padding: const EdgeInsets.only(bottom: AppSpacing.lg),
                      child: RowGroup(
                        children: [
                          ListRow(
                            icon: Icons.sos_rounded,
                            iconColor: AppColors.rose,
                            title: 'Safety',
                            subtitle: 'SOS and emergency contacts',
                            onTap: () => context.push('/safety'),
                          ),
                        ],
                      ),
                    ),
            ),

            const GroupLabel('Notifications'),
            RowGroup(
              children: [
                ValueListenableBuilder<PushRegistrationStatus>(
                  valueListenable: PushRegistrationService.status,
                  builder: (context, status, _) => ListRow(
                    icon: Icons.notifications_none_rounded,
                    title: 'Push notifications',
                    subtitle: switch (status) {
                      PushRegistrationStatus.registered =>
                        'This device is registered',
                      PushRegistrationStatus.permissionDenied =>
                        'Blocked in system settings',
                      PushRegistrationStatus.failed =>
                        'Registration failed — tap to retry',
                      PushRegistrationStatus.unknown =>
                        'Not registered yet — tap to register',
                    },
                    trailing: status == PushRegistrationStatus.registered
                        ? const Icon(
                            Icons.check_circle_outline_rounded,
                            color: AppColors.emerald,
                            size: 20,
                          )
                        : Icon(
                            Icons.refresh_rounded,
                            color: colors.textMuted,
                            size: 20,
                          ),
                    onTap: status == PushRegistrationStatus.registered
                        ? null
                        : () => PushRegistrationService.register(),
                  ),
                ),
                ListRow(
                  icon: Icons.tune_rounded,
                  title: 'Notification preferences',
                  subtitle: 'Mute categories and set quiet hours',
                  onTap: () => context.push('/notification-preferences'),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.lg),

            const GroupLabel('Security'),
            RowGroup(
              children: [
                ListRow(
                  icon: Icons.verified_user_rounded,
                  title: 'Council verification',
                  subtitle: 'Registration documents and review status',
                  onTap: () => context.push('/verification'),
                ),
                ListRow(
                  icon: Icons.devices_rounded,
                  title: 'Devices',
                  subtitle: 'Where you are signed in; sign out everywhere',
                  onTap: () => context.push('/devices'),
                ),
                // Reflects the App Check provider activated in main.dart.
                // Server-side enforcement is configured separately.
                const ListRow(
                  icon: Icons.shield_rounded,
                  title: 'App integrity',
                  subtitle: kDebugMode
                      ? 'App Check debug provider (development build)'
                      : 'App Check with Play Integrity',
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.lg),

            const GroupLabel('Account'),
            RowGroup(
              children: [
                ListRow(
                  icon: Icons.mail_outline_rounded,
                  title: 'Hospital invitations',
                  subtitle: 'Join a hospital team you were invited to',
                  onTap: () => context.push('/invitations'),
                ),
                ListRow(
                  icon: Icons.privacy_tip_rounded,
                  title: 'Your data',
                  subtitle: 'Download, correct or delete your data',
                  onTap: () => context.push('/privacy'),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.lg),

            const GroupLabel('Legal'),
            const RowGroup(
              children: [
                ListRow(
                  icon: Icons.description_rounded,
                  title: 'Terms of Use & Integrity Charter',
                  subtitle: 'Version v1.0_2026',
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.xl),

            AppSecondaryButton(
              label: 'Sign out',
              icon: Icons.logout_rounded,
              foregroundColor: AppColors.rose,
              onPressed: () async {
                await AuthRepository().signOut();
                if (context.mounted) context.go('/login');
              },
            ),
          ],
        ),
      ),
    );
  }
}
