// "Pay ₹57.82" for an order in Razorpay mode. Razorpay Checkout offers UPI
// apps (Google Pay, PhonePe), cards and netbanking. The order only counts as
// paid once the server has verified Razorpay's signature (or its webhook);
// the order list updates by itself when that happens.

import 'package:flutter/material.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';
import '../../settings/data/account_repository.dart' show callableErrorMessage;
import '../data/business_repository.dart';

class RazorpayPayButton extends StatefulWidget {
  final Map<String, dynamic> order;
  const RazorpayPayButton({super.key, required this.order});

  @override
  State<RazorpayPayButton> createState() => _RazorpayPayButtonState();
}

class _RazorpayPayButtonState extends State<RazorpayPayButton> {
  final _razorpay = Razorpay();
  bool _busy = false;

  String get _orderId => widget.order['orderId'] as String;

  @override
  void initState() {
    super.initState();
    _razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS, _onSuccess);
    _razorpay.on(Razorpay.EVENT_PAYMENT_ERROR, _onError);
  }

  @override
  void dispose() {
    _razorpay.clear();
    super.dispose();
  }

  void _say(String message) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _pay() async {
    setState(() => _busy = true);
    try {
      final checkout = await BusinessRepository.startRazorpayPayment(_orderId);
      _razorpay.open({
        'key': checkout['keyId'],
        'order_id': checkout['razorpayOrderId'],
        'amount': checkout['amountPaise'],
        'currency': 'INR',
        'name': 'meDiAC',
        'description': checkout['description'],
      });
    } catch (e) {
      _say(callableErrorMessage(e, 'Could not start the payment. Try again.'));
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _onSuccess(PaymentSuccessResponse response) async {
    try {
      await BusinessRepository.confirmRazorpayPayment(
        orderId: _orderId,
        paymentId: response.paymentId ?? '',
        signature: response.signature ?? '',
      );
      _say('Payment received. Thank you.');
    } catch (e) {
      // Razorpay's webhook still records a real payment; nothing is lost.
      _say('Payment is being confirmed. It will show as paid shortly.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _onError(PaymentFailureResponse response) {
    if (mounted) setState(() => _busy = false);
    if (response.code != Razorpay.PAYMENT_CANCELLED) {
      _say(response.message?.isNotEmpty == true ? response.message! : 'Payment failed. No money was taken.');
    }
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: double.infinity,
      child: FilledButton.icon(
        icon: _busy
            ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
            : const Icon(Icons.lock_outline_rounded, size: 18),
        label: Text('Pay ${formatPaise(widget.order['totalPaise'])}'),
        onPressed: _busy ? null : _pay,
      ),
    );
  }
}
