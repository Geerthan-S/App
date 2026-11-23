import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/core/services/push_message_handler.dart';

void main() {
  test('a tapped push opens its chat, the safety screen or the inbox', () {
    final direct = routeForPush({'eventType': 'chat.direct_message', 'threadId': 'a_b'}, title: 'Dr. A');
    expect(direct.path, '/channel');
    expect(direct.extra, {'threadId': 'a_b', 'name': 'Dr. A'});
    expect(routeForPush({'eventType': 'chat.channel_message', 'channelId': 'c1'}).extra, {'channelId': 'c1', 'name': 'Channel'});
    expect(routeForPush({'eventType': 'sos.resolved', 'incidentId': 'i1'}).path, '/safety');
    expect(routeForPush({'eventType': 'sos.triggered', 'incidentId': 'i1'}).path, '/notifications');
    expect(routeForPush({'eventType': 'assignment.confirmed'}).path, '/notifications');
    expect(routeForPush({}).path, '/notifications');
  });

  test('only urgent events interrupt an open app', () {
    expect(isUrgentPush('sos.triggered'), isTrue);
    expect(isUrgentPush('cancellation.requested'), isTrue);
    expect(isUrgentPush('chat.channel_message'), isFalse);
    expect(isUrgentPush('duty.early_access'), isFalse);
  });

  testWidgets('an SOS stays on screen until it is acknowledged', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () => showSosAlert(context, title: 'SOS from a doctor on shift', body: 'Dr. Asha pressed SOS'),
          child: const Text('go'),
        ),
      ),
    ));
    await tester.tap(find.text('go'));
    await tester.pumpAndSettle();
    expect(find.text('Call 112'), findsOneWidget);
    await tester.tapAt(const Offset(5, 5)); // outside the dialog
    await tester.pumpAndSettle();
    expect(find.text('SOS from a doctor on shift'), findsOneWidget);
    await tester.tap(find.text('I have seen this'));
    await tester.pumpAndSettle();
    expect(find.text('SOS from a doctor on shift'), findsNothing);
  });
}
