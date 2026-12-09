import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/features/doctor_profile/presentation/track_record.dart';

void main() {
  test('status line says who cancelled and whether the doctor was on time', () {
    expect(trackRecordStatusLine({'status': 'cancelled', 'cancelledBy': 'doctor'}), 'Cancelled by the doctor');
    expect(trackRecordStatusLine({'status': 'cancelled', 'cancelledBy': 'poster'}), 'Cancelled by the hospital');
    expect(trackRecordStatusLine({'status': 'cancelled'}), 'Cancelled before confirmation');
    expect(trackRecordStatusLine({'status': 'completed', 'lateMinutes': 25}), 'Completed · checked in 25 min late');
    expect(trackRecordStatusLine({'status': 'completed', 'lateMinutes': 0}), 'Completed · on time');
    expect(trackRecordStatusLine({'status': 'completed'}), 'Completed');
  });
}
