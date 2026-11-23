// The phone's current position, asked for only when a feature needs it.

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
            notificationText: 'HealthForce is sharing your location until you end the SOS.',
            notificationChannelName: 'SOS location sharing',
            enableWakeLock: true,
            setOngoing: true,
          ),
        ),
      );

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
