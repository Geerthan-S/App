/**
 * Design System — Buttons
 */

import 'package:flutter/material.dart';
import 'app_colors.dart';
import 'app_typography.dart';
import 'app_spacing.dart';
import 'app_style.dart';

/// Primary call-to-action. Solid ink (theme accent), 52px tall, 14px radius.
class AppButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final bool isLoading;
  final bool isFullWidth;
  final IconData? icon;
  final Color? backgroundColor;

  const AppButton({
    super.key,
    required this.label,
    this.onPressed,
    this.isLoading = false,
    this.isFullWidth = true,
    this.icon,
    this.backgroundColor,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final bool enabled = onPressed != null && !isLoading;
    final Color bg = backgroundColor ?? colors.accent;
    final Color onBg = backgroundColor != null ? Colors.white : colors.onAccent;
    final Color fg = enabled ? onBg : colors.textMuted;

    final buttonContent = Row(
      mainAxisSize: isFullWidth ? MainAxisSize.max : MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        if (isLoading)
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              valueColor: AlwaysStoppedAnimation<Color>(onBg),
            ),
          )
        else ...[
          if (icon != null) ...[
            Icon(icon, size: 18, color: fg),
            const SizedBox(width: AppSpacing.xs),
          ],
          Flexible(
            child: Text(
              label,
              overflow: TextOverflow.ellipsis,
              style: AppTypography.labelBold(fg).copyWith(fontSize: 14),
            ),
          ),
        ],
      ],
    );

    final style = context.appStyle;
    final gradient = backgroundColor == null && enabled ? style.buttonGradient : null;
    final shape = BorderRadius.circular(style.buttonRadius);
    return SizedBox(
      width: isFullWidth ? double.infinity : null,
      height: 52,
      child: DecoratedBox(
        decoration: BoxDecoration(
          borderRadius: shape,
          gradient: gradient == null ? null : LinearGradient(colors: gradient),
          boxShadow: gradient == null
              ? null
              : [BoxShadow(color: gradient.first.withValues(alpha: 0.28), blurRadius: 16, offset: const Offset(0, 6))],
        ),
        child: ElevatedButton(
        style: ElevatedButton.styleFrom(
          backgroundColor: gradient == null ? bg : Colors.transparent,
          shadowColor: Colors.transparent,
          foregroundColor: onBg,
          disabledBackgroundColor: isLoading ? bg : colors.surfaceElevated,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          shape: RoundedRectangleBorder(borderRadius: shape),
          elevation: 0,
        ),
        onPressed: isLoading ? null : onPressed,
        child: buttonContent,
        ),
      ),
    );
  }
}

/// Secondary action. Surface fill with a hairline border and ink label.
class AppSecondaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final bool isFullWidth;
  final IconData? icon;
  final Color? foregroundColor;
  final bool isLoading;

  const AppSecondaryButton({
    super.key,
    required this.label,
    this.onPressed,
    this.isFullWidth = true,
    this.icon,
    this.foregroundColor,
    this.isLoading = false,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final fg = foregroundColor ?? colors.textPrimary;
    return SizedBox(
      width: isFullWidth ? double.infinity : null,
      height: 52,
      child: OutlinedButton(
        style: OutlinedButton.styleFrom(
          foregroundColor: fg,
          backgroundColor: colors.surface,
          side: BorderSide(color: colors.border),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(context.appStyle.buttonRadius),
          ),
        ),
        onPressed: isLoading ? null : onPressed,
        child: Row(
          mainAxisSize: isFullWidth ? MainAxisSize.max : MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (isLoading) ...[
              SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2, color: fg),
              ),
              const SizedBox(width: AppSpacing.xs),
            ] else if (icon != null) ...[
              Icon(icon, size: 18, color: fg),
              const SizedBox(width: AppSpacing.xs),
            ],
            Flexible(
              child: Text(
                label,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.labelBold(fg).copyWith(fontSize: 14),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
