// Public legal pages the stores require to be reachable from inside the app
// (Play User Data policy, Apple 5.1.1). One place so the URLs match the listing.
//
// BLOCKED_EXTERNAL: the pages are not published yet. Counsel-approved text goes to
// admin/legal/ (served by Firebase Hosting); see docs/store-compliance/AUDIT-2026-12-11.md B1, B2, B3.

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

class LegalLinks {
  static const _base = 'https://doctor-c7c29.web.app/legal';
  static final privacyPolicy = Uri.parse('$_base/privacy.html');
  static final termsOfUse = Uri.parse('$_base/terms.html');
  static final deleteAccount = Uri.parse('$_base/delete-account.html');

  static Future<void> open(BuildContext context, Uri url) async {
    final messenger = ScaffoldMessenger.of(context);
    if (!await launchUrl(url, mode: LaunchMode.externalApplication)) {
      messenger.showSnackBar(SnackBar(content: Text('Could not open $url')));
    }
  }
}
