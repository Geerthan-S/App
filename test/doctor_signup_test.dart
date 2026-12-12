// Doctor-only sign-up (Dec 12): "Are you a doctor?", council -> degree ->
// specialty order, and the private "open to a permanent job" answer.

import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:healthcare_workforce/core/constants/app_constants.dart';
import 'package:healthcare_workforce/core/design_system/app_theme.dart';
import 'package:healthcare_workforce/core/firebase/app_firebase.dart';
import 'package:healthcare_workforce/features/doctor_profile/presentation/doctor_onboarding_screen.dart';
import 'package:healthcare_workforce/features/onboarding/presentation/role_selection_screen.dart';

Future<void> _pump(WidgetTester tester, Widget home, {bool hospitalsOpen = false}) async {
  AppFirebase.useForTesting(
    firestore: FakeFirebaseFirestore(),
    auth: MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'new-doctor')),
  );
  tester.view.physicalSize = const Size(1179, 4000);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ProviderScope(
    overrides: [hospitalSignupEnabledProvider.overrideWith((ref) async => hospitalsOpen)],
    child: MaterialApp(theme: AppTheme.lightTheme, home: home),
  ));
  await tester.pump(const Duration(milliseconds: 100));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    SharedPreferences.setMockInitialValues({});
  });

  group('specialties by degree', () {
    test('every degree offers at least one specialty, all from the main list', () {
      for (final degree in AppConstants.degrees) {
        final options = AppConstants.specialtiesFor(degree);
        expect(options, isNotEmpty, reason: degree);
        for (final s in options) {
          expect(AppConstants.specialties, contains(s), reason: '$degree: $s');
        }
      }
    });

    test('surgical degrees offer surgical specialties only', () {
      expect(AppConstants.specialtiesFor('MS'), contains('General Surgery'));
      expect(AppConstants.specialtiesFor('MS'), isNot(contains('Cardiology')));
      expect(AppConstants.specialtiesFor('DM'), contains('Cardiology'));
    });
  });

  group('are you a doctor', () {
    testWidgets('asks only whether you are a doctor while hospital sign-up is off', (tester) async {
      await _pump(tester, const RoleSelectionScreen());
      expect(find.text('Are you a doctor?'), findsOneWidget);
      expect(find.byKey(const Key('yes-doctor')), findsOneWidget);
      expect(find.byKey(const Key('hospital-signup')), findsNothing);
      expect(find.byKey(const Key('doctors-only-note')), findsNothing);

      await tester.tap(find.byKey(const Key('not-doctor')));
      await tester.pump();
      expect(find.byKey(const Key('doctors-only-note')), findsOneWidget);
    });
  });

  group('doctor details', () {
    testWidgets('council, then degree, then a specialty list that follows the degree', (tester) async {
      await _pump(tester, const DoctorOnboardingScreen());
      final council = tester.getTopLeft(find.text('Medical council')).dy;
      final degree = tester.getTopLeft(find.text('Highest degree')).dy;
      final specialty = tester.getTopLeft(find.text('Specialty (based on your degree)')).dy;
      expect(council < degree && degree < specialty, isTrue);

      await tester.tap(find.byKey(const Key('degree')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('MS').last);
      await tester.pumpAndSettle();
      expect(find.text('General Surgery'), findsOneWidget);
    });

    testWidgets('ticking "open to a permanent job" asks for the city or area', (tester) async {
      await _pump(tester, const DoctorOnboardingScreen());
      expect(find.byKey(const Key('permanent-location')), findsNothing);
      await tester.ensureVisible(find.byKey(const Key('permanent-job')));
      await tester.tap(find.byKey(const Key('permanent-job')));
      await tester.pump();
      expect(find.byKey(const Key('permanent-location')), findsOneWidget);
      expect(find.text('Only the meDiAC team sees this. It is not shown on your profile.'), findsOneWidget);
    });
  });
}
