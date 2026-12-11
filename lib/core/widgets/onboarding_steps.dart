import 'package:flutter/material.dart';

import '../design_system/app_colors.dart';
import '../design_system/app_style.dart';
import '../design_system/app_typography.dart';

/// "Step 2 of 3" with a pill progress bar, shown at the top of each sign-up
/// screen so a new doctor always knows how much is left.
class OnboardingSteps extends StatelessWidget {
  final int current;
  final int total;
  final String label;

  const OnboardingSteps({super.key, required this.current, required this.label, this.total = 3});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final gradient = context.appStyle.buttonGradient;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Step $current of $total · $label',
          style: AppTypography.labelBold(colors.textSecondary),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            for (var i = 1; i <= total; i++) ...[
              if (i > 1) const SizedBox(width: 6),
              Expanded(
                child: Container(
                  height: 6,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(999),
                    color: i <= current && gradient == null ? colors.accent : colors.border,
                    gradient: i <= current && gradient != null ? LinearGradient(colors: gradient) : null,
                  ),
                ),
              ),
            ],
          ],
        ),
      ],
    );
  }
}
