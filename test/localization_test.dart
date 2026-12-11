import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/core/localization/app_localizations.dart';

void main() {
  test('every language has exactly the same keys as English, none empty', () {
    final tables = AppLocalizations.tablesForTest;
    final en = tables['en']!.keys.toSet();
    for (final code in AppLocalizations.supportedLanguages) {
      final t = tables[code];
      expect(t, isNotNull, reason: code);
      expect(t!.keys.toSet(), en, reason: 'keys differ in $code');
      for (final e in t.entries) {
        expect(e.value.trim(), isNotEmpty, reason: '$code.${e.key}');
      }
    }
  });

  test('brand name is meDiAC in every language and step text fills in', () {
    for (final code in AppLocalizations.supportedLanguages) {
      final loc = AppLocalizations(code);
      expect(loc.translate('appName'), 'meDiAC');
      final step = loc.step(2, 3);
      expect(step, contains('2'));
      expect(step, contains('3'));
      expect(step, isNot(contains('{')));
    }
  });
}
