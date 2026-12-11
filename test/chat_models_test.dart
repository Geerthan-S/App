import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/core/design_system/app_theme.dart';
import 'package:healthcare_workforce/features/channels/domain/chat_models.dart';
import 'package:healthcare_workforce/features/channels/presentation/message_bubble.dart';

void main() {
  test('unread counts messages since the last read, not my own', () {
    const chat = {'messageCount': 9, 'lastMessageAtMs': 1000, 'lastSenderId': 'other'};
    expect(unreadCount(chat, {'lastReadCount': 6}, 'me'), 3);
    expect(unreadCount(chat, {'lastReadCount': 9}, 'me'), 0);
    expect(unreadCount({...chat, 'lastSenderId': 'me'}, {'lastReadCount': 6}, 'me'), 0);
    // A member from before read state was stored.
    expect(unreadCount(chat, {'role': 'member'}, 'me'), 1);
    expect(unreadCount(chat, {'lastReadAtMs': 2000}, 'me'), 0);
    expect(unreadCount(const {'messageCount': 0}, null, 'me'), 0);
  });

  test('read ticks and seen-by follow lastReadAt', () {
    const message = {'senderId': 'me', 'createdAtMs': 500};
    expect(isReadBy(message, {'lastReadAtMs': 500}), isTrue);
    expect(isReadBy(message, {'lastReadAtMs': 499}), isFalse);
    expect(isReadBy(message, null), isFalse);
    expect(seenBy(message, [
      {'uid': 'me', 'lastReadAtMs': 900},
      {'uid': 'a', 'lastReadAtMs': 900},
      {'uid': 'b', 'lastReadAtMs': 100},
    ]), 1);
  });

  test('chats sort newest first and direct chats show the other doctor', () {
    final direct = ChatSummary.direct(const {
      'id': 'a_me', 'participants': ['a', 'me'], 'names': {'a': 'Dr. Asha', 'me': 'Dr. Me'}, 'lastMessageAtMs': 50, 'messageCount': 1, 'lastSenderId': 'a',
    }, const {'lastReadCount': 0}, 'me');
    final channel = ChatSummary.channel(const {'id': 'c1', 'name': 'Rounds', 'lastMessageAtMs': 90, 'visibility': 'private'}, null, 'me');
    final quiet = ChatSummary.channel(const {'id': 'c2', 'name': 'Quiet'}, null, 'me');
    expect(direct.title, 'Dr. Asha');
    expect(direct.otherUid, 'a');
    expect(direct.unread, 1);
    expect(sortChats([quiet, direct, channel]).map((c) => c.title), ['Rounds', 'Dr. Asha', 'Quiet']);
    expect(direct.ref.toMap(), {'threadId': 'a_me'});
    expect(channel.ref.toMap(), {'channelId': 'c1'});
    expect(channel.ref, const ChatRef.channel('c1'));
  });

  test('my reaction and messages I deleted for myself', () {
    expect(myReaction({'reactions': {'👍': ['a'], '🙏': ['me']}}, 'me'), '🙏');
    expect(myReaction(const {}, 'me'), isNull);
    expect(visibleMessages([
      {'messageId': '1'},
      {'messageId': '2', 'deletedFor': ['me']},
    ], 'me').map((m) => m['messageId']), ['1']);
  });

  testWidgets('a bubble shows the reply, the forwarded mark, reactions and the read tick', (tester) async {
    Future<void> show(Map<String, dynamic> message, {bool mine = true, bool? read}) => tester.pumpWidget(MaterialApp(
          theme: AppTheme.lightTheme,
          home: Scaffold(body: MessageBubble(message: message, mine: mine, read: read)),
        ));
    await show({
      'type': 'text',
      'text': 'Agreed',
      'forwarded': true,
      'replyTo': {'senderName': 'Dr. Asha', 'preview': 'Start fluids?'},
      'reactions': {'👍': ['a', 'b']},
    }, read: true);
    expect(find.text('Agreed'), findsOneWidget);
    expect(find.text('Forwarded'), findsOneWidget);
    expect(find.text('Start fluids?'), findsOneWidget);
    expect(find.text('👍 2'), findsOneWidget);
    expect(find.byIcon(Icons.done_all_rounded), findsOneWidget);

    await show({'type': 'text', 'text': 'Secret', 'deleted': true, 'reactions': {'👍': ['a']}}, read: false);
    expect(find.text('Message removed'), findsOneWidget);
    expect(find.text('Secret'), findsNothing);
    expect(find.text('👍 1'), findsNothing);
  });
}
