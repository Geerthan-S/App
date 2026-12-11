/**
 * Design System — Royal Blue Palette (option 2, chosen 2026-12-11)
 *
 * Cool off-white canvas, white surfaces, navy ink for the hero surface and
 * headings, royal blue for primary actions and selection, and a pale blue
 * highlight used sparingly (status tags, the most urgent item). Status colors
 * are muted so they read as information rather than decoration. Text pairs
 * meet WCAG AA (4.5:1) on their backgrounds.
 */

import 'package:flutter/material.dart';

class AppColors {
  // Brand
  static const Color ink = Color(0xFF0B1E3F); // Navy: hero surfaces, headings
  static const Color royal = Color(0xFF2563EB); // Primary actions, selection
  static const Color lime = Color(0xFFE0EDFF); // Pale blue highlight (name kept for callers)
  static const Color onLime = Color(0xFF0B1E3F);

  // Status
  static const Color emerald = Color(0xFF1F8A5B); // Success / Verified
  static const Color amber = Color(0xFFB7791F); // Warning / Pending / Scarcity
  static const Color rose = Color(0xFFD64545); // Error / Rejected

  // Dark Theme Surfaces (optional theme — light is the default)
  static const Color bgDark = Color(0xFF0A1426);
  static const Color surfaceDark = Color(0xFF111D33);
  static const Color surfaceElevatedDark = Color(0xFF1A2742);
  static const Color borderDark = Color(0xFF24324F);

  // Light Theme Surfaces
  static const Color bgLight = Color(0xFFF4F7FC); // Cool canvas
  static const Color surfaceLight = Color(0xFFFFFFFF); // Surfaces
  static const Color surfaceElevatedLight = Color(
    0xFFE9EEF7,
  ); // Muted fills (fields, avatars, tracks)
  static const Color borderLight = Color(0xFFDFE5F0); // Hairline dividers

  // Text Neutral Tokens
  static const Color textDarkPrimary = Color(0xFFEEF3FF);
  static const Color textDarkSecondary = Color(0xFFA6B1C7);
  static const Color textDarkMuted = Color(0xFF77839C);

  static const Color textLightPrimary = Color(0xFF0B1E3F);
  static const Color textLightSecondary = Color(0xFF5B6478);
  static const Color textLightMuted = Color(0xFF7D869A);
}

/// Theme-aware tokens that flip between the light and dark palettes above.
/// `accent` is the royal blue used for primary actions and selection (a lighter
/// blue in dark); `highlight` is the pale blue used sparingly. Status
/// colors (emerald, amber, rose) stay constant and come from [AppColors].
class AppColorsExtension extends ThemeExtension<AppColorsExtension> {
  final Color bg;
  final Color surface;
  final Color surfaceElevated;
  final Color border;
  final Color textPrimary;
  final Color textSecondary;
  final Color textMuted;
  final Color accent;
  final Color onAccent;
  final Color accentSoft;
  final Color highlight;
  final Color onHighlight;
  final Color shadow;

  const AppColorsExtension({
    required this.bg,
    required this.surface,
    required this.surfaceElevated,
    required this.border,
    required this.textPrimary,
    required this.textSecondary,
    required this.textMuted,
    required this.accent,
    required this.onAccent,
    required this.accentSoft,
    required this.highlight,
    required this.onHighlight,
    required this.shadow,
  });

  static const light = AppColorsExtension(
    bg: AppColors.bgLight,
    surface: AppColors.surfaceLight,
    surfaceElevated: AppColors.surfaceElevatedLight,
    border: AppColors.borderLight,
    textPrimary: AppColors.textLightPrimary,
    textSecondary: AppColors.textLightSecondary,
    textMuted: AppColors.textLightMuted,
    accent: AppColors.royal,
    onAccent: Colors.white,
    accentSoft: Color(0xFFE0EDFF),
    highlight: AppColors.lime,
    onHighlight: AppColors.onLime,
    shadow: Color(0x0F0B1E3F),
  );

  /// Option 1, Clinical Clean: near-white canvas, crisp hairlines.
  static const lightClinical = AppColorsExtension(
    bg: Color(0xFFF7F9FC),
    surface: Colors.white,
    surfaceElevated: Color(0xFFEEF2F8),
    border: Color(0xFFE3E8F0),
    textPrimary: Color(0xFF0B1E3F),
    textSecondary: Color(0xFF536079),
    textMuted: Color(0xFF7D869A),
    accent: AppColors.royal,
    onAccent: Colors.white,
    accentSoft: Color(0xFFE8F0FF),
    highlight: Color(0xFFE8F0FF),
    onHighlight: AppColors.ink,
    shadow: Color(0x0A0B1E3F),
  );

  /// Option 2, Midnight Navy: cool grey canvas under a navy header.
  static const lightMidnight = AppColorsExtension(
    bg: Color(0xFFF1F4F9),
    surface: Colors.white,
    surfaceElevated: Color(0xFFE7ECF5),
    border: Color(0xFFDCE3EE),
    textPrimary: Color(0xFF0B1E3F),
    textSecondary: Color(0xFF55617A),
    textMuted: Color(0xFF7D869A),
    accent: AppColors.royal,
    onAccent: Colors.white,
    accentSoft: Color(0xFFE0EDFF),
    highlight: Color(0xFFE0EDFF),
    onHighlight: AppColors.ink,
    shadow: Color(0x140B1E3F),
  );

  /// Option 3, Sky Gradient: pale sky canvas, airy shadows.
  static const lightSky = AppColorsExtension(
    bg: Color(0xFFF2F7FF),
    surface: Colors.white,
    surfaceElevated: Color(0xFFEAF2FF),
    border: Color(0xFFDCE8FA),
    textPrimary: Color(0xFF0B1E3F),
    textSecondary: Color(0xFF52607A),
    textMuted: Color(0xFF7B88A1),
    accent: AppColors.royal,
    onAccent: Colors.white,
    accentSoft: Color(0xFFE3EEFF),
    highlight: Color(0xFFDDF3FF),
    onHighlight: AppColors.ink,
    shadow: Color(0x1A2563EB),
  );

  static const dark = AppColorsExtension(
    bg: AppColors.bgDark,
    surface: AppColors.surfaceDark,
    surfaceElevated: AppColors.surfaceElevatedDark,
    border: AppColors.borderDark,
    textPrimary: AppColors.textDarkPrimary,
    textSecondary: AppColors.textDarkSecondary,
    textMuted: AppColors.textDarkMuted,
    // A lighter blue keeps primary actions readable on navy.
    accent: Color(0xFF6B9BFF),
    onAccent: AppColors.ink,
    accentSoft: Color(0xFF1C2D52),
    highlight: AppColors.lime,
    onHighlight: AppColors.onLime,
    shadow: Color(0x40000000),
  );

  @override
  AppColorsExtension copyWith({
    Color? bg,
    Color? surface,
    Color? surfaceElevated,
    Color? border,
    Color? textPrimary,
    Color? textSecondary,
    Color? textMuted,
    Color? accent,
    Color? onAccent,
    Color? accentSoft,
    Color? highlight,
    Color? onHighlight,
    Color? shadow,
  }) {
    return AppColorsExtension(
      bg: bg ?? this.bg,
      surface: surface ?? this.surface,
      surfaceElevated: surfaceElevated ?? this.surfaceElevated,
      border: border ?? this.border,
      textPrimary: textPrimary ?? this.textPrimary,
      textSecondary: textSecondary ?? this.textSecondary,
      textMuted: textMuted ?? this.textMuted,
      accent: accent ?? this.accent,
      onAccent: onAccent ?? this.onAccent,
      accentSoft: accentSoft ?? this.accentSoft,
      highlight: highlight ?? this.highlight,
      onHighlight: onHighlight ?? this.onHighlight,
      shadow: shadow ?? this.shadow,
    );
  }

  @override
  AppColorsExtension lerp(ThemeExtension<AppColorsExtension>? other, double t) {
    if (other is! AppColorsExtension) return this;
    return AppColorsExtension(
      bg: Color.lerp(bg, other.bg, t)!,
      surface: Color.lerp(surface, other.surface, t)!,
      surfaceElevated: Color.lerp(surfaceElevated, other.surfaceElevated, t)!,
      border: Color.lerp(border, other.border, t)!,
      textPrimary: Color.lerp(textPrimary, other.textPrimary, t)!,
      textSecondary: Color.lerp(textSecondary, other.textSecondary, t)!,
      textMuted: Color.lerp(textMuted, other.textMuted, t)!,
      accent: Color.lerp(accent, other.accent, t)!,
      onAccent: Color.lerp(onAccent, other.onAccent, t)!,
      accentSoft: Color.lerp(accentSoft, other.accentSoft, t)!,
      highlight: Color.lerp(highlight, other.highlight, t)!,
      onHighlight: Color.lerp(onHighlight, other.onHighlight, t)!,
      shadow: Color.lerp(shadow, other.shadow, t)!,
    );
  }
}

/// Convenience accessor so screens can write `context.appColors.textPrimary`
/// instead of `Theme.of(context).extension<AppColorsExtension>()!`.
extension AppColorsContextX on BuildContext {
  AppColorsExtension get appColors =>
      Theme.of(this).extension<AppColorsExtension>()!;
}
