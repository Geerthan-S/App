// Cancelling a confirmed booking: either side asks, the other agrees or
// declines, and HealthForce staff decide when they do not agree.

import 'package:cloud_firestore/cloud_firestore.dart';
import '../../../core/config/backend_config.dart';

enum BookingSide { doctor, poster }

class CancellationRepository {
  static Future<Map<String, dynamic>> _call(String name, Map<String, dynamic> data) async {
    final result = await BackendConfig.functions.httpsCallable(name).call<Map<String, dynamic>>(data);
    return Map<String, dynamic>.from(result.data);
  }

  static Stream<Map<String, dynamic>?> watchRequest(String requestId) => FirebaseFirestore.instance
      .collection('cancellationRequests')
      .doc(requestId)
      .snapshots()
      .map((d) => d.exists ? {'requestId': d.id, ...d.data()!} : null);

  static Future<Map<String, dynamic>> request(
    String assignmentId, {
    required String reasonCode,
    String? details,
    num? offeredCompensationInr,
  }) =>
      _call('requestAssignmentCancellation', {
        'assignmentId': assignmentId,
        'reasonCode': reasonCode,
        if (details != null && details.isNotEmpty) 'details': details,
        if (offeredCompensationInr != null) 'offeredCompensationInr': offeredCompensationInr,
      });

  static Future<Map<String, dynamic>> respond(String requestId, {required bool accept, String? note}) =>
      _call('respondToCancellation', {
        'requestId': requestId,
        'accept': accept,
        if (note != null && note.isNotEmpty) 'note': note,
      });

  /// Cancellation fees the user owes (`owed`) or is owed (`owedToMe`).
  static Future<Map<String, dynamic>> listDues() => _call('listMyCancellationDues', <String, dynamic>{});

  /// The side that is owed confirms it received the fee.
  static Future<Map<String, dynamic>> confirmDuePaid(String assignmentId) =>
      _call('confirmCancellationDuePaid', {'assignmentId': assignmentId});
}

/// Reason codes the server accepts for each side, with the text people read.
const cancellationReasons = <BookingSide, Map<String, String>>{
  BookingSide.poster: {
    'shift_cancelled': 'The shift is cancelled',
    'covered_internally': 'Covered by our own team',
    'facility_closed': 'The facility or ward is closed',
    'posted_by_mistake': 'Posted by mistake',
    'other': 'Other',
  },
  BookingSide.doctor: {
    'illness': 'Illness',
    'family_emergency': 'Family emergency',
    'travel_problem': 'Travel problem',
    'schedule_conflict': 'Schedule conflict',
    'other': 'Other',
  },
};

/// The share of the duty amount the cancelling side owes, as a preview. The
/// server computes the amount that counts.
num previewCompensationPercent(List<dynamic> tiers, DateTime start, {DateTime? now}) {
  if (tiers.isEmpty) return 0;
  final hours = start.difference(now ?? DateTime.now()).inSeconds / 3600;
  final sorted = tiers.map((t) => Map<String, dynamic>.from(t as Map)).toList()
    ..sort((a, b) => (b['minHoursBeforeStart'] as num).compareTo(a['minHoursBeforeStart'] as num));
  final tier = sorted.firstWhere((t) => hours >= (t['minHoursBeforeStart'] as num), orElse: () => sorted.last);
  return tier['percent'] as num;
}

/// "2 of 40 bookings cancelled by them (5%)", or null when there is nothing to show.
String? cancellationSummary(Map<dynamic, dynamic>? cancellations) {
  final confirmed = (cancellations?['confirmedBookings'] as num? ?? 0).toInt();
  if (confirmed == 0) return null;
  final cancelled = (cancellations?['cancelledByPoster'] as num? ?? 0).toInt();
  final rate = ((cancellations?['cancellationRate'] as num? ?? 0) * 100).round();
  return '$cancelled of $confirmed confirmed bookings cancelled by them ($rate%)';

}
