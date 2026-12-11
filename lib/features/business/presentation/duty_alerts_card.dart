// Premium: where and how far to be alerted about new duties. The saved place is
// private to the doctor.

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/constants/city_coordinates.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/services/device_location.dart';
import '../../../core/widgets/location_picker.dart';
import '../data/business_repository.dart';

class DutyAlertsCard extends StatefulWidget {
  /// `getBusinessFeatures().radiusAlerts`: radiusChoicesKm and defaultRadiusKm.
  final Map<String, dynamic> policy;

  const DutyAlertsCard({super.key, required this.policy});

  @override
  State<DutyAlertsCard> createState() => _DutyAlertsCardState();
}

class _DutyAlertsCardState extends State<DutyAlertsCard> {
  PickedLocation? _place;
  num? _radius;
  bool _busy = false;
  bool _locating = false;

  List<num> get _choices => List<num>.from(widget.policy['radiusChoicesKm'] as List? ?? const [5, 10, 20, 50]);

  void _snack(String message, {bool error = false}) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: error ? AppColors.rose : null, content: Text(message)));

  Future<void> _pick(PickedLocation? current) async {
    final start = current ?? (latitude: indiaCentre.$1, longitude: indiaCentre.$2);
    final picked = await LocationPickerScreen.open(context, title: 'Alert me near', initial: start, initialZoom: current == null ? 5 : 14);
    if (picked != null && mounted) setState(() => _place = picked);
  }

  Future<void> _useMyLocation() async {
    setState(() => _locating = true);
    final pos = await DeviceLocation.current();
    if (!mounted) return;
    setState(() {
      _locating = false;
      if (pos != null) _place = (latitude: pos.latitude, longitude: pos.longitude);
    });
    if (pos == null) _snack('Turn on location and allow access, or place the pin on the map.', error: true);
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    try {
      await action();
      if (mounted) _snack(done);
    } on FirebaseFunctionsException catch (e) {
      if (mounted) _snack(e.message ?? 'Could not save.', error: true);
    } catch (_) {
      if (mounted) _snack('Could not save. Check your connection.', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return StreamBuilder<Map<String, dynamic>?>(
      stream: BusinessRepository.watchAlertPreferences(),
      builder: (context, snap) {
        final saved = snap.data;
        final savedPlace = saved?['location'] as Map?;
        final place = _place ??
            (savedPlace == null
                ? null
                : (latitude: (savedPlace['latitude'] as num).toDouble(), longitude: (savedPlace['longitude'] as num).toDouble()));
        final radius = _radius ?? saved?['radiusKm'] as num? ?? widget.policy['defaultRadiusKm'] as num? ?? 10;
        return AppCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Be alerted about new duties near a place you choose, nearest first.', style: AppTypography.bodyMedium(colors.textPrimary)),
              const SizedBox(height: 4),
              Text('Only you can see this place. Without it you are alerted about every new duty in your specialty.',
                  style: AppTypography.bodySmall(colors.textMuted)),
              const SizedBox(height: AppSpacing.sm),
              Row(children: [
                Expanded(
                  child: AppSecondaryButton(
                    label: place == null ? 'Place pin' : 'Move pin',
                    icon: Icons.location_on_rounded,
                    onPressed: _busy ? null : () => _pick(place),
                  ),
                ),
                const SizedBox(width: AppSpacing.xs),
                Expanded(
                  child: AppSecondaryButton(label: 'My location', icon: Icons.my_location_rounded, isLoading: _locating, onPressed: _busy || _locating ? null : _useMyLocation),
                ),
              ]),
              if (place != null) ...[
                const SizedBox(height: 4),
                Text('Pin at ${place.latitude.toStringAsFixed(4)}, ${place.longitude.toStringAsFixed(4)}${_place == null ? '' : ' (not saved yet)'}',
                    style: AppTypography.bodySmall(colors.textSecondary)),
              ],
              const SizedBox(height: AppSpacing.sm),
              Wrap(
                spacing: AppSpacing.xs,
                runSpacing: AppSpacing.xs,
                children: [
                  for (final km in _choices)
                    ChoiceChip(label: Text('$km km'), selected: radius == km, onSelected: (_) => setState(() => _radius = km)),
                ],
              ),
              const SizedBox(height: AppSpacing.sm),
              AppButton(
                label: 'Save alerts',
                isLoading: _busy,
                onPressed: place == null || _busy
                    ? null
                    : () => _run(() async {
                          await BusinessRepository.setAlertPreferences(latitude: place.latitude, longitude: place.longitude, radiusKm: radius);
                          if (mounted) setState(() => _place = null);
                        }, 'Saved. You will be alerted about duties within $radius km.'),
              ),
              if (saved != null)
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => _run(() async {
                            await BusinessRepository.clearAlertPreferences();
                            if (mounted) setState(() => _place = null);
                          }, 'Location removed.'),
                  child: const Text('Remove my location'),
                ),
            ],
          ),
        );
      },
    );
  }
}
