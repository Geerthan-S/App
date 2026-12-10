// "Booking fee ~~₹49~~ ₹0" before someone applies or selects. The fees come from
// the server (getBookingFees), so staff change them in the admin portal without
// an app update. Shows nothing until loaded, or if the fee cannot be read.

import 'package:flutter/material.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../data/business_repository.dart';

class BookingFeeNote extends StatelessWidget {
  /// True for the hospital's fee, false for the doctor's.
  final bool hospital;
  const BookingFeeNote({super.key, required this.hospital});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessRepository.bookingFees(),
      builder: (context, snap) {
        final fees = snap.data;
        if (fees == null) return const SizedBox.shrink();
        final listFee = (fees['listFeeInr'] as num? ?? 0).toDouble();
        final fee = ((hospital ? fees['hospitalFeeInr'] : fees['doctorFeeInr']) as num? ?? 0).toDouble();
        if (listFee <= 0 && fee <= 0) return const SizedBox.shrink();
        String inr(double v) => '₹${v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2)}';
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Text.rich(
            TextSpan(
              style: AppTypography.bodySmall(colors.textSecondary),
              children: [
                const TextSpan(text: 'Booking fee  '),
                if (listFee > fee)
                  TextSpan(
                    text: inr(listFee),
                    style: TextStyle(decoration: TextDecoration.lineThrough, color: colors.textMuted),
                  ),
                if (listFee > fee) const TextSpan(text: '  '),
                TextSpan(
                  text: fee <= 0 ? '₹0 for now' : '${inr(fee)} + GST',
                  style: AppTypography.labelBold(fee <= 0 ? AppColors.emerald : colors.textPrimary),
                ),
                if (fee > 0) const TextSpan(text: ', due once the booking is confirmed'),
              ],
            ),
            semanticsLabel: fee <= 0
                ? 'Booking fee: free for now, usually ${inr(listFee)}'
                : 'Booking fee: ${inr(fee)} plus GST, due once the booking is confirmed',
          ),
        );
      },
    );
  }
}
