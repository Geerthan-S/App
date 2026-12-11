/// Riverpod language state. The choice is saved on the device so the app
/// opens in the same language next time.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app_localizations.dart';

class LanguageNotifier extends StateNotifier<String> {
  static const _prefsKey = 'app_language';

  /// Set once the user picks a language, so a slow read of the saved choice
  /// can never undo a pick made a moment earlier.
  bool _picked = false;

  LanguageNotifier() : super('en') {
    _restore();
  }

  Future<void> _restore() async {
    try {
      final saved = (await SharedPreferences.getInstance()).getString(_prefsKey);
      if (!_picked && saved != null && AppLocalizations.supportedLanguages.contains(saved) && mounted) {
        state = saved;
      }
    } catch (_) {
      // No saved choice (or storage unavailable): stay on English.
    }
  }

  void setLanguage(String code) {
    if (!AppLocalizations.supportedLanguages.contains(code)) return;
    _picked = true;
    state = code;
    SharedPreferences.getInstance().then((p) => p.setString(_prefsKey, code)).ignore();
  }
}

final languageProvider = StateNotifierProvider<LanguageNotifier, String>((ref) {
  return LanguageNotifier();
});

final localizationProvider = Provider<AppLocalizations>((ref) {
  final langCode = ref.watch(languageProvider);
  return AppLocalizations(langCode);
});
