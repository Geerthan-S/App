// Renders real app screens with demo data into PNGs, with no device and no
// network. Not part of `flutter test` (lives outside test/). Run:
//   flutter test test_screens/render_screens_test.dart --dart-define=SHOTS_DIR=build/shots
// Each theme option in AppThemeVariant gets its own folder.

import 'dart:io';
import 'dart:ui' as ui;

import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:healthcare_workforce/core/design_system/app_theme.dart';
import 'package:healthcare_workforce/core/firebase/app_firebase.dart';
import 'package:healthcare_workforce/core/navigation/app_bottom_nav_bar.dart';
import 'package:healthcare_workforce/features/home/presentation/home_screen.dart';
import 'package:healthcare_workforce/features/hospital/presentation/hospital_dashboard_screen.dart';
import 'package:healthcare_workforce/features/duty_details/presentation/duty_details_screen.dart';
import 'package:healthcare_workforce/features/doctor_profile/presentation/doctor_profile_screen.dart';
import 'package:healthcare_workforce/features/duty_marketplace/data/duty_repository.dart';

import 'demo_data.dart';

const _outDir = String.fromEnvironment('SHOTS_DIR', defaultValue: 'build/shots');
const _only = String.fromEnvironment('SHOTS_VARIANT', defaultValue: '');

Future<void> _loadFonts() async {
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final f in files) {
      final bytes = File(f).readAsBytesSync();
      loader.addFont(Future.value(ByteData.view(bytes.buffer)));
    }
    await loader.load();
  }

  const g = 'assets/google_fonts';
  await family('PlusJakartaSans', [
    for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold']) '$g/PlusJakartaSans-$w.ttf',
  ]);
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? '/home/user/flutter';
  final mf = '$flutterRoot/bin/cache/artifacts/material_fonts';
  await family('MaterialIcons', ['$mf/MaterialIcons-Regular.otf']);
  await family('Roboto', ['$mf/Roboto-Regular.ttf', '$mf/Roboto-Medium.ttf', '$mf/Roboto-Bold.ttf']);
}

/// Answers Cloud Functions calls from canned demo data.
void _mockCallables() {
  const name = 'dev.flutter.pigeon.cloud_functions_platform_interface.CloudFunctionsHostApi.call';
  const codec = StandardMessageCodec();
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMessageHandler(name, (msg) async {
    final args = (codec.decodeMessage(msg) as List)[0] as Map;
    final fn = args['functionName'] as String;
    final result = DemoData.callable(fn);
    return codec.encodeMessage(<Object?>[result]);
  });
}

class _Shot {
  final String name;
  final Widget Function() build;
  final int navIndex;
  final bool hospitalNav;
  const _Shot(this.name, this.build, {this.navIndex = -1, this.hospitalNav = false});
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    _mockCallables();
    // ignore: invalid_use_of_visible_for_testing_member
    SharedPreferences.setMockInitialValues({});
    await _loadFonts();
  });

  final shots = <_Shot>[
    _Shot('1_doctor_home', () => const HomeScreen(), navIndex: 0),
    _Shot('2_hospital_dashboard', () => const HospitalDashboardScreen(), navIndex: 0, hospitalNav: true),
    _Shot('3_duty_details', () => DutyDetailsScreen(duty: DutyRepository.toUiMap(DemoData.featuredDutyId, DemoData.featuredDuty))),
    _Shot('4_doctor_profile', () => const DoctorProfileScreen(), navIndex: 4),
  ];

  for (final variant in AppThemeVariant.values) {
    if (_only.isNotEmpty && _only != variant.name) continue;
    for (final shot in shots) {
      testWidgets('${variant.name} ${shot.name}', (tester) async {
        final db = FakeFirebaseFirestore();
        final hospital = shot.hospitalNav;
        await DemoData.seed(db, asHospital: hospital);
        AppFirebase.useForTesting(
          firestore: db,
          auth: MockFirebaseAuth(
            signedIn: true,
            mockUser: MockUser(uid: hospital ? DemoData.hospitalUid : DemoData.doctorUid, displayName: 'Demo'),
          ),
        );
        AppThemeVariant.current = variant;

        tester.view.physicalSize = const Size(1179, 2556); // iPhone 15/16 Pro
        tester.view.devicePixelRatio = 3;
        tester.view.padding = const FakeViewPadding(top: 59 * 3, bottom: 34 * 3);
        tester.view.viewPadding = const FakeViewPadding(top: 59 * 3, bottom: 34 * 3);
        addTearDown(tester.view.reset);

        final key = GlobalKey();
        await tester.pumpWidget(
          ProviderScope(
            child: RepaintBoundary(
              key: key,
              child: MaterialApp(
                debugShowCheckedModeBanner: false,
                theme: AppTheme.lightTheme,
                home: shot.navIndex < 0
                    ? shot.build()
                    : Scaffold(
                        extendBody: true,
                        body: shot.build(),
                        bottomNavigationBar: AppBottomNavBar(
                          currentIndex: shot.navIndex,
                          destinations: hospital ? AppBottomNavBar.hospitalTabs : AppBottomNavBar.doctorTabs,
                          onTap: (_) {},
                        ),
                      ),
              ),
            ),
          ),
        );
        for (var i = 0; i < 20; i++) {
          await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
          await tester.pump(const Duration(milliseconds: 100));
        }
        await tester.pump(const Duration(seconds: 2));

        await tester.runAsync(() async {
          final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 3);
          final png = await image.toByteData(format: ui.ImageByteFormat.png);
          final file = File('$_outDir/${variant.name}/${shot.name}.png');
          file.parent.createSync(recursive: true);
          file.writeAsBytesSync(png!.buffer.asUint8List());
        });
      });
    }
  }
}
