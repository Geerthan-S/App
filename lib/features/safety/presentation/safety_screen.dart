// Settings › Safety: the SOS button and the emergency contacts editor.

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_inputs.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/state_views.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../business/data/business_repository.dart';
import '../data/sos_repository.dart';
import 'sos_button.dart';
import '../../../core/widgets/workspace_hero.dart';

class SafetyScreen extends StatefulWidget {
  const SafetyScreen({super.key});

  @override
  State<SafetyScreen> createState() => _SafetyScreenState();
}

class _SafetyScreenState extends State<SafetyScreen> {
  late final Future<Map<String, dynamic>> _features = BusinessFeatures.load();

  Future<void> _save(List<EmergencyContact> contacts) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await SosRepository.saveContacts(contacts);
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not save.')));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not save. Check your connection.')));
    }
  }

  Future<void> _edit(List<EmergencyContact> contacts, [int? index]) async {
    final result = await showModalBottomSheet<EmergencyContact>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _ContactSheet(existing: index == null ? null : contacts[index]),
    );
    if (result == null) return;
    final next = [...contacts];
    index == null ? next.add(result) : next[index] = result;
    await _save(next);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('Safety')),
      body: FutureBuilder<Map<String, dynamic>>(
        future: _features,
        builder: (context, snap) {
          final features = snap.data ?? const <String, dynamic>{};
          if (snap.connectionState == ConnectionState.waiting) return const LoadingView();
          final max = ((features['sos'] as Map?)?['maxEmergencyContacts'] as num? ?? 3).toInt();
          return ListView(
            padding: const EdgeInsets.fromLTRB(AppSpacing.gutter, AppSpacing.sm, AppSpacing.gutter, AppSpacing.xl),
            children: [
              const SosButton(),
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Alerts meDiAC and, during a shift, your hospital, with your live location until you end it. In immediate danger call 112 first.',
                style: AppTypography.bodySmall(colors.textSecondary),
              ),
              const SizedBox(height: AppSpacing.lg),
              GroupLabel('Emergency contacts (up to $max)'),
              StreamBuilder<List<EmergencyContact>>(
                stream: SosRepository.watchContacts(),
                builder: (context, contactSnap) {
                  final contacts = contactSnap.data ?? const <EmergencyContact>[];
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (contacts.isEmpty)
                        Text('Add people to reach when you press SOS.', style: AppTypography.bodySmall(colors.textMuted))
                      else
                        RowGroup(children: [
                          for (var i = 0; i < contacts.length; i++)
                            ListRow(
                              icon: Icons.person_outline_rounded,
                              title: contacts[i].name,
                              subtitle: contacts[i].phone,
                              onTap: () => _edit(contacts, i),
                              trailing: IconButton(
                                tooltip: 'Remove',
                                icon: const Icon(Icons.delete_outline_rounded, color: AppColors.rose),
                                onPressed: () => _save([...contacts]..removeAt(i)),
                              ),
                            ),
                        ]),
                      const SizedBox(height: AppSpacing.sm),
                      if (contacts.length < max)
                        AppSecondaryButton(label: 'Add contact', icon: Icons.person_add_alt_rounded, onPressed: () => _edit(contacts)),
                    ],
                  );
                },
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ContactSheet extends StatefulWidget {
  final EmergencyContact? existing;

  const _ContactSheet({this.existing});

  @override
  State<_ContactSheet> createState() => _ContactSheetState();
}

class _ContactSheetState extends State<_ContactSheet> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(text: widget.existing?.name);
  late final _phone = TextEditingController(text: widget.existing?.phone);

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(AppSpacing.gutter, 0, AppSpacing.gutter, MediaQuery.of(context).viewInsets.bottom + AppSpacing.lg),
      child: Form(
        key: _form,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SheetHeader(title: 'Emergency contact', subtitle: 'Tell them you added them.', onClose: () => Navigator.pop(context)),
            AppTextField(label: 'Name', controller: _name, validator: (v) => (v ?? '').trim().length < 2 ? 'Required' : null),
            const SizedBox(height: AppSpacing.md),
            AppTextField(
              label: 'Mobile number',
              hintText: '+91 98000 00000',
              controller: _phone,
              keyboardType: TextInputType.phone,
              validator: (v) => EmergencyContact.normalisePhone(v ?? '') == null ? 'Enter a full mobile number' : null,
            ),
            const SizedBox(height: AppSpacing.lg),
            AppButton(
              label: 'Save',
              onPressed: () {
                if (!_form.currentState!.validate()) return;
                Navigator.pop(context, EmergencyContact(name: _name.text.trim(), phone: EmergencyContact.normalisePhone(_phone.text)!));
              },
            ),
          ],
        ),
      ),
    );
  }
}
