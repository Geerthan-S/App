// A verified doctor posts a relief duty for their own shift: creates the solo
// practice with one facility (practice address plus map pin), then continues on
// the posting dashboard.

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../../core/constants/city_coordinates.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_inputs.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/errors/error_envelope.dart';
import '../../../core/widgets/location_picker.dart';
import '../../../core/widgets/state_views.dart';
import '../data/business_repository.dart';

/// Card offered next to hospital registration; hidden while the module is off.
class SoloPracticeEntry extends StatelessWidget {
  const SoloPracticeEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessFeatures.load(),
      builder: (context, snap) {
        if (!BusinessFeatures.isOn(snap.data ?? const {}, 'solo_posting_enabled')) return const SizedBox.shrink();
        return AppCard(
          margin: const EdgeInsets.only(bottom: AppSpacing.md),
          padding: const EdgeInsets.all(18),
          onTap: () => context.push('/solo-practice'),
          child: Row(
            children: [
              Icon(Icons.person_search_outlined, size: 24, color: colors.textPrimary),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('I\'m a doctor posting a relief duty for my own shift', style: AppTypography.headingSmall(colors.textPrimary)),
                    const SizedBox(height: 2),
                    Text('Find a verified doctor to cover your shift. Needs your own verification to be complete.',
                        style: AppTypography.bodySmall(colors.textSecondary)),
                  ],
                ),
              ),
              Icon(Icons.chevron_right_outlined, color: colors.textMuted, size: 20),
            ],
          ),
        );
      },
    );
  }
}

class SoloPracticeScreen extends StatefulWidget {
  const SoloPracticeScreen({super.key});

  @override
  State<SoloPracticeScreen> createState() => _SoloPracticeScreenState();
}

class _SoloPracticeScreenState extends State<SoloPracticeScreen> {
  final _form = GlobalKey<FormState>();
  final _place = TextEditingController();
  final _address = TextEditingController();
  final _city = TextEditingController();
  PickedLocation? _pin;
  bool _busy = false;
  String? _blocked;
  late final Future<bool> _ready = _openExisting();

  @override
  void dispose() {
    _place.dispose();
    _address.dispose();
    _city.dispose();
    super.dispose();
  }

  /// Goes straight to the dashboard when the practice and its facility exist.
  Future<bool> _openExisting() async {
    final orgId = await BusinessRepository.mySoloPracticeId();
    if (orgId == null || !await _hasFacility(orgId)) return true;
    if (mounted) context.pushReplacement('/hospital-dashboard');
    return true;
  }

  Future<bool> _hasFacility(String orgId) async => (await FirebaseFirestore.instance
          .collection('organizations')
          .doc(orgId)
          .collection('facilities')
          .limit(1)
          .get())
      .docs
      .isNotEmpty;

  Future<void> _pickPin() async {
    final start = _pin ?? (() {
      final c = coordinatesOfCity(_city.text);
      return (latitude: c.$1, longitude: c.$2);
    })();
    final picked = await LocationPickerScreen.open(context, title: 'Practice location', initial: start, initialZoom: _pin == null ? 12 : 16);
    if (picked != null && mounted) setState(() => _pin = picked);
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    if (_pin == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Place the pin on the map first.')));
      return;
    }
    setState(() {
      _busy = true;
      _blocked = null;
    });
    try {
      final orgId = await BusinessRepository.createSoloPractice(address: _address.text.trim(), city: _city.text.trim());
      // A retry after a dropped connection must not add a second facility.
      if (!await _hasFacility(orgId)) {
        await BusinessRepository.addFacility(
          organizationId: orgId,
          name: _place.text.trim(),
          address: _address.text.trim(),
          city: _city.text.trim(),
          latitude: _pin!.latitude,
          longitude: _pin!.longitude,
        );
      }
      if (mounted) context.pushReplacement('/hospital-dashboard');
    } on FirebaseFunctionsException catch (e) {
      if (!mounted) return;
      if (e.domainCode == 'DOCTOR_NOT_VERIFIED') {
        setState(() => _blocked = e.message);
      } else {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not save.')));
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Could not save. Check your connection.')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String? _required(String? v, int min) => (v ?? '').trim().length < min ? 'Required (at least $min characters)' : null;

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(title: const Text('Post a relief duty')),
      body: FutureBuilder<bool>(
        future: _ready,
        builder: (context, snap) {
          if (snap.connectionState == ConnectionState.waiting) return const LoadingView();
          return Form(
            key: _form,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(AppSpacing.gutter, AppSpacing.sm, AppSpacing.gutter, AppSpacing.xl),
              children: [
                Text('Where is the shift?', style: AppTypography.headingMedium(colors.textPrimary)),
                const SizedBox(height: AppSpacing.xs),
                Text(
                  'Your name and registration number come from your verified profile. Doctors see that an individual doctor posted the duty.',
                  style: AppTypography.bodySmall(colors.textSecondary),
                ),
                const SizedBox(height: AppSpacing.md),
                if (_blocked != null) ...[
                  AppCard(
                    borderColor: AppColors.amber,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_blocked!, style: AppTypography.bodyMedium(colors.textPrimary)),
                        TextButton(onPressed: () => context.push('/verification'), child: const Text('Open verification')),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppSpacing.md),
                ],
                AppTextField(label: 'Practice name', hintText: 'e.g. Adyar Family Clinic', controller: _place, validator: (v) => _required(v, 2)),
                const SizedBox(height: AppSpacing.md),
                AppTextField(label: 'Practice address', hintText: 'Building, street, area', controller: _address, validator: (v) => _required(v, 5)),
                const SizedBox(height: AppSpacing.md),
                AppTextField(label: 'City', hintText: 'e.g. Chennai', controller: _city, validator: (v) => _required(v, 2)),
                const SizedBox(height: AppSpacing.md),
                AppSecondaryButton(
                  label: _pin == null ? 'Place the pin on the map' : 'Pin placed · change',
                  icon: _pin == null ? Icons.add_location_alt_outlined : Icons.location_on,
                  onPressed: _pickPin,
                ),
                const SizedBox(height: AppSpacing.lg),
                AppButton(label: 'Continue', isLoading: _busy, onPressed: _busy ? null : _save),
              ],
            ),
          );
        },
      ),
    );
  }
}
