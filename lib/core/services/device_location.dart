// The phone's current position, asked for only when a feature needs it.

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';

class DeviceLocation {
  /// Positions while an SOS is open. The visible notification keeps the app
  /// running with the screen off; ending the subscription removes it.
  static Stream<Position> watchForSos() => Geolocator.getPositionStream(
        locationSettings: AndroidSettings(
          accuracy: LocationAccuracy.high,
          intervalDuration: const Duration(seconds: 15),
          foregroundNotificationConfig: const ForegroundNotificationConfig(
            notificationTitle: 'SOS active',
            notificationText: 'meDiAC is sharing your location until you end the SOS.',
            notificationChannelName: 'SOS location sharing',
            enableWakeLock: true,
            setOngoing: true,
          ),
        ),
      );

  /// Before the system prompt, says why location is needed (Play prominent disclosure).
  /// True when access is already granted or the person chose Continue.
  static Future<bool> explainFirst(BuildContext context, String why) async {
    final permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.always || permission == LocationPermission.whileInUse) return true;
    if (!context.mounted) return false;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Use your location'),
        content: Text(why),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Not now')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Continue')),
        ],
      ),
    );
    return ok == true;
  }

  /// Null when location is off, refused or unavailable within the time limit.
  static Future<Position?> current({Duration timeLimit = const Duration(seconds: 15)}) async {
    try {
      if (!await Geolocator.isLocationServiceEnabled()) return null;
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied || permission == LocationPermission.deniedForever) return null;
      return await Geolocator.getCurrentPosition(
        locationSettings: LocationSettings(accuracy: LocationAccuracy.high, timeLimit: timeLimit),
      );
    } catch (_) {
      return null;
    }
  }
}
