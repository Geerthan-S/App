// What happens when a push arrives while the app is open, and when one is
// tapped. Android shows nothing by itself for a push to an open app, so an SOS
// opens a dialog here and other urgent messages show a banner.

import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../design_system/app_colors.dart';
import '../navigation/app_router.dart';

/// Where a tapped push leads. Chats open directly; the rest open the inbox,
/// which already knows how to continue for doctors and hospitals.
({String path, Map<String, dynamic>? extra}) routeForPush(Map<String, dynamic> data, {String? title}) {
  final eventType = data['eventType'] as String? ?? '';
  final threadId = data['threadId'] as String? ?? '';
  final channelId = data['channelId'] as String? ?? '';
  if (eventType.startsWith('chat.') && threadId.isNotEmpty) return (path: '/channel', extra: {'threadId': threadId, 'name': title ?? 'Chat'});
  if (eventType.startsWith('chat.') && channelId.isNotEmpty) return (path: '/channel', extra: {'channelId': channelId, 'name': title ?? 'Channel'});
  if (eventType == 'sos.acknowledged' || eventType == 'sos.resolved') return (path: '/safety', extra: null);
  return (path: '/notifications', extra: null);
}

/// Shown as a banner while the app is open; everything else waits in the inbox or the chat.
bool isUrgentPush(String eventType) =>
    eventType.startsWith('sos.') ||
    const {'application.selected', 'assignment.cancelled', 'assignment.expired', 'cancellation.requested'}.contains(eventType);

class PushMessageHandler {
  static StreamSubscription<RemoteMessage>? _foreground;
  static StreamSubscription<RemoteMessage>? _opened;

  static void start() {
    _foreground ??= FirebaseMessaging.onMessage.listen(_onForeground);
    _opened ??= FirebaseMessaging.onMessageOpenedApp.listen(_open);
    // The tap that launched the app.
    FirebaseMessaging.instance.getInitialMessage().then((m) {
      if (m != null) _openWhenReady(m);
    });
  }

  static void _onForeground(RemoteMessage message) {
    final eventType = message.data['eventType'] as String? ?? '';
    final context = rootNavigatorKey.currentContext;
    if (context == null || !isUrgentPush(eventType)) return;
    final title = message.notification?.title ?? 'HealthForce';
    final body = message.notification?.body ?? '';
    if (eventType == 'sos.triggered') {
      showSosAlert(context, title: title, body: body);
      return;
    }
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(
      duration: const Duration(seconds: 8),
      content: Text('$title\n$body'),
      action: SnackBarAction(label: 'Open', onPressed: () => _open(message)),
    ));
  }

  static void _open(RemoteMessage message) {
    if (FirebaseAuth.instance.currentUser == null) return;
    final target = routeForPush(message.data, title: message.notification?.title);
    appRouter.push(target.path, extra: target.extra);
  }

  /// On a cold start the router first decides where a signed-in person lands.
  static Future<void> _openWhenReady(RemoteMessage message) async {
    const entry = {'/login', '/otp', '/consent', '', '/'};
    for (var i = 0; i < 40; i++) {
      await Future<void>.delayed(const Duration(milliseconds: 250));
      if (rootNavigatorKey.currentContext == null) continue;
      if (!entry.contains(appRouter.routerDelegate.currentConfiguration.uri.path)) {
        _open(message);
        return;
      }
    }
  }
}

/// Stays until someone reads it: not dismissed by tapping outside.
Future<void> showSosAlert(BuildContext context, {required String title, required String body}) => showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Icons.sos, color: AppColors.rose, size: 40),
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(onPressed: () => launchUrl(Uri(scheme: 'tel', path: '112')), child: const Text('Call 112')),
          ElevatedButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('I have seen this')),
        ],
      ),
    );
