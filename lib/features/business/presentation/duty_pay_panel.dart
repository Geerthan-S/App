// Duty pay status and overtime for one booking, for either side. The platform
// never holds duty pay: the poster marks it paid, the doctor confirms it, and
// overtime counts once the other side agrees. The server checks every step.

import '../../../core/firebase/app_firebase.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../../core/config/backend_config.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/cancellation_repository.dart' show BookingSide;

/// The pay line for a booking, e.g. "Paid 2 days late" or "Payment due 14 Dec".
String dutyPayStatusLine(Map<dynamic, dynamic>? pay) {
  if (pay == null) return '';
  return switch (pay['status']) {
    'paid' => (pay['daysLate'] as num? ?? 0) > 0 ? 'Paid ${pay['daysLate']} days late' : 'Paid on time',
    'reported' => 'Marked paid · waiting for the doctor to confirm',
    _ => (parseIsoLocal(pay['dueAt'])?.isBefore(DateTime.now()) ?? false)
        ? 'Payment overdue since ${_day(pay['dueAt'])}'
        : 'Payment due by ${_day(pay['dueAt'])}',
  };
}

String _day(Object? iso) {
  final at = parseIsoLocal(iso);
  return at == null ? '—' : DateFormat('d MMM').format(at);
}

/// "In 7:05 PM (5 min late) · Out 3:00 AM (left 30 min early) · 7.9 h worked",
/// from the attendance check-in/out against the booked shift. Empty without a check-in.
String timingSummary({String? checkInIso, String? checkOutIso, String? startIso, String? endIso}) {
  final inAt = parseIsoLocal(checkInIso);
  if (inAt == null) return '';
  final outAt = parseIsoLocal(checkOutIso);
  final start = parseIsoLocal(startIso);
  final end = parseIsoLocal(endIso);
  String span(int m) => m < 60 ? '$m min' : '${m ~/ 60} h${m % 60 > 0 ? ' ${m % 60} min' : ''}';
  final parts = <String>[];
  final late = start == null ? 0 : inAt.difference(start).inMinutes;
  parts.add('In ${formatTime(inAt)}${late > 0 ? ' (${span(late)} late)' : ' (on time)'}');
  if (outAt != null) {
    final early = end == null ? 0 : end.difference(outAt).inMinutes;
    parts.add('Out ${formatTime(outAt)}${early > 0 ? ' (left ${span(early)} early)' : ''}');
    final hours = outAt.difference(inAt).inMinutes / 60;
    parts.add('${hours.toStringAsFixed(1)} h worked');
  }
  return parts.join(' · ');
}

class DutyPayPanel extends StatefulWidget {
  final String assignmentId;
  final BookingSide side;
  const DutyPayPanel({super.key, required this.assignmentId, required this.side});

  @override
  State<DutyPayPanel> createState() => _DutyPayPanelState();
}

class _DutyPayPanelState extends State<DutyPayPanel> {
  bool _busy = false;

  /// Calls the server; false (after telling the user) when it refused.
  Future<bool> _run(String name, Map<String, dynamic> data) async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await BackendConfig.functions.httpsCallable(name).call<Map<String, dynamic>>({
        'assignmentId': widget.assignmentId,
        ...data,
      });
      return true;
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not save.')));
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _proposeOvertime() async {
    final hours = TextEditingController();
    final amount = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Propose overtime'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: hours, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Extra hours')),
            TextField(controller: amount, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Extra pay (₹)')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send')),
        ],
      ),
    );
    final h = num.tryParse(hours.text.trim());
    final a = num.tryParse(amount.text.trim());
    if (ok == true && h != null && a != null) await _run('proposeOvertime', {'extraHours': h, 'extraAmountInr': a});
  }

  static const _categories = {
    'substance_use': 'Drug or alcohol use on duty',
    'harassment': 'Harassment or abuse',
    'unsafe_practice': 'Unsafe practice',
    'fraud': 'Fraud or false details',
    'no_show': 'Did not turn up',
    'other': 'Other misconduct',
  };

  /// A private report to meDiAC staff; the other side never sees it.
  Future<void> _reportPrivately() async {
    final details = TextEditingController();
    String? category;
    final sent = await showModalBottomSheet<bool>(
      context: context,
      useRootNavigator: true,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(AppSpacing.gutter, 0, AppSpacing.gutter, MediaQuery.of(ctx).viewInsets.bottom + 20),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SheetHeader(
                  title: 'Report privately',
                  subtitle: 'Only meDiAC staff see this. It is never shown on any profile.',
                  onClose: () => Navigator.pop(ctx, false),
                ),
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    for (final e in _categories.entries)
                      ChoiceChip(
                        label: Text(e.value),
                        selected: category == e.key,
                        onSelected: (_) => setSheet(() => category = e.key),
                      ),
                  ],
                ),
                const SizedBox(height: AppSpacing.sm),
                TextField(
                  controller: details,
                  maxLines: 4,
                  maxLength: 2000,
                  onChanged: (_) => setSheet(() {}),
                  decoration: const InputDecoration(hintText: 'What happened? (at least 20 characters)'),
                ),
                const SizedBox(height: AppSpacing.sm),
                SizedBox(
                  width: double.infinity,
                  child: ElevatedButton(
                    onPressed: category == null || details.text.trim().length < 20 ? null : () => Navigator.pop(ctx, true),
                    child: const Text('Send to meDiAC'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (sent == true && category != null) {
      final ok = await _run('reportDutyMisconduct', {'category': category, 'details': details.text.trim()});
      if (ok && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Report sent privately to meDiAC.')));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final isDoctor = widget.side == BookingSide.doctor;
    return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
      stream: AppFirebase.firestore.collection('assignments').doc(widget.assignmentId).snapshots(),
      builder: (context, snap) {
        final a = snap.data?.data();
        if (a == null || !const {'confirmed', 'in_progress', 'completed'}.contains(a['status'])) {
          return const SizedBox.shrink();
        }
        final pay = a['dutyPayment'] as Map?;
        final ot = a['overtime'] as Map?;
        final mySide = isDoctor ? 'doctor' : 'poster';
        final total = a['agreedTotalInr'] as num?;
        final lines = <Widget>[
          if (total != null)
            Text('Agreed total ${formatInr(total)} (includes ${a['overtimeHours']} h overtime)',
                style: AppTypography.bodySmall(colors.textSecondary)),
          // Bookings completed before pay tracking (Dec 2026) have no record; say so rather than guess.
          if (pay == null && a['status'] == 'completed')
            Text('Pay not tracked for this duty', style: AppTypography.bodySmall(colors.textMuted)),
          if (pay != null)
            Text(dutyPayStatusLine(pay),
                style: AppTypography.bodySmall(pay['status'] == 'paid' && (pay['daysLate'] as num? ?? 0) == 0
                    ? AppColors.emerald
                    : (pay['status'] == 'paid' ? AppColors.amber : colors.textSecondary))),
          if (ot?['status'] == 'proposed')
            Text(
              ot!['proposedBy'] == mySide
                  ? 'Overtime proposed: ${ot['extraHours']} h for ${formatInr(ot['extraAmountInr'])} · waiting for an answer'
                  : 'Overtime asked: ${ot['extraHours']} h for ${formatInr(ot['extraAmountInr'])}',
              style: AppTypography.bodySmall(AppColors.amber),
            ),
        ];
        final actions = <Widget>[
          if (!isDoctor && pay?['status'] == 'pending')
            TextButton(onPressed: _busy ? null : () => _run('markDutyPaid', {}), child: const Text('Mark paid')),
          if (isDoctor && (pay?['status'] == 'pending' || pay?['status'] == 'reported')) ...[
            TextButton(onPressed: _busy ? null : () => _run('confirmDutyPayment', {'received': true}), child: const Text('Received')),
            if (pay?['status'] == 'reported')
              TextButton(onPressed: _busy ? null : () => _run('confirmDutyPayment', {'received': false}), child: const Text('Not received')),
          ],
          if (ot?['status'] == 'proposed' && ot!['proposedBy'] != mySide) ...[
            TextButton(onPressed: _busy ? null : () => _run('respondToOvertime', {'accept': true}), child: const Text('Agree')),
            TextButton(onPressed: _busy ? null : () => _run('respondToOvertime', {'accept': false}), child: const Text('Decline')),
          ],
          if (ot?['status'] != 'proposed' && pay?['status'] != 'paid')
            TextButton(onPressed: _busy ? null : _proposeOvertime, child: const Text('Overtime')),
          TextButton(
            onPressed: _busy ? null : _reportPrivately,
            child: Text('Report privately', style: TextStyle(color: colors.textMuted)),
          ),
        ];
        final terms = a['termsSnapshot'] as Map? ?? const {};
        final timing = StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
          stream: AppFirebase.firestore.collection('attendance').doc(widget.assignmentId).snapshots(),
          builder: (context, att) {
            final data = att.data?.data();
            final line = timingSummary(
              checkInIso: (data?['checkIn'] as Map?)?['atIso'] as String?,
              checkOutIso: (data?['checkOut'] as Map?)?['atIso'] as String?,
              startIso: terms['startAt'] as String?,
              endIso: terms['endAt'] as String?,
            );
            return line.isEmpty ? const SizedBox.shrink() : Text(line, style: AppTypography.bodySmall(colors.textSecondary));
          },
        );
        return Padding(
          padding: const EdgeInsets.only(top: AppSpacing.xs),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [timing, ...lines, Wrap(spacing: 4, children: actions)],
          ),
        );
      },
    );
  }
}
