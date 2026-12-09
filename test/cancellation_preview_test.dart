import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/features/business/data/cancellation_repository.dart';

void main() {
  const tiers = [
    {'minHoursBeforeStart': 24, 'percent': 0},
    {'minHoursBeforeStart': 6, 'percent': 10},
    {'minHoursBeforeStart': 0, 'percent': 25},
  ];
  final now = DateTime.utc(2026, 12, 1);

  test('the compensation preview follows the server tiers', () {
    num percent(double hours) =>
        previewCompensationPercent(tiers, now.add(Duration(minutes: (hours * 60).round())), now: now);
    expect(percent(48), 0);
    expect(percent(23.5), 10);
    expect(percent(6), 10);
    expect(percent(5), 25);
    expect(percent(-2), 25);
    expect(previewCompensationPercent(const [], now, now: now), 0);
  });

  test('the cancellation summary shows counts only, and only with history', () {
    expect(cancellationSummary(null), isNull);
    expect(cancellationSummary({'confirmedBookings': 0, 'cancelledByPoster': 0}), isNull);
    expect(cancellationSummary({'confirmedBookings': 40, 'cancelledByPoster': 2, 'cancellationRate': 0.05}),
        '2 of 40 confirmed bookings cancelled by them (5%)');
  });

  test('every reason the app offers has readable text', () {
    for (final reasons in cancellationReasons.values) {
      expect(reasons.containsKey('other'), isTrue);
      expect(reasons.values.every((label) => label.isNotEmpty), isTrue);
    }
  });
}
