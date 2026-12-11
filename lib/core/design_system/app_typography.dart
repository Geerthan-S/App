/**
 * Design System — Typography Tokens
 *
 * One clean sans-serif family (Plus Jakarta Sans) with a restrained
 * hierarchy: page title → section heading → card title → body → metadata.
 */

import 'package:flutter/material.dart';

class AppTypography {
  /// Bundled in assets/google_fonts and declared in pubspec.yaml (no runtime download).
  static const fontFamily = 'PlusJakartaSans';

  /// Plus Jakarta Sans has no Indian scripts. These names let Tamil, Hindi,
  /// Telugu, Malayalam and Kannada text pick a matching Noto face where one is
  /// installed; anywhere else the phone's own system fallback still applies.
  static const fontFamilyFallback = [
    'Noto Sans Tamil',
    'Noto Sans Devanagari',
    'Noto Sans Telugu',
    'Noto Sans Malayalam',
    'Noto Sans Kannada',
  ];

  /// Large page headlines (Home headline, Duty Details pay).
  static TextStyle display(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 30,
    fontWeight: FontWeight.w700,
    letterSpacing: -1.0,
    height: 1.12,
    color: color,
  );

  /// Money and other figures: tabular digits so columns of amounts align.
  static TextStyle amount(Color color, {double fontSize = 17}) =>
      TextStyle(
        fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
        fontSize: fontSize,
        fontWeight: FontWeight.w700,
        letterSpacing: fontSize >= 30 ? -1.6 : -0.3,
        height: 1.1,
        color: color,
        fontFeatures: const [FontFeature.tabularFigures()],
      );

  /// Page titles.
  static TextStyle headingLarge(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 22,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.4,
    height: 1.25,
    color: color,
  );

  /// Section headings and app bar titles.
  static TextStyle headingMedium(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 18,
    fontWeight: FontWeight.w700,
    letterSpacing: -0.2,
    height: 1.3,
    color: color,
  );

  /// Card titles.
  static TextStyle headingSmall(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 15,
    fontWeight: FontWeight.w600,
    letterSpacing: -0.1,
    height: 1.35,
    color: color,
  );

  static TextStyle bodyLarge(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 15,
    fontWeight: FontWeight.w500,
    height: 1.45,
    color: color,
  );

  static TextStyle bodyMedium(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 13,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: color,
  );

  /// Metadata and captions.
  static TextStyle bodySmall(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 12,
    fontWeight: FontWeight.w400,
    height: 1.4,
    color: color,
  );

  static TextStyle labelBold(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 13,
    fontWeight: FontWeight.w600,
    letterSpacing: 0.1,
    color: color,
  );

  /// Small uppercase-free overline used above grouped fields.
  static TextStyle overline(Color color) => TextStyle(
    fontFamily: fontFamily,
    fontFamilyFallback: fontFamilyFallback,
    fontSize: 11,
    fontWeight: FontWeight.w600,
    letterSpacing: 0.6,
    color: color,
  );
}
