import 'package:flutter/material.dart';
import '../design_system/app_colors.dart';
import '../design_system/app_spacing.dart';
import '../design_system/app_style.dart';
import '../design_system/app_typography.dart';

/// One figure in a workspace header, e.g. "2" / "Open positions".
class HeroStat {
  final String value;
  final String label;
  const HeroStat(this.value, this.label);
}

/// The summary header at the top of the doctor home and hospital dashboard.
///
/// Draws itself in the shape the current look asks for ([AppStyle.hero]) and
/// handles the status-bar inset and page gutter itself, so put it first in a
/// scroll view that has no top or side padding.
class WorkspaceHero extends StatelessWidget {
  /// Avatar and round action buttons.
  final Widget topRow;

  /// Small line above the headline, e.g. the hospital name with its tick.
  final Widget? eyebrow;
  final String headline;
  final String? subline;
  final List<HeroStat> stats;

  const WorkspaceHero({
    super.key,
    required this.topRow,
    this.eyebrow,
    required this.headline,
    this.subline,
    this.stats = const [],
  });

  static const _gutter = AppSpacing.gutter;

  @override
  Widget build(BuildContext context) {
    final style = context.appStyle;
    final top = MediaQuery.paddingOf(context).top;
    switch (style.hero) {
      case HeroKind.plain:
        return Padding(
          padding: EdgeInsets.fromLTRB(_gutter, top + 12, _gutter, 0),
          child: _plain(context),
        );
      case HeroKind.statCard:
        return Padding(
          padding: EdgeInsets.fromLTRB(_gutter, top + 12, _gutter, 0),
          child: _statCard(context),
        );
      case HeroKind.band:
        return _band(context, top);
      case HeroKind.gradientBand:
        return _gradientBand(context, top);
      case HeroKind.gradientCard:
        return Padding(
          padding: EdgeInsets.fromLTRB(_gutter, top + 12, _gutter, 0),
          child: _gradientCard(context),
        );
    }
  }

  Widget _plain(BuildContext context) {
    final colors = context.appColors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        topRow,
        const SizedBox(height: 20),
        if (eyebrow != null) eyebrow!,
        const SizedBox(height: 4),
        Text.rich(
          TextSpan(children: [
            TextSpan(text: subline == null ? headline : '$headline\n'),
            if (subline != null) TextSpan(text: subline, style: TextStyle(color: colors.textMuted)),
          ]),
          style: AppTypography.display(colors.textPrimary),
        ),
      ],
    );
  }

  Widget _statCard(BuildContext context) {
    final colors = context.appColors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        topRow,
        const SizedBox(height: 22),
        if (eyebrow != null) eyebrow!,
        const SizedBox(height: 6),
        Text(
          headline,
          style: AppTypography.display(colors.textPrimary).copyWith(fontSize: 28),
        ),
        if (stats.isNotEmpty) ...[
          const SizedBox(height: 18),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 16),
            decoration: BoxDecoration(
              color: colors.surface,
              borderRadius: BorderRadius.circular(context.appStyle.cardRadius),
              border: Border.all(color: colors.border),
              boxShadow: AppShadows.card(colors),
            ),
            child: IntrinsicHeight(
              child: Row(
                children: [
                  for (var i = 0; i < stats.length; i++) ...[
                    if (i > 0) VerticalDivider(width: 1, thickness: 1, color: colors.border),
                    Expanded(
                      child: _StatText(
                        stat: stats[i],
                        valueColor: i == 0 ? colors.accent : colors.textPrimary,
                        labelColor: colors.textMuted,
                        center: true,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _band(BuildContext context, double top) {
    final style = context.appStyle;
    return Container(
      width: double.infinity,
      padding: EdgeInsets.fromLTRB(_gutter, top + 12, _gutter, 26),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: style.heroGradient,
        ),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(32)),
      ),
      child: _OnDark(
        child: Builder(
          builder: (context) {
            final colors = context.appColors;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                topRow,
                const SizedBox(height: 22),
                if (eyebrow != null) eyebrow!,
                const SizedBox(height: 6),
                Text(
                  headline,
                  style: AppTypography.display(colors.textPrimary).copyWith(fontSize: 28),
                ),
                if (stats.isNotEmpty) ...[
                  const SizedBox(height: 20),
                  Row(
                    children: [
                      for (var i = 0; i < stats.length; i++) ...[
                        if (i > 0) const SizedBox(width: 10),
                        Expanded(
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                            decoration: BoxDecoration(
                              color: Colors.white.withValues(alpha: 0.09),
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(color: Colors.white.withValues(alpha: 0.12)),
                            ),
                            child: _StatText(
                              stat: stats[i],
                              valueColor: i == 0 ? const Color(0xFF8DB8FF) : Colors.white,
                              labelColor: Colors.white.withValues(alpha: 0.66),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ],
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _gradientBand(BuildContext context, double top) {
    final style = context.appStyle;
    return Container(
      width: double.infinity,
      decoration: BoxDecoration(
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(32)),
        boxShadow: [
          BoxShadow(
            color: style.heroGradient.last.withValues(alpha: 0.18),
            blurRadius: 28,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(32)),
        child: Container(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: style.heroGradient,
            ),
          ),
          child: Stack(
            children: [
              // Soft arcs echoing the swoosh in the logo.
              Positioned(right: -70, top: top - 40, child: _ring(230, 0.10)),
              Positioned(right: 40, bottom: -110, child: _ring(180, 0.07)),
              Padding(
                padding: EdgeInsets.fromLTRB(_gutter, top + 12, _gutter, 24),
                child: _OnDark(
                  child: Builder(
                    builder: (context) {
                      final colors = context.appColors;
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          topRow,
                          const SizedBox(height: 22),
                          if (eyebrow != null) eyebrow!,
                          const SizedBox(height: 6),
                          Text(
                            headline,
                            style: AppTypography.display(colors.textPrimary).copyWith(fontSize: 28),
                          ),
                          if (stats.isNotEmpty) ...[
                            const SizedBox(height: 18),
                            _statStrip(),
                          ],
                        ],
                      );
                    },
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _statStrip() {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 6),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
      ),
      child: IntrinsicHeight(
        child: Row(
          children: [
            for (var i = 0; i < stats.length; i++) ...[
              if (i > 0)
                VerticalDivider(width: 1, thickness: 1, color: Colors.white.withValues(alpha: 0.22)),
              Expanded(
                child: _StatText(
                  stat: stats[i],
                  valueColor: Colors.white,
                  labelColor: Colors.white.withValues(alpha: 0.80),
                  center: true,
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _gradientCard(BuildContext context) {
    final style = context.appStyle;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        topRow,
        const SizedBox(height: 18),
        ClipRRect(
          borderRadius: BorderRadius.circular(28),
          child: Container(
            width: double.infinity,
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: style.heroGradient,
              ),
              boxShadow: [
                BoxShadow(color: style.heroGradient.first.withValues(alpha: 0.30), blurRadius: 24, offset: const Offset(0, 10)),
              ],
            ),
            child: Stack(
              children: [
                // Soft arcs echoing the swoosh in the logo.
                Positioned(
                  right: -60,
                  top: -70,
                  child: _ring(200, 0.10),
                ),
                Positioned(
                  right: 30,
                  bottom: -90,
                  child: _ring(160, 0.07),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 22, 22, 20),
                  child: _OnDark(
                    child: Builder(
                      builder: (context) {
                        final colors = context.appColors;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (eyebrow != null) eyebrow!,
                            const SizedBox(height: 6),
                            Text(
                              headline,
                              style: AppTypography.display(colors.textPrimary).copyWith(fontSize: 27),
                            ),
                            if (stats.isNotEmpty) ...[
                              const SizedBox(height: 18),
                              Container(
                                padding: const EdgeInsets.symmetric(vertical: 12),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.14),
                                  borderRadius: BorderRadius.circular(18),
                                ),
                                child: IntrinsicHeight(
                                  child: Row(
                                    children: [
                                      for (var i = 0; i < stats.length; i++) ...[
                                        if (i > 0)
                                          VerticalDivider(width: 1, thickness: 1, color: Colors.white.withValues(alpha: 0.22)),
                                        Expanded(
                                          child: _StatText(
                                            stat: stats[i],
                                            valueColor: Colors.white,
                                            labelColor: Colors.white.withValues(alpha: 0.78),
                                            center: true,
                                          ),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ],
                        );
                      },
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  static Widget _ring(double size, double alpha) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white.withValues(alpha: alpha), width: 26),
        ),
      );
}

class _StatText extends StatelessWidget {
  final HeroStat stat;
  final Color valueColor;
  final Color labelColor;
  final bool center;
  const _StatText({required this.stat, required this.valueColor, required this.labelColor, this.center = false});

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: center ? CrossAxisAlignment.center : CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(stat.value, style: AppTypography.amount(valueColor, fontSize: 22)),
        const SizedBox(height: 2),
        Text(
          stat.label,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.bodySmall(labelColor).copyWith(fontSize: 11.5, fontWeight: FontWeight.w600),
        ),
      ],
    );
  }
}

/// Flips the theme tokens for content drawn on navy or on the gradient, so
/// shared widgets (avatar, round icon buttons) read white-on-colour.
class _OnDark extends StatelessWidget {
  final Widget child;
  const _OnDark({required this.child});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final c = context.appColors;
    final flipped = c.copyWith(
      textPrimary: Colors.white,
      textSecondary: Colors.white.withValues(alpha: 0.82),
      textMuted: Colors.white.withValues(alpha: 0.64),
      surface: Colors.white.withValues(alpha: 0.12),
      surfaceElevated: Colors.white.withValues(alpha: 0.16),
      border: Colors.white.withValues(alpha: 0.18),
      shadow: Colors.transparent,
    );
    return Theme(
      data: theme.copyWith(
        extensions: [flipped, context.appStyle],
        iconTheme: theme.iconTheme.copyWith(color: Colors.white),
      ),
      child: child,
    );
  }
}

/// Page background: the canvas colour, or the soft gradient of the Sky look.
class WorkspaceCanvas extends StatelessWidget {
  final Widget child;
  const WorkspaceCanvas({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    final g = context.appStyle.canvasGradient;
    if (g == null) return ColoredBox(color: context.appColors.bg, child: child);
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: g, stops: const [0, 0.45]),
      ),
      child: child,
    );
  }
}


/// The navy fade behind a screen's AppBar in Midnight Fade, with rounded
/// bottom corners. Draws nothing in other themes.
class AppBarFade extends StatelessWidget {
  const AppBarFade({super.key});

  @override
  Widget build(BuildContext context) {
    final style = context.appStyle;
    if (style.hero != HeroKind.gradientBand) return const SizedBox.shrink();
    // flexibleSpace gets no height of its own, so size to the bar.
    final appBar = context.findAncestorWidgetOfExactType<AppBar>();
    final height = MediaQuery.paddingOf(context).top +
        (appBar?.toolbarHeight ?? kToolbarHeight) +
        (appBar?.bottom?.preferredSize.height ?? 0);
    return Container(
      width: double.infinity,
      height: height,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: style.heroGradient,
        ),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(24)),
      ),
    );
  }
}
