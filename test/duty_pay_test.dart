import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/features/business/presentation/duty_pay_panel.dart';

void main() {
  test('pay status lines', () {
    expect(dutyPayStatusLine({'status': 'paid', 'daysLate': 0}), 'Paid on time');
    expect(dutyPayStatusLine({'status': 'paid', 'daysLate': 2}), 'Paid 2 days late');
    expect(dutyPayStatusLine({'status': 'reported'}), 'Marked paid · waiting for the doctor to confirm');
    expect(dutyPayStatusLine({'status': 'pending', 'dueAt': '2099-12-14T06:00:00Z'}), 'Payment due by 14 Dec');
    expect(dutyPayStatusLine({'status': 'pending', 'dueAt': '2020-12-14T06:00:00Z'}), 'Payment overdue since 14 Dec');
    expect(dutyPayStatusLine(null), '');
  });

  test('timing summary', () {
    expect(timingSummary(), '');
    final line = timingSummary(
      checkInIso: '2026-12-12T13:35:00Z',
      checkOutIso: '2026-12-12T21:00:00Z',
      startIso: '2026-12-12T13:30:00Z',
      endIso: '2026-12-12T21:30:00Z',
    );
    expect(line, contains('(5 min late)'));
    expect(line, contains('(left 30 min early)'));
    expect(line, endsWith('7.4 h worked'));
    expect(timingSummary(checkInIso: '2026-12-12T13:20:00Z', startIso: '2026-12-12T13:30:00Z'), contains('(on time)'));
    expect(timingSummary(checkInIso: '2026-12-12T15:00:00Z', startIso: '2026-12-12T13:30:00Z'), contains('(1 h 30 min late)'));
  });
}
