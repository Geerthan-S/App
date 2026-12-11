import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/features/doctor_profile/presentation/track_record.dart';

void main() {
  test('status line says who cancelled, why, payment and arrival', () {
    expect(trackRecordStatusLine({'status': 'cancelled', 'cancelledBy': 'doctor'}), 'Cancelled by the doctor');
    expect(trackRecordStatusLine({'status': 'cancelled', 'cancelledBy': 'poster', 'cancellationCategory': 'duty_changed'}),
        'Cancelled by the poster · duty changed');
    expect(trackRecordStatusLine({'status': 'cancelled', 'cancelledBy': 'doctor', 'cancellationCategory': 'personal'}),
        'Cancelled by the doctor · personal reason');
    expect(trackRecordStatusLine({'status': 'cancelled'}), 'Withdrawn before confirmation');
    expect(trackRecordStatusLine({'status': 'completed', 'lateMinutes': 25}), 'Completed · arrived 25 min late');
    expect(trackRecordStatusLine({'status': 'completed', 'lateMinutes': 0}), 'Completed on time');
    expect(trackRecordStatusLine({'status': 'completed'}), 'Completed');
    expect(trackRecordStatusLine({'status': 'completed', 'outcome': 'completed_on_time', 'lateMinutes': 0}), 'Completed on time');
    expect(trackRecordStatusLine({'status': 'completed', 'outcome': 'completed_delayed', 'paymentDaysLate': 3}),
        'Completed · paid 3 days late');
    expect(trackRecordStatusLine({'status': 'completed', 'outcome': 'payment_pending', 'lateMinutes': 12}),
        'Completed · payment pending · arrived 12 min late');
    expect(memberSinceLabel('2026-03-04T00:00:00Z'), 'Member since Mar 2026');
  });
}
