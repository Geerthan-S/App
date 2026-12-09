import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/core/design_system/app_theme.dart';
import 'package:healthcare_workforce/features/safety/data/sos_repository.dart';
import 'package:healthcare_workforce/features/safety/presentation/sos_button.dart';

void main() {
  test('phone numbers become full international numbers', () {
    expect(EmergencyContact.normalisePhone('98000 00000'), '+919800000000');
    expect(EmergencyContact.normalisePhone('098000-00000'), '+919800000000');
    expect(EmergencyContact.normalisePhone('+91 98000 00000'), '+919800000000');
    expect(EmergencyContact.normalisePhone('0044 20 7946 0958'), '+442079460958');
    expect(EmergencyContact.normalisePhone('112'), isNull);
    expect(EmergencyContact.normalisePhone('12345 67890'), isNull);
    expect(EmergencyContact.normalisePhone(''), isNull);
  });

  testWidgets('the countdown can be cancelled before anything is sent', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(onPressed: () => SosCountdown.start(context), child: const Text('start')),
        ),
      ),
    ));
    await tester.tap(find.text('start'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('5'), findsOneWidget);
    expect(find.text('Call 112'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    expect(find.text('5'), findsNothing);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('sos-countdown')), findsNothing);
    // Long past zero: a cancelled countdown never fires.
    await tester.pump(const Duration(seconds: 10));
    expect(find.text('start'), findsOneWidget);
    expect(find.text('Sending…'), findsNothing);
  });
}
