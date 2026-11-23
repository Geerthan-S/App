// Full-screen map picker: move the map under the pin, or jump to the phone's
// position. Returns the chosen point. The tile server is set at build time
// (--dart-define=MAP_TILE_URL=...); see docs/business/README.md.

import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../design_system/app_buttons.dart';
import '../design_system/app_colors.dart';
import '../design_system/app_spacing.dart';
import '../design_system/app_typography.dart';
import '../services/device_location.dart';

const mapTileUrl = String.fromEnvironment('MAP_TILE_URL', defaultValue: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
const _mapAttribution = String.fromEnvironment('MAP_ATTRIBUTION', defaultValue: '© OpenStreetMap contributors');

typedef PickedLocation = ({double latitude, double longitude});

class LocationPickerScreen extends StatefulWidget {
  final String title;
  final PickedLocation initial;

  /// Closer when the starting point is a real place, wider for a city centre.
  final double initialZoom;

  const LocationPickerScreen({super.key, required this.title, required this.initial, this.initialZoom = 12});

  static Future<PickedLocation?> open(
    BuildContext context, {
    required String title,
    required PickedLocation initial,
    double initialZoom = 12,
  }) =>
      Navigator.of(context).push<PickedLocation>(MaterialPageRoute(
        builder: (_) => LocationPickerScreen(title: title, initial: initial, initialZoom: initialZoom),
      ));

  @override
  State<LocationPickerScreen> createState() => _LocationPickerScreenState();
}

class _LocationPickerScreenState extends State<LocationPickerScreen> {
  final _map = MapController();
  late LatLng _centre = LatLng(widget.initial.latitude, widget.initial.longitude);
  bool _locating = false;

  Future<void> _useMyLocation() async {
    setState(() => _locating = true);
    final pos = await DeviceLocation.current();
    if (!mounted) return;
    setState(() => _locating = false);
    if (pos == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Turn on location and allow access, or move the map to place the pin.')),
      );
      return;
    }
    _map.move(LatLng(pos.latitude, pos.longitude), 16);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(title: Text(widget.title)),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              alignment: Alignment.center,
              children: [
                FlutterMap(
                  mapController: _map,
                  options: MapOptions(
                    initialCenter: _centre,
                    initialZoom: widget.initialZoom,
                    interactionOptions: const InteractionOptions(flags: InteractiveFlag.all & ~InteractiveFlag.rotate),
                    onPositionChanged: (camera, _) => _centre = camera.center,
                  ),
                  children: [
                    TileLayer(urlTemplate: mapTileUrl, userAgentPackageName: 'com.geerthan.healthcareworkforce'),
                    const SimpleAttributionWidget(source: Text(_mapAttribution)),
                  ],
                ),
                // The pin's tip sits on the map centre.
                const IgnorePointer(
                  child: Padding(
                    padding: EdgeInsets.only(bottom: 40),
                    child: Icon(Icons.location_on, size: 44, color: AppColors.rose),
                  ),
                ),
              ],
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.gutter),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('Move the map until the pin is on the exact place.', style: AppTypography.bodySmall(colors.textMuted)),
                  const SizedBox(height: AppSpacing.sm),
                  AppSecondaryButton(
                    label: 'Use my location',
                    icon: Icons.my_location,
                    isLoading: _locating,
                    onPressed: _locating ? null : _useMyLocation,
                  ),
                  const SizedBox(height: AppSpacing.xs),
                  AppButton(
                    label: 'Set this place',
                    onPressed: () => Navigator.pop(context, (latitude: _centre.latitude, longitude: _centre.longitude)),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
