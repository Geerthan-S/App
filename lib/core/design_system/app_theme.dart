/**
 * Design System — Unified ThemeData Configuration
 *
 * Warm native minimalism: off-white canvas, flat white surfaces, near-black
 * ink for primary actions and selection, lime used sparingly, one outline
 * icon family, and calm rounded geometry.
 */

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app_colors.dart';
import 'app_typography.dart';
import 'app_spacing.dart';
import 'app_style.dart';

export 'app_style.dart';

/// The look options under review (Dec 2026). [current] picks the one the app
/// uses; the screenshot renderer switches it to compare them.
enum AppThemeVariant {
  /// Today's Royal Blue theme, unchanged.
  original('Current', AppStyle.original, AppColorsExtension.light),

  /// Option 1: white, hairline borders, figures in a stat card. Quiet and clinical.
  clinical('Clinical Clean', AppStyle.clinical, AppColorsExtension.lightClinical),

  /// Option 2: navy header band and navy navigation. Confident, executive.
  midnight('Midnight Navy', AppStyle.midnight, AppColorsExtension.lightMidnight),

  /// Option 3: royal-to-cyan gradient hero, soft sky canvas, pill buttons.
  sky('Sky Gradient', AppStyle.sky, AppColorsExtension.lightSky),

  /// Chosen look (Dec 12): Midnight Navy faded into royal blue, pill shapes.
  midnightFade('Midnight Fade', AppStyle.midnightFade, AppColorsExtension.lightMidnight);

  const AppThemeVariant(this.label, this.style, this.lightColors);
  final String label;
  final AppStyle style;
  final AppColorsExtension lightColors;

  static AppThemeVariant current = midnightFade;
}

class AppTheme {
  static ThemeData get darkTheme => _build(
    brightness: Brightness.dark,
    colors: AppColorsExtension.dark,
    overlayStyle: SystemUiOverlayStyle.light.copyWith(
      statusBarColor: Colors.transparent,
    ),
  );

  static ThemeData get lightTheme => _build(
    brightness: Brightness.light,
    colors: AppThemeVariant.current.lightColors,
    overlayStyle: SystemUiOverlayStyle.dark.copyWith(
      statusBarColor: Colors.transparent,
    ),
  );

  static ThemeData _build({
    required Brightness brightness,
    required AppColorsExtension colors,
    required SystemUiOverlayStyle overlayStyle,
  }) {
    final colorScheme = ColorScheme(
      brightness: brightness,
      primary: colors.accent,
      onPrimary: colors.onAccent,
      primaryContainer: colors.accentSoft,
      onPrimaryContainer: colors.accent,
      secondary: colors.highlight,
      onSecondary: colors.onHighlight,
      surface: colors.surface,
      onSurface: colors.textPrimary,
      onSurfaceVariant: colors.textSecondary,
      surfaceContainerHighest: colors.surfaceElevated,
      error: AppColors.rose,
      onError: Colors.white,
      outline: colors.border,
      outlineVariant: colors.border,
    );

    final inputBorder = OutlineInputBorder(
      borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
      borderSide: BorderSide(color: colors.border),
    );

    return ThemeData(
      fontFamily: AppTypography.fontFamily,
      fontFamilyFallback: AppTypography.fontFamilyFallback,
      useMaterial3: true,
      brightness: brightness,
      scaffoldBackgroundColor: colors.bg,
      canvasColor: colors.bg,
      primaryColor: colors.accent,
      colorScheme: colorScheme,
      extensions: [colors, AppThemeVariant.current.style],
      splashFactory: InkSparkle.splashFactory,
      textTheme: TextTheme(
        headlineMedium: AppTypography.display(colors.textPrimary),
        headlineSmall: AppTypography.headingLarge(colors.textPrimary),
        titleLarge: AppTypography.headingMedium(colors.textPrimary),
        titleMedium: AppTypography.headingSmall(colors.textPrimary),
        titleSmall: AppTypography.labelBold(colors.textPrimary),
        bodyLarge: AppTypography.bodyLarge(colors.textPrimary),
        bodyMedium: AppTypography.bodyMedium(colors.textSecondary),
        bodySmall: AppTypography.bodySmall(colors.textMuted),
        labelLarge: AppTypography.labelBold(colors.textPrimary),
        labelMedium: AppTypography.bodySmall(colors.textSecondary),
      ),
      appBarTheme: AppThemeVariant.current.style.hero == HeroKind.gradientBand
          // Midnight Fade: every screen's top bar is the navy fade band
          // (drawn by AppBarFade in flexibleSpace), so its text is white.
          ? AppBarTheme(
              backgroundColor: Colors.transparent,
              surfaceTintColor: Colors.transparent,
              elevation: 0,
              scrolledUnderElevation: 0,
              centerTitle: true,
              foregroundColor: Colors.white,
              titleTextStyle: AppTypography.headingSmall(Colors.white).copyWith(fontSize: 16),
              iconTheme: const IconThemeData(color: Colors.white, size: 22),
              actionsIconTheme: const IconThemeData(color: Colors.white, size: 22),
              systemOverlayStyle: SystemUiOverlayStyle.light,
            )
          : AppBarTheme(
              backgroundColor: colors.bg,
              surfaceTintColor: Colors.transparent,
              elevation: 0,
              scrolledUnderElevation: 0,
              centerTitle: true,
              titleTextStyle: AppTypography.headingSmall(
                colors.textPrimary,
              ).copyWith(fontSize: 16),
              iconTheme: IconThemeData(color: colors.textPrimary, size: 22),
              actionsIconTheme: IconThemeData(color: colors.textSecondary, size: 22),
              systemOverlayStyle: overlayStyle,
            ),
      iconTheme: IconThemeData(color: colors.textSecondary, size: 22),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(
          foregroundColor: colors.textSecondary,
          highlightColor: colors.accentSoft,
        ),
      ),
      cardTheme: CardThemeData(
        color: colors.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
        ),
      ),
      listTileTheme: ListTileThemeData(
        iconColor: colors.textSecondary,
        textColor: colors.textPrimary,
        titleTextStyle: AppTypography.bodyLarge(
          colors.textPrimary,
        ).copyWith(fontSize: 14),
        subtitleTextStyle: AppTypography.bodySmall(colors.textSecondary),
        contentPadding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
        ),
      ),
      bottomNavigationBarTheme: BottomNavigationBarThemeData(
        backgroundColor: colors.surface,
        selectedItemColor: colors.textPrimary,
        unselectedItemColor: colors.textMuted,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
      dividerTheme: DividerThemeData(
        color: colors.border,
        thickness: 1,
        space: 1,
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: colors.accent,
          foregroundColor: colors.onAccent,
          disabledBackgroundColor: colors.border,
          disabledForegroundColor: colors.textMuted,
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
          textStyle: AppTypography.labelBold(colors.onAccent),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          ),
          elevation: 0,
          shadowColor: Colors.transparent,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: colors.accent,
          foregroundColor: colors.onAccent,
          minimumSize: const Size(0, 44),
          textStyle: AppTypography.labelBold(colors.onAccent),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: colors.textPrimary,
          backgroundColor: colors.surface,
          minimumSize: const Size(0, 44),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          textStyle: AppTypography.labelBold(colors.textPrimary),
          side: BorderSide(color: colors.border),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: colors.textPrimary,
          textStyle: AppTypography.labelBold(colors.textPrimary),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(AppSpacing.radiusSm),
          ),
        ),
      ),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: colors.accent,
        foregroundColor: colors.onAccent,
        elevation: 0,
        highlightElevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusLg),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: colors.surface,
        selectedColor: colors.accent,
        disabledColor: colors.surfaceElevated,
        side: BorderSide(color: colors.border),
        labelStyle: AppTypography.bodySmall(
          colors.textSecondary,
        ).copyWith(fontWeight: FontWeight.w500),
        secondaryLabelStyle: AppTypography.bodySmall(
          colors.onAccent,
        ).copyWith(fontWeight: FontWeight.w600),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusPill),
        ),
        checkmarkColor: colors.onAccent,
        iconTheme: IconThemeData(color: colors.textSecondary, size: 16),
      ),
      inputDecorationTheme: InputDecorationTheme(
        hintStyle: AppTypography.bodyMedium(colors.textMuted),
        labelStyle: AppTypography.bodyMedium(colors.textSecondary),
        floatingLabelStyle: AppTypography.bodyMedium(colors.textPrimary),
        prefixIconColor: colors.textMuted,
        suffixIconColor: colors.textMuted,
        filled: true,
        fillColor: colors.surface,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 14,
        ),
        border: inputBorder,
        enabledBorder: inputBorder,
        disabledBorder: inputBorder,
        focusedBorder: inputBorder.copyWith(
          borderSide: BorderSide(color: colors.accent, width: 1.4),
        ),
        errorBorder: inputBorder.copyWith(
          borderSide: const BorderSide(color: AppColors.rose),
        ),
        focusedErrorBorder: inputBorder.copyWith(
          borderSide: const BorderSide(color: AppColors.rose, width: 1.4),
        ),
      ),
      checkboxTheme: CheckboxThemeData(
        fillColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.accent
              : Colors.transparent,
        ),
        checkColor: WidgetStatePropertyAll(colors.onAccent),
        side: BorderSide(color: colors.textMuted, width: 1.4),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(5)),
      ),
      radioTheme: RadioThemeData(
        fillColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.accent
              : colors.textMuted,
        ),
      ),
      progressIndicatorTheme: ProgressIndicatorThemeData(
        color: colors.accent,
        linearTrackColor: colors.surfaceElevated,
        circularTrackColor: Colors.transparent,
      ),
      tabBarTheme: TabBarThemeData(
        labelColor: colors.textPrimary,
        unselectedLabelColor: colors.textMuted,
        labelStyle: AppTypography.labelBold(colors.textPrimary),
        unselectedLabelStyle: AppTypography.labelBold(colors.textSecondary),
        indicatorColor: colors.accent,
        indicatorSize: TabBarIndicatorSize.label,
        dividerColor: colors.border,
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          backgroundColor: WidgetStateProperty.resolveWith(
            (states) => states.contains(WidgetState.selected)
                ? colors.accent
                : colors.surface,
          ),
          foregroundColor: WidgetStateProperty.resolveWith(
            (states) => states.contains(WidgetState.selected)
                ? colors.onAccent
                : colors.textSecondary,
          ),
          side: WidgetStatePropertyAll(BorderSide(color: colors.border)),
          shape: WidgetStatePropertyAll(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
            ),
          ),
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: colors.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 6,
        shadowColor: colors.shadow,
        textStyle: AppTypography.bodyMedium(colors.textPrimary),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
          side: BorderSide(color: colors.border),
        ),
      ),
      dropdownMenuTheme: DropdownMenuThemeData(
        textStyle: AppTypography.bodyMedium(colors.textPrimary),
        menuStyle: MenuStyle(
          backgroundColor: WidgetStatePropertyAll(colors.surface),
          surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
          shape: WidgetStatePropertyAll(
            RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
            ),
          ),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: colors.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 8,
        shadowColor: colors.shadow,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusXl),
        ),
        titleTextStyle: AppTypography.headingMedium(colors.textPrimary),
        contentTextStyle: AppTypography.bodyMedium(colors.textSecondary),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: colors.surface,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: colors.border,
        dragHandleSize: const Size(36, 4),
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(AppSpacing.radiusXl),
          ),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: brightness == Brightness.light
            ? AppColors.ink
            : colors.surfaceElevated,
        contentTextStyle: AppTypography.bodyMedium(AppColors.textDarkPrimary),
        actionTextColor: colors.highlight,
        behavior: SnackBarBehavior.floating,
        elevation: 0,
        insetPadding: const EdgeInsets.fromLTRB(
          AppSpacing.gutter,
          0,
          AppSpacing.gutter,
          AppSpacing.md,
        ),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
        ),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.onAccent
              : colors.textMuted,
        ),
        trackColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.accent
              : colors.surfaceElevated,
        ),
        trackOutlineColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? colors.accent
              : colors.border,
        ),
      ),
    );
  }
}
