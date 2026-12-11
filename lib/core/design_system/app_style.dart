/**
 * Design System — Look options (Dec 2026 redesign)
 *
 * The palette stays Royal Blue + navy from the logo. What changes between the
 * options is the shape language: how the page header is drawn, how cards are
 * separated from the canvas, button shape and the navigation bar.
 * Screens read these through `context.appStyle`.
 */

import 'package:flutter/material.dart';

/// How a workspace's summary header (doctor home, hospital dashboard) is drawn.
enum HeroKind {
  /// Original: headline text straight on the canvas.
  plain,

  /// Headline on the canvas, figures in a white stat card below it.
  statCard,

  /// Full-width navy band under the status bar, white text and stat chips.
  band,

  /// Rounded gradient card (royal → cyan, from the logo swoosh).
  gradientCard, gradientBand,
}

class AppStyle extends ThemeExtension<AppStyle> {
  final HeroKind hero;
  final List<Color> heroGradient;
  final List<Color>? canvasGradient;
  final double cardRadius;
  final bool cardBorder;
  final bool cardShadow;
  final double buttonRadius;
  final List<Color>? buttonGradient;
  final bool darkNavBar;

  const AppStyle({
    required this.hero,
    required this.heroGradient,
    this.canvasGradient,
    required this.cardRadius,
    required this.cardBorder,
    required this.cardShadow,
    required this.buttonRadius,
    this.buttonGradient,
    this.darkNavBar = false,
  });

  static const original = AppStyle(
    hero: HeroKind.plain,
    heroGradient: [Color(0xFF0B1E3F), Color(0xFF0B1E3F)],
    cardRadius: 20,
    cardBorder: false,
    cardShadow: false,
    buttonRadius: 14,
  );

  static const clinical = AppStyle(
    hero: HeroKind.statCard,
    heroGradient: [Color(0xFF0B1E3F), Color(0xFF0B1E3F)],
    cardRadius: 16,
    cardBorder: true,
    cardShadow: true,
    buttonRadius: 12,
  );

  static const midnight = AppStyle(
    hero: HeroKind.band,
    heroGradient: [Color(0xFF0B1E3F), Color(0xFF16336E)],
    cardRadius: 20,
    cardBorder: false,
    cardShadow: true,
    buttonRadius: 16,
    buttonGradient: [Color(0xFF2563EB), Color(0xFF1D4ED8)],
    darkNavBar: true,
  );

  static const sky = AppStyle(
    hero: HeroKind.gradientCard,
    heroGradient: [Color(0xFF1D4ED8), Color(0xFF2563EB), Color(0xFF0EA5E9)],
    canvasGradient: [Color(0xFFE6F0FF), Color(0xFFF7FAFF)],
    cardRadius: 24,
    cardBorder: false,
    cardShadow: true,
    buttonRadius: 999,
    buttonGradient: [Color(0xFF2563EB), Color(0xFF0EA5E9)],
  );

  /// Chosen look (Dec 12): Midnight Navy's full-width curved top band,
  /// fading from deep navy into royal blue, with pill-shaped stats and buttons.
  static const midnightFade = AppStyle(
    hero: HeroKind.gradientBand,
    heroGradient: [Color(0xFF0A1A38), Color(0xFF14306A), Color(0xFF2563EB)],
    canvasGradient: [Color(0xFFEEF3FB), Color(0xFFF7F9FD)],
    cardRadius: 22,
    cardBorder: false,
    cardShadow: true,
    buttonRadius: 999,
    buttonGradient: [Color(0xFF1D4ED8), Color(0xFF3B82F6)],
    darkNavBar: true,
  );

  @override
  AppStyle copyWith() => this;

  @override
  AppStyle lerp(ThemeExtension<AppStyle>? other, double t) =>
      other is AppStyle && t >= 0.5 ? other : this;
}

extension AppStyleContextX on BuildContext {
  AppStyle get appStyle => Theme.of(this).extension<AppStyle>() ?? AppStyle.original;
}
