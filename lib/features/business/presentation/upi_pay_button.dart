// "Pay ₹57.83 by UPI" for an order in UPI mode. Opens Google Pay, PhonePe or any
// UPI app with the payee and amount filled in. The order turns paid only when
// the server receives the bank's signed credit alert; the UPI app's own result
// is not trusted, so the list updates by itself a minute or two later.

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_colors.dart';
import '../../settings/data/account_repository.dart' show callableErrorMessage;
import '../data/business_repository.dart';

class UpiPayButton extends StatefulWidget {
  final Map<String, dynamic> order;
  const UpiPayButton({super.key, required this.order});

  @override
  State<UpiPayButton> createState() => _UpiPayButtonState();
}

class _UpiPayButtonState extends State<UpiPayButton> {
  bool _busy = false;
  bool _opened = false;

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _pay() async {
    setState(() => _busy = true);
    try {
      final start = await BusinessRepository.startUpiPayment(widget.order['orderId'] as String);
      final opened = await launchUrl(Uri.parse(start['upiLink'] as String), mode: LaunchMode.externalApplication);
      if (!opened) {
        _say('No UPI app found. Pay ${formatPaise(start['amountPaise'])} to ${start['upiId']} from any UPI app.');
      }
      if (mounted) setState(() => _opened = true);
    } catch (e) {
      _say(callableErrorMessage(e, 'Could not start the payment. Try again.'));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final amount = (widget.order['upi'] as Map?)?['amountPaise'] ?? widget.order['totalPaise'];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: double.infinity,
          child: FilledButton.icon(
            icon: _busy
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.account_balance_wallet_outlined, size: 18),
            label: Text('Pay ${formatPaise(amount)} by UPI'),
            onPressed: _busy ? null : _pay,
          ),
        ),
        if (_opened)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(
              'Pay the exact amount shown in your UPI app. This will show as paid once your payment reaches us, '
              'usually within a few minutes.',
              style: AppTypography.bodySmall(colors.textMuted),
            ),
          ),
      ],
    );
  }
}
