/**
 * Application GoRouter Configuration with Auth & Role Routing
 */

import '../firebase/app_firebase.dart';
import '../../features/business/presentation/premium_screen.dart';
import '../../features/business/presentation/solo_practice_screen.dart';
import '../../features/safety/presentation/safety_screen.dart';
import '../../features/channels/presentation/channels_screen.dart';
import '../../features/channels/domain/chat_models.dart';
import '../../features/channels/presentation/channel_screen.dart';
import '../../features/channels/presentation/ai_assistant_screen.dart';
import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'main_scaffold.dart';
import 'app_bottom_nav_bar.dart';
import '../../features/hospital/presentation/current_hospital.dart';
import 'onboarding_gate.dart';
import '../logging/app_logger.dart';
import '../errors/error_screens.dart';
import '../../features/auth/presentation/login_screen.dart';
import '../../features/auth/presentation/otp_screen.dart';
import '../../features/auth/presentation/consent_screen.dart';
import '../../features/onboarding/presentation/role_selection_screen.dart';
import '../../features/doctor_profile/presentation/doctor_onboarding_screen.dart';
import '../../features/doctor_profile/presentation/doctor_profile_screen.dart';
import '../../features/doctor_profile/presentation/hospital_info_screen.dart';
import '../../features/doctor_profile/presentation/reviews_screen.dart';
import '../../features/verification/presentation/verification_center_screen.dart';
import '../../features/duty_marketplace/presentation/duty_marketplace_screen.dart';
import '../../features/duty_details/presentation/duty_details_screen.dart';
import '../../features/duty_post_details/presentation/duty_post_details_screen.dart';
import '../../features/hospital/presentation/hospital_dashboard_screen.dart';
import '../../features/hospital/presentation/hospital_profile_screen.dart';
import '../../features/hospital/presentation/create_duty_screen.dart';
import '../../features/notifications/presentation/notifications_screen.dart';
import '../../features/settings/presentation/settings_screen.dart';
import '../../features/settings/presentation/privacy_screen.dart';
import '../../features/settings/presentation/devices_screen.dart';
import '../../features/settings/presentation/notification_preferences_screen.dart';
import '../../features/hospital/presentation/team_screen.dart';
import '../../features/hospital/presentation/invitations_screen.dart';
import '../../features/home/presentation/home_screen.dart';
import '../../features/search/presentation/search_screen.dart';
import '../../features/add_post/presentation/add_post_screen.dart';
import '../../features/messages/presentation/messages_screen.dart';
import '../../features/chat/presentation/chat_screen.dart';
import '../../features/chat/presentation/chats_screen.dart';
import '../../features/chat/data/chat_repository.dart';

/// Also used to show an SOS dialog from a push, which has no screen of its own.
final GlobalKey<NavigatorState> rootNavigatorKey = GlobalKey<NavigatorState>();

/// Bridges a [Stream] into a [Listenable] so GoRouter re-evaluates its
/// `redirect` callback whenever Firebase's auth state changes.
class GoRouterRefreshStream extends ChangeNotifier {
  GoRouterRefreshStream(Stream<dynamic> stream) {
    notifyListeners();
    _subscription = stream.listen((_) => notifyListeners());
  }

  late final StreamSubscription<dynamic> _subscription;

  @override
  void dispose() {
    _subscription.cancel();
    super.dispose();
  }
}

/// Firebase may have failed to start (offline preview, bad config). Touching
/// AppFirebase.auth then throws, so routing treats the user as signed out.
bool get _firebaseReady => Firebase.apps.isNotEmpty;

final appRouter = GoRouter(
  navigatorKey: rootNavigatorKey,
  initialLocation: '/login',
  refreshListenable: GoRouterRefreshStream(
    _firebaseReady ? AppFirebase.auth.authStateChanges() : const Stream<User?>.empty(),
  ),
  errorBuilder: (context, state) =>
      NotFoundScreen(attemptedPath: state.uri.toString()),
  redirect: (context, state) async {
    final user = _firebaseReady ? AppFirebase.auth.currentUser : null;
    final location = state.matchedLocation;
    final isLoggingIn = location == '/login';
    // '/otp' is reached mid phone-verification, before Firebase has signed
    // the user in, so it must stay reachable without an active session.
    final isPublicRoute = isLoggingIn || location == '/otp';

    if (user == null) {
      OnboardingGate.reset();
      return isPublicRoute ? null : '/login';
    }

    // Signed-in users resume onboarding from server-owned state: nothing past
    // the consent screen is reachable until the current consent is recorded.
    bool consented;
    try {
      consented = await OnboardingGate.hasCurrentConsent(user.uid);
    } catch (e, st) {
      // Callables enforce consent server-side regardless; do not trap the user
      // on a screen when the state cannot be read (e.g. offline).
      AppLogger.error(
        'Could not read onboarding state',
        error: e,
        stackTrace: st,
      );
      return isLoggingIn ? '/home' : null;
    }
    if (!consented) {
      return location == '/consent' ? null : '/consent';
    }
    // Sign-in and the consent screen hand a returning user to their own
    // workspace instead of the doctor shell or the role picker.
    if (isLoggingIn || location == '/otp' || location == '/consent') {
      try {
        return await OnboardingGate.landingFor(user.uid);
      } catch (e, st) {
        AppLogger.error('Could not decide the landing page', error: e, stackTrace: st);
        return '/home';
      }
    }
    return null;
  },
  routes: [
    GoRoute(path: '/login', builder: (context, state) => const LoginScreen()),
    GoRoute(
      path: '/otp',
      // Arguments only exist in memory; a browser refresh or direct link has
      // none, so send the user back to request a new code.
      redirect: (context, state) =>
          state.extra is Map<String, String> ? null : '/login',
      builder: (context, state) {
        final extra = state.extra as Map<String, String>;
        return OtpScreen(
          phoneNumber: extra['phoneNumber']!,
          verificationId: extra['verificationId']!,
        );
      },
    ),
    GoRoute(
      path: '/consent',
      builder: (context, state) => const ConsentScreen(),
    ),
    GoRoute(
      path: '/role-selection',
      builder: (context, state) => const RoleSelectionScreen(),
    ),
    GoRoute(
      path: '/doctor-onboarding',
      builder: (context, state) => const DoctorOnboardingScreen(),
    ),
    GoRoute(
      path: '/hospital-profile',
      builder: (context, state) => const HospitalProfileScreen(),
    ),
    GoRoute(
      path: '/create-duty',
      builder: (context, state) => const CreateDutyScreen(),
    ),
    GoRoute(
      path: '/duty-details',
      builder: (context, state) {
        final duty = state.extra;
        if (duty is! Map<String, dynamic>) {
          return ContentNotFoundScreen(
            title: 'Duty Not Found',
            message:
                'This duty may have been filled, removed, or is no longer available.',
            icon: Icons.event_busy_outlined,
            actionLabel: 'Back to Marketplace',
            onAction: () => context.go('/marketplace'),
          );
        }
        return DutyDetailsScreen(duty: duty);
      },
    ),
    GoRoute(
      path: '/post-details',
      builder: (context, state) {
        final duty = state.extra;
        if (duty is! Map<String, dynamic>) {
          return ContentNotFoundScreen(
            title: 'Post Not Found',
            message:
                'This post may have been removed by its author or is no longer available.',
            icon: Icons.article_outlined,
            actionLabel: 'Back to Home',
            onAction: () => context.go('/home'),
          );
        }
        return DutyPostDetailsScreen(duty: duty);
      },
    ),
    GoRoute(
      path: '/chats',
      builder: (context, state) {
        final extra = state.extra is Map ? state.extra as Map : const <String, dynamic>{};
        return ChatsScreen(
          organizationId: extra['organizationId'] as String?,
          organizationName: extra['organizationName'] as String?,
        );
      },
    ),
    GoRoute(
      path: '/chat',
      builder: (context, state) {
        final extra = state.extra;
        if (extra is! Map || extra['conversationId'] is! String) {
          return ContentNotFoundScreen(
            title: 'Conversation Not Found',
            message: 'This conversation may have been removed or is no longer available.',
            icon: Icons.forum_outlined,
            actionLabel: 'Back to Chats',
            onAction: () => context.go('/chats'),
          );
        }
        return ChatScreen(
          conversationId: extra['conversationId'] as String,
          viewer: extra['side'] == 'organization' ? ChatSide.organization : ChatSide.doctor,
          title: extra['title'] as String? ?? 'Chat',
        );
      },
    ),
    GoRoute(path: '/premium', builder: (context, state) => const PremiumScreen()),
    GoRoute(path: '/safety', builder: (context, state) => const SafetyScreen()),
    GoRoute(path: '/solo-practice', builder: (context, state) => const SoloPracticeScreen()),
    GoRoute(path: '/channels', builder: (context, state) => const ChannelsScreen()),
    GoRoute(path: '/ai-assistant', builder: (context, state) => const AiAssistantScreen()),
    GoRoute(
      path: '/channel',
      redirect: (context, state) {
        final extra = state.extra;
        return extra is Map && (extra['channelId'] is String || extra['threadId'] is String) ? null : '/channels';
      },
      builder: (context, state) {
        final extra = state.extra as Map;
        final threadId = extra['threadId'] as String?;
        return ChannelScreen(
          chat: threadId != null ? ChatRef.direct(threadId) : ChatRef.channel(extra['channelId'] as String),
          name: extra['name'] as String? ?? 'Chat',
        );
      },
    ),
    GoRoute(path: '/privacy', builder: (context, state) => const PrivacyScreen()),
    GoRoute(path: '/devices', builder: (context, state) => const DevicesScreen()),
    GoRoute(
      path: '/notification-preferences',
      builder: (context, state) => const NotificationPreferencesScreen(),
    ),
    GoRoute(path: '/invitations', builder: (context, state) => const InvitationsScreen()),
    GoRoute(
      path: '/hospital-team',
      redirect: (context, state) => state.extra is Map<String, String> ? null : '/hospital-dashboard',
      builder: (context, state) {
        final extra = state.extra as Map<String, String>;
        return TeamScreen(
          organizationId: extra['organizationId']!,
          organizationName: extra['organizationName'] ?? '',
        );
      },
    ),
    GoRoute(
      path: '/verification',
      builder: (context, state) => const VerificationCenterScreen(),
    ),
    GoRoute(
      path: '/notifications',
      builder: (context, state) => const NotificationsScreen(),
    ),
    GoRoute(
      path: '/settings',
      builder: (context, state) => const SettingsScreen(),
    ),
    GoRoute(
      path: '/hospital-info',
      builder: (context, state) {
        final extra = state.extra;
        final orgId = extra is Map<String, dynamic>
            ? extra['organizationId'] as String?
            : null;
        return HospitalInfoScreen(
          organizationId: orgId,
          acceptLabel: extra is Map<String, dynamic>
              ? extra['acceptLabel'] as String?
              : null,
        );
      },
    ),
    GoRoute(
      path: '/reviews',
      builder: (context, state) {
        final extra = state.extra;
        if (extra is! Map<String, dynamic> ||
            extra['title'] is! String ||
            extra['reviews'] is! List<Map<String, dynamic>>) {
          return NotFoundScreen(attemptedPath: state.uri.toString());
        }
        return ReviewsScreen(
          title: extra['title'] as String,
          reviews: extra['reviews'] as List<Map<String, dynamic>>,
        );
      },
    ),

    // Duty marketplace screens remain fully intact and reachable by direct
    // path; they are no longer part of the bottom navigation shell below.
    GoRoute(
      path: '/marketplace',
      builder: (context, state) => const DutyMarketplaceScreen(),
    ),
    // The former local-only demo screens for applications and assignments
    // were retired; offers and duties are handled by the persisted workflow
    // in My Duties, so old links land there.
    GoRoute(path: '/applications', redirect: (context, state) => '/messages'),
    GoRoute(path: '/assignments', redirect: (context, state) => '/messages'),

    // Hospital workspace: Dashboard / Chats / Team / Settings.
    StatefulShellRoute.indexedStack(
      builder: (context, state, navigationShell) =>
          MainScaffold(navigationShell: navigationShell, destinations: AppBottomNavBar.hospitalTabs),
      branches: [
        StatefulShellBranch(routes: [
          GoRoute(path: '/hospital-dashboard', builder: (context, state) => const HospitalDashboardScreen()),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(
            path: '/hospital-chats',
            builder: (context, state) => HospitalTab(
              title: 'Chats',
              builder: (h) => ChatsScreen(key: ValueKey(h.id), organizationId: h.id, organizationName: h.name),
            ),
          ),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(
            path: '/hospital-members',
            builder: (context, state) => HospitalTab(
              title: 'Team',
              builder: (h) => TeamScreen(key: ValueKey(h.id), organizationId: h.id, organizationName: h.name),
            ),
          ),
        ]),
        StatefulShellBranch(routes: [
          GoRoute(path: '/hospital-settings', builder: (context, state) => const SettingsScreen()),
        ]),
      ],
    ),

    // Stateful Nested Shell for Main Bottom Navigation
    // Home / Search / Post (/add-post) / Duties (/messages, My Duties) / Profile
    StatefulShellRoute.indexedStack(
      builder: (context, state, navigationShell) =>
          MainScaffold(navigationShell: navigationShell),
      branches: [
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/home',
              builder: (context, state) => const HomeScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/search',
              builder: (context, state) => const SearchScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/add-post',
              builder: (context, state) => const AddPostScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/messages',
              builder: (context, state) => const MessagesScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/profile',
              builder: (context, state) => const DoctorProfileScreen(),
            ),
          ],
        ),
      ],
    ),
  ],
);
