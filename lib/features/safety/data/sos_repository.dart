// SOS: trigger, live location while an incident is open, and emergency contacts.

import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../../core/config/backend_config.dart';
import '../../../core/services/device_location.dart';

class EmergencyContact {
  final String name;
  final String phone;

  const EmergencyContact({required this.name, required this.phone});

  static final _e164 = RegExp(r'^\+[1-9]\d{6,14}$');

  /// "98000 00000" and "098000 00000" become "+919800000000"; null when it is not a usable number.
  static String? normalisePhone(String input) {
    var digits = input.replaceAll(RegExp(r'[\s\-().]'), '');
    if (digits.startsWith('00')) digits = '+${digits.substring(2)}';
    if (RegExp(r'^0?[6-9]\d{9}$').hasMatch(digits)) digits = '+91${digits.substring(digits.length - 10)}';
    return _e164.hasMatch(digits) ? digits : null;
  }

  Map<String, String> toMap() => {'name': name, 'phone': phone};
}

class SosRepository {
  static final _db = FirebaseFirestore.instance;

  static Future<Map<String, dynamic>> _call(String name, Map<String, dynamic> data) async {
    final result = await BackendConfig.functions.httpsCallable(name).call<Map<String, dynamic>>(data);
    return Map<String, dynamic>.from(result.data);
  }

  static String? get _uid => FirebaseAuth.instance.currentUser?.uid;

  static Stream<List<EmergencyContact>> watchContacts() {
    final uid = _uid;
    if (uid == null) return const Stream.empty();
    return _db.collection('users').doc(uid).snapshots().map((d) => [
          for (final c in (d.data()?['emergencyContacts'] as List? ?? const []))
            EmergencyContact(name: (c as Map)['name'] as String? ?? '', phone: c['phone'] as String? ?? ''),
        ]);
  }

  static Future<void> saveContacts(List<EmergencyContact> contacts) =>
      _call('setEmergencyContacts', {'contacts': contacts.map((c) => c.toMap()).toList()});

  /// The doctor's open incident, if any.
  static Stream<Map<String, dynamic>?> watchOpenIncident() {
    final uid = _uid;
    if (uid == null) return const Stream.empty();
    return _db
        .collection('sosIncidents')
        .where('doctorId', isEqualTo: uid)
        .where('status', whereIn: ['active', 'acknowledged'])
        .limit(1)
        .snapshots()
        .map((s) => s.docs.isEmpty ? null : {'incidentId': s.docs.first.id, ...s.docs.first.data()});
  }

  static Stream<Map<String, dynamic>?> watchIncident(String incidentId) => _db
      .collection('sosIncidents')
      .doc(incidentId)
      .snapshots()
      .map((d) => d.exists ? {'incidentId': d.id, ...d.data()!} : null);

  static Map<String, dynamic>? _locationMap(dynamic pos) =>
      pos == null ? null : {'latitude': pos.latitude, 'longitude': pos.longitude, 'accuracyMeters': pos.accuracy};

  /// Sends the alert first and the position right after, so a slow GPS never delays help.
  static Future<Map<String, dynamic>> trigger({String? assignmentId}) async {
    final result = await _call('triggerSos', {if (assignmentId != null) 'assignmentId': assignmentId});
    SosTracker.start(result['incidentId'] as String);
    return result;
  }

  /// Returns the incident's status, so the caller stops once it is closed.
  static Future<String?> sendLocation(String incidentId) async {
    final location = _locationMap(await DeviceLocation.current(timeLimit: const Duration(seconds: 20)));
    if (location == null) return null;
    return (await _call('updateSosLocation', {'incidentId': incidentId, 'location': location}))['status'] as String?;
  }

  static Future<void> cancel(String incidentId, String reason) async {
    await _call('cancelSos', {'incidentId': incidentId, 'reason': reason});
    SosTracker.stop();
  }
}

/// Sends the phone's position every 30 seconds while an incident is open and the
/// app is in the foreground. Background tracking needs a permission this app
/// does not ask for.
class SosTracker {
  static Timer? _timer;
  static String? _incidentId;
  static bool _sending = false;

  static String? get incidentId => _incidentId;

  static void start(String incidentId) {
    if (_incidentId == incidentId && _timer != null) return;
    stop();
    _incidentId = incidentId;
    _send();
    _timer = Timer.periodic(const Duration(seconds: 30), (_) => _send());
  }

  static void stop() {
    _timer?.cancel();
    _timer = null;
    _incidentId = null;
  }

  static Future<void> _send() async {
    final id = _incidentId;
    if (id == null || _sending) return;
    _sending = true;
    try {
      final status = await SosRepository.sendLocation(id);
      if (status != null && status != 'active' && status != 'acknowledged' && _incidentId == id) stop();
    } catch (_) {
      // The next tick tries again.
    } finally {
      _sending = false;
    }
  }
}
