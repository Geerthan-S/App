import 'package:flutter/material.dart';
import '../design_system/app_colors.dart';
import '../design_system/app_typography.dart';

/// "meDiAC" as in the logo: "me" in royal blue, "DiAC" in the main text colour.
class MediacWordmark extends StatelessWidget {
  final double fontSize;
  const MediacWordmark({super.key, this.fontSize = 22});

  @override
  Widget build(BuildContext context) {
    final base = AppTypography.headingSmall(context.appColors.textPrimary).copyWith(fontSize: fontSize, fontWeight: FontWeight.w800);
    return Text.rich(
      TextSpan(children: [
        TextSpan(text: 'me', style: base.copyWith(color: context.appColors.accent)),
        TextSpan(text: 'DiAC', style: base),
      ]),
      semanticsLabel: 'meDiAC',
    );
  }
}
