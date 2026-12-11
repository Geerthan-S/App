// Hospital: request the last-minute confirmation service for a duty that
// starts soon, follow it, and withdraw it while no doctor has accepted.
// Shown on open duties; the server decides final eligibility.

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/business_repository.dart';
import 'hospital_payments_screen.dart';

class LastMinuteButton extends StatefulWidget {
  final Map<String, dynamic> duty;

  const LastMinuteButton({super.key, required this.duty});

  static const _openStatuses = {'pending_approval', 'awaiting_payment', 'searching'};

  static String? _statusOf(Map<String, dynamic> duty) => (duty['lastMinute'] as Map?)?['status'] as String?;

  /// Open duties that start within a day are offered the service.
  static bool applies(Map<String, dynamic> duty) {
    if (!const ['published', 'early_access'].contains(duty['status'])) return false;
    if ((duty['remainingHeadcount'] as num? ?? 0) <= 0) return false;
    final start = DateTime.tryParse(duty['startAtIso'] as String? ?? '');
    if (start == null) return false;
    if (_openStatuses.contains(_statusOf(duty))) return start.isAfter(DateTime.now());
    final hours = start.difference(DateTime.now()).inMinutes / 60;
    return hours > 1 && hours <= 24;
  }

  @override
  State<LastMinuteButton> createState() => _LastMinuteButtonState();
}

class _LastMinuteButtonState extends State<LastMinuteButton> {
  bool _busy = false;

  Future<void> _request() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Last-minute confirmation'),
        content: const Text(
          'We alert doctors on our private standby list for this date. The first to accept is confirmed and '
          'contacts are shared. If nobody accepts before the search closes, the full charge is refunded.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Continue')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busy = true);
    try {
      final result = await BusinessRepository.requestLastMinute(widget.duty['dutyId'] as String);
      if (!mounted) return;
      final breakdown = result['breakdown'] as Map? ?? const {};
      await showModalBottomSheet<void>(
        useRootNavigator: true,
        context: context,
        useSafeArea: true,
        isScrollControlled: true,
        builder: (ctx) => Padding(
          padding: const EdgeInsets.all(AppSpacing.gutter),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                  switch (result['status']) {
                    'searching' => 'Searching the standby list',
                    'pending_approval' => 'Waiting for approval',
                    _ => 'Pay to start the search',
                  },
                  style: AppTypography.headingSmall(ctx.appColors.textPrimary)),
              const SizedBox(height: AppSpacing.sm),
              if (result['orderId'] != null)
                OrderCard(order: {
                  'orderId': result['orderId'],
                  'description': 'Last-minute confirmation',
                  'status': 'awaiting_payment',
                  'breakdown': breakdown,
                  'totalPaise': breakdown['totalPaise'],
                  'instructions': result['instructions'],
                })
              else
                Text(result['status'] == 'pending_approval'
                    ? 'Several recent requests were withdrawn, so meDiAC checks this one first. Nothing is charged until it is approved.'
                    : 'Standby doctors are being alerted now.'),
              const SizedBox(height: AppSpacing.sm),
              Text(result['terms'] as String? ?? '', style: AppTypography.bodySmall(ctx.appColors.textMuted)),
              const SizedBox(height: AppSpacing.md),
            ],
          ),
        ),
      );
    } on FirebaseFunctionsException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Not available.')));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _snack(String message, {bool error = false}) =>
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: error ? AppColors.rose : null, content: Text(message)));

  Future<void> _withdraw() async {
    final features = await BusinessFeatures.load();
    if (!mounted) return;
    final reasons = List<Map<dynamic, dynamic>>.from(features['withdrawalReasons'] as List? ?? const []);
    final result = await showModalBottomSheet<Map<String, dynamic>>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _WithdrawSheet(dutyId: widget.duty['dutyId'] as String, reasons: reasons),
    );
    if (result == null || !mounted) return;
    _snack((result['refundPaise'] as num? ?? 0) > 0
        ? 'Request withdrawn. Full refund of ${formatPaise(result['refundPaise'])} is on its way.'
        : 'Request withdrawn. Nothing was charged.');
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final status = LastMinuteButton._statusOf(widget.duty);
    final lastMinute = widget.duty['lastMinute'] as Map? ?? const {};
    final matched = (lastMinute['matchedDoctorIds'] as List? ?? const []).isNotEmpty;
    if (LastMinuteButton._openStatuses.contains(status)) {
      return Row(
        mainAxisAlignment: MainAxisAlignment.end,
        children: [
          Flexible(
            child: Text(
              switch (status) {
                'pending_approval' => 'Last-minute request: waiting for approval',
                'awaiting_payment' => 'Last-minute request: waiting for payment',
                _ => 'Searching the standby list',
              },
              style: AppTypography.bodySmall(colors.textSecondary),
            ),
          ),
          if (status != 'pending_approval' && !matched)
            FutureBuilder<Map<String, dynamic>>(
              future: BusinessFeatures.load(),
              builder: (context, snap) => BusinessFeatures.isOn(snap.data ?? const {}, 'last_minute_withdrawal_enabled')
                  ? TextButton(onPressed: _withdraw, child: const Text('Withdraw request'))
                  : const SizedBox.shrink(),
            ),
        ],
      );
    }
    if (status == 'rejected' || status == 'matched' || status == 'refund_due') return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        if (status == 'withdrawn')
          Text('Earlier request withdrawn. Any payment is refunded in full.', style: AppTypography.bodySmall(colors.textMuted)),
        TextButton.icon(
          icon: _busy
              ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.bolt_rounded, size: 18),
          label: const Text('Need a doctor fast?'),
          onPressed: _busy ? null : _request,
        ),
      ],
    );
  }
}

class _WithdrawSheet extends StatefulWidget {
  final String dutyId;
  final List<Map<dynamic, dynamic>> reasons;

  const _WithdrawSheet({required this.dutyId, required this.reasons});

  @override
  State<_WithdrawSheet> createState() => _WithdrawSheetState();
}

class _WithdrawSheetState extends State<_WithdrawSheet> {
  final _details = TextEditingController();
  Map<dynamic, dynamic>? _reason;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _details.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final reason = _reason;
    if (reason == null) return;
    if (reason['requiresDetails'] == true && _details.text.trim().length < 3) {
      setState(() => _error = 'Add a short explanation.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await BusinessRepository.withdrawLastMinute(widget.dutyId, reasonCode: reason['code'] as String, details: _details.text.trim());
      if (mounted) Navigator.pop(context, result);
    } on FirebaseFunctionsException catch (e) {
      if (mounted) setState(() => _error = e.message ?? 'Could not withdraw.');
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not withdraw. Check your connection.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Padding(
      padding: EdgeInsets.fromLTRB(AppSpacing.gutter, 0, AppSpacing.gutter, MediaQuery.of(context).viewInsets.bottom + AppSpacing.lg),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SheetHeader(
              title: 'Withdraw request',
              subtitle: 'Anything you paid is refunded in full. We may check the reason afterwards.',
              onClose: () => Navigator.pop(context),
            ),
            for (final reason in widget.reasons)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(_reason == reason ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded, color: colors.textPrimary),
                title: Text(reason['label'] as String? ?? ''),
                onTap: () => setState(() => _reason = reason),
              ),
            if (_reason?['requiresDetails'] == true)
              TextField(controller: _details, maxLength: 500, maxLines: 3, decoration: const InputDecoration(hintText: 'Tell us what happened')),
            if (_error != null) Text(_error!, style: AppTypography.bodySmall(AppColors.rose)),
            const SizedBox(height: AppSpacing.sm),
            AppButton(label: 'Withdraw request', isLoading: _busy, onPressed: _reason == null || _busy ? null : _submit),
          ],
        ),
      ),
    );
  }
}
