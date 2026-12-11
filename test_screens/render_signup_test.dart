// Renders the doctor sign-up screens in every app language into PNGs.
// Not part of `flutter test`. Run:
//   flutter test test_screens/render_signup_test.dart --dart-define=SHOTS_DIR=build/shots \
//     --dart-define=INDIC_FONTS=/path/to/noto/ttfs
// Indic glyphs need Noto Sans fonts on disk; phones already have them.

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
import 'package:healthcare_workforce/core/localization/app_localizations.dart';
import 'package:healthcare_workforce/core/localization/language_provider.dart';
import 'package:healthcare_workforce/features/onboarding/presentation/role_selection_screen.dart';
import 'package:healthcare_workforce/features/doctor_profile/presentation/doctor_onboarding_screen.dart';

const _outDir = String.fromEnvironment('SHOTS_DIR', defaultValue: 'build/shots');
const _indic = String.fromEnvironment('INDIC_FONTS', defaultValue: '');

Future<void> _family(String name, List<String> files) async {
  final loader = FontLoader(name);
  for (final f in files) {
    final bytes = File(f).readAsBytesSync();
    loader.addFont(Future.value(ByteData.view(bytes.buffer)));
  }
  await loader.load();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    setupFirebaseCoreMocks();
    await Firebase.initializeApp();
    // ignore: invalid_use_of_visible_for_testing_member
    SharedPreferences.setMockInitialValues({});
    const g = 'assets/google_fonts';
    // Indic faces go into the same family so glyphs the Latin face lacks fall
    // through to them, the way the phone's system fallback does.
    final indic = _indic.isEmpty
        ? <String>[]
        : Directory(_indic).listSync().whereType<File>().map((f) => f.path).where((p) => p.endsWith('.ttf')).toList();
    await _family('PlusJakartaSans', [
      for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold']) '$g/PlusJakartaSans-$w.ttf',
    ]);
    for (final f in indic) {
      final script = f.split('/').last.split('-')[2];
      await _family('Noto Sans ${script[0].toUpperCase()}${script.substring(1)}', [f]);
    }
    final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? '/home/user/flutter';
    final mf = '$flutterRoot/bin/cache/artifacts/material_fonts';
    await _family('MaterialIcons', ['$mf/MaterialIcons-Regular.otf']);
    await _family('Roboto', ['$mf/Roboto-Regular.ttf', '$mf/Roboto-Medium.ttf', '$mf/Roboto-Bold.ttf']);
  });

  final screens = <String, Widget Function()>{
    'a_role': () => const RoleSelectionScreen(),
    'b_details': () => const DoctorOnboardingScreen(),
  };

  for (final lang in AppLocalizations.supportedLanguages) {
    for (final entry in screens.entries) {
      testWidgets('$lang ${entry.key}', (tester) async {
        AppFirebase.useForTesting(
          firestore: FakeFirebaseFirestore(),
          auth: MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'new-doctor', displayName: 'New')),
        );
        tester.view.physicalSize = const Size(1179, 2556);
        tester.view.devicePixelRatio = 3;
        tester.view.padding = const FakeViewPadding(top: 59 * 3, bottom: 34 * 3);
        addTearDown(tester.view.reset);

        final key = GlobalKey();
        final base = AppTheme.lightTheme;
        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              languageProvider.overrideWith((ref) => LanguageNotifier()..setLanguage(lang)),
            ],
            child: RepaintBoundary(
              key: key,
              child: MaterialApp(
                debugShowCheckedModeBanner: false,
                theme: base,
                home: entry.value(),
              ),
            ),
          ),
        );
        for (var i = 0; i < 10; i++) {
          await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
          await tester.pump(const Duration(milliseconds: 100));
        }
        await tester.runAsync(() async {
          final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 3);
          final png = await image.toByteData(format: ui.ImageByteFormat.png);
          final file = File('$_outDir/signup/${lang}_${entry.key}.png');
          file.parent.createSync(recursive: true);
          file.writeAsBytesSync(png!.buffer.asUint8List());
        });
      });
    }
  }
}
