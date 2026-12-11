// On a confirmed booking, for either side: request a cancellation (reason and
// compensation), follow its status, and agree or decline the other side's request.

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/business_repository.dart';
import '../data/cancellation_repository.dart';

class BookingCancellation extends StatelessWidget {
  final String assignmentId;
  final String status;

  /// `assignments/{id}.cancellation`: requestId, status, requestedBy.
  final Map<dynamic, dynamic>? cancellation;
  final DateTime? start;
  final num amount;
  final BookingSide side;

  const BookingCancellation({
    super.key,
    required this.assignmentId,
    required this.status,
    required this.cancellation,
    required this.start,
    required this.amount,
    required this.side,
  });

  static const _pending = {'open', 'declined', 'escalated'};

  @override
  Widget build(BuildContext context) {
    if (status != 'confirmed') return const SizedBox.shrink();
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessFeatures.load(),
      builder: (context, snap) {
        final features = snap.data ?? const <String, dynamic>{};
        final requestId = cancellation?['requestId'] as String?;
        if (requestId != null && _pending.contains(cancellation?['status'])) {
          return StreamBuilder<Map<String, dynamic>?>(
            stream: CancellationRepository.watchRequest(requestId),
            builder: (context, reqSnap) =>
                reqSnap.data == null ? const SizedBox.shrink() : CancellationCard(request: reqSnap.data!, side: side),
          );
        }
        if (!BusinessFeatures.isOn(features, 'mutual_cancellation_enabled')) return const SizedBox.shrink();
        return Align(
          alignment: Alignment.centerLeft,
          child: TextButton(
            onPressed: () => showModalBottomSheet<void>(
              useRootNavigator: true,
              context: context,
              isScrollControlled: true,
              useSafeArea: true,
              builder: (_) => _RequestSheet(
                assignmentId: assignmentId,
                side: side,
                start: start,
                amount: amount,
                policy: Map<String, dynamic>.from(features['cancellation'] as Map? ?? const {}),
              ),
            ),
            child: const Text('Request cancellation', style: TextStyle(color: AppColors.rose)),
          ),
        );
      },
    );
  }
}

/// A pending request: what was asked, by whom, and the answer buttons for the other side.
class CancellationCard extends StatefulWidget {
  final Map<String, dynamic> request;
  final BookingSide side;

  const CancellationCard({super.key, required this.request, required this.side});

  @override
  State<CancellationCard> createState() => _CancellationCardState();
}

class _CancellationCardState extends State<CancellationCard> {
  bool _busy = false;

  Future<void> _answer(bool accept) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(accept ? 'Agree to cancel?' : 'Decline the cancellation?'),
        content: Text(accept
            ? 'The booking ends for both of you and the seat opens again.'
            : 'HealthForce will review the request and decide. The booking stands until then.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Back')),
          ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: Text(accept ? 'Agree' : 'Decline')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await CancellationRepository.respond(widget.request['requestId'] as String, accept: accept);
      messenger.showSnackBar(SnackBar(content: Text(accept ? 'Booking cancelled by agreement.' : 'Sent to HealthForce for a decision.')));
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not send your answer.')));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not send your answer. Check your connection.')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final r = widget.request;
    final status = r['status'] as String? ?? 'open';
    final byPoster = r['requestedBy'] == 'poster';
    final mine = byPoster == (widget.side == BookingSide.poster);
    final reason = cancellationReasons[byPoster ? BookingSide.poster : BookingSide.doctor]?[r['reasonCode']] ?? 'Other';
    final offered = (r['offeredCompensationPaise'] as num? ?? 0);
    final respondBy = parseIsoLocal(r['respondBy']);
    final (label, color) = switch (status) {
      'declined' => ('Declined · HealthForce is deciding', AppColors.amber),
      'escalated' => ('HealthForce is deciding', AppColors.amber),
      _ => (mine ? 'Waiting for the other side' : 'Needs your answer', AppColors.amber),
    };
    return AppCard(
      margin: const EdgeInsets.only(top: AppSpacing.xs),
      borderColor: AppColors.amber,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InfoChip(icon: Icons.event_busy_outlined, label: label, color: color),
          const SizedBox(height: AppSpacing.xs),
          Text(
            mine ? 'You asked to cancel this booking' : (byPoster ? 'The hospital asked to cancel this booking' : 'The doctor asked to cancel this booking'),
            style: AppTypography.labelBold(colors.textPrimary),
          ),
          const SizedBox(height: 2),
          Text([reason, if ((r['details'] as String? ?? '').isNotEmpty) r['details'] as String].join(': '),
              style: AppTypography.bodySmall(colors.textSecondary)),
          if (offered > 0)
            Text('Compensation to the doctor: ${formatPaise(offered)}', style: AppTypography.bodySmall(colors.textPrimary)),
          if (status == 'open' && respondBy != null)
            Text('Answer by ${formatDayTime(respondBy)}', style: AppTypography.bodySmall(colors.textMuted)),
          if (status == 'open' && !mine) ...[
            const SizedBox(height: AppSpacing.sm),
            Row(children: [
              Expanded(child: AppButton(label: 'Agree', isLoading: _busy, onPressed: _busy ? null : () => _answer(true))),
              const SizedBox(width: AppSpacing.xs),
              Expanded(child: AppSecondaryButton(label: 'Decline', onPressed: _busy ? null : () => _answer(false))),
            ]),
          ],
        ],
      ),
    );
  }
}

class _RequestSheet extends StatefulWidget {
  final String assignmentId;
  final BookingSide side;
  final DateTime? start;
  final num amount;
  final Map<String, dynamic> policy;

  const _RequestSheet({required this.assignmentId, required this.side, required this.start, required this.amount, required this.policy});

  @override
  State<_RequestSheet> createState() => _RequestSheetState();
}

class _RequestSheetState extends State<_RequestSheet> {
  final _details = TextEditingController();
  String? _reason;
  bool _busy = false;
  String? _error;

  bool get _isPoster => widget.side == BookingSide.poster;

  num get _percent => widget.start == null ? 0 : previewCompensationPercent(widget.policy['compensationTiers'] as List? ?? const [], widget.start!);

  late final num _minimum = (widget.amount * _percent) / 100;
  int get _minChars => (widget.policy['minReasonLength'] as num?)?.toInt() ?? 30;
  late final _offer = TextEditingController(text: _minimum.toStringAsFixed(_minimum == _minimum.roundToDouble() ? 0 : 2));

  @override
  void dispose() {
    _details.dispose();
    _offer.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_details.text.trim().length < _minChars) {
      setState(() => _error = 'Write at least $_minChars characters about why you are cancelling.');
      return;
    }
    final offer = _isPoster ? num.tryParse(_offer.text.trim()) : null;
    if (_isPoster && (offer == null || offer > widget.amount)) {
      setState(() => _error = 'Enter an amount up to ${formatInr(widget.amount)}.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      final result = await CancellationRepository.request(
        widget.assignmentId,
        reasonCode: _reason!,
        details: _details.text.trim(),
        offeredCompensationInr: offer,
      );
      if (!mounted) return;
      Navigator.pop(context);
      messenger.showSnackBar(SnackBar(
        content: Text(result['status'] == 'open' ? 'Sent. The other side has been asked to agree.' : 'Sent to HealthForce: it is too close to the shift to wait for an answer.'),
      ));
    } on FirebaseFunctionsException catch (e) {
      if (mounted) setState(() => _error = e.message ?? 'Could not send the request.');
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not send the request. Check your connection.');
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
              title: 'Request cancellation',
              subtitle: 'The other side is asked to agree. If they do not, HealthForce decides.',
              onClose: () => Navigator.pop(context),
            ),
            for (final entry in cancellationReasons[widget.side]!.entries)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(_reason == entry.key ? Icons.radio_button_checked : Icons.radio_button_off, color: colors.textPrimary),
                title: Text(entry.value),
                onTap: () => setState(() => _reason = entry.key),
              ),
            TextField(
              controller: _details,
              maxLength: 500,
              maxLines: 3,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: 'Why are you cancelling? (at least $_minChars characters)',
                helperText: 'The other side and HealthForce see this. Profiles show only the reason type.',
              ),
            ),
            if (!_isPoster && _minimum > 0) ...[
              const SizedBox(height: AppSpacing.xs),
              Text(
                'Cancelling now costs ${formatInr(_minimum)} ($_percent% of ${formatInr(widget.amount)}), paid to the hospital. '
                'You cannot apply for new duties until they confirm it.',
                style: AppTypography.bodySmall(AppColors.rose),
              ),
            ],
            if (_isPoster) ...[
              const SizedBox(height: AppSpacing.xs),
              Text('Compensation to the doctor (₹)', style: AppTypography.labelBold(colors.textPrimary)),
              TextField(
                controller: _offer,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(helperText: 'Policy minimum now: ${formatInr(_minimum)} ($_percent% of ${formatInr(widget.amount)}). You can offer more.'),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: AppSpacing.xs),
              Text(_error!, style: AppTypography.bodySmall(AppColors.rose)),
            ],
            const SizedBox(height: AppSpacing.md),
            AppButton(
              label: 'Send request',
              isLoading: _busy,
              onPressed: _reason == null || _busy || _details.text.trim().length < _minChars ? null : _submit,
            ),
          ],
        ),
      ),
    );
  }
}

/// How often this poster cancelled confirmed bookings. Counts only; hidden until there is history.
class CancellationDisclosure extends StatelessWidget {
  final Map<dynamic, dynamic>? cancellations;

  const CancellationDisclosure({super.key, required this.cancellations});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final summary = cancellationSummary(cancellations);
    if (summary == null) return const SizedBox.shrink();
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessFeatures.load(),
      builder: (context, snap) => !BusinessFeatures.isOn(snap.data ?? const {}, 'mutual_cancellation_enabled')
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.only(top: AppSpacing.xs),
              child: Row(children: [
                Icon(Icons.event_busy_outlined, size: 16, color: colors.textMuted),
                const SizedBox(width: 6),
                Expanded(child: Text(summary, style: AppTypography.bodySmall(colors.textSecondary))),
              ]),
            ),
    );
  }
}

/// Cancellation fees the user owes or is owed. Hidden when there are none.
/// The side that is owed confirms payment here; until then the debtor cannot book.
class CancellationDuesCard extends StatefulWidget {
  /// Space around the card; screens that already pad their content pass their own.
  final EdgeInsets padding;
  const CancellationDuesCard({
    super.key,
    this.padding = const EdgeInsets.fromLTRB(AppSpacing.gutter, AppSpacing.md, AppSpacing.gutter, 0),
  });

  @override
  State<CancellationDuesCard> createState() => _CancellationDuesCardState();
}

class _CancellationDuesCardState extends State<CancellationDuesCard> {
  late Future<Map<String, dynamic>> _dues = CancellationRepository.listDues();

  Future<void> _confirm(String assignmentId) async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await CancellationRepository.confirmDuePaid(assignmentId);
      if (mounted) setState(() { _dues = CancellationRepository.listDues(); });
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message ?? 'Could not confirm.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return FutureBuilder<Map<String, dynamic>>(
      future: _dues,
      builder: (context, snap) {
        List<Map<dynamic, dynamic>> open(String key) => ((snap.data?[key] as List?) ?? const [])
            .cast<Map<dynamic, dynamic>>()
            .where((d) => d['status'] == 'owed')
            .toList();
        final owed = open('owed');
        final owedToMe = open('owedToMe');
        if (owed.isEmpty && owedToMe.isEmpty) return const SizedBox.shrink();
        String amount(Map<dynamic, dynamic> d) => formatInr((d['amountPaise'] as num) / 100);
        return Padding(
          padding: widget.padding,
          child: AppCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Cancellation fees', style: AppTypography.headingSmall(colors.textPrimary)),
                for (final d in owed)
                  Padding(
                    padding: const EdgeInsets.only(top: AppSpacing.xs),
                    child: Text(
                      'You owe ${amount(d)} for cancelling ${d['facilityName'] ?? 'a booking'}. '
                      'Pay them directly; new bookings resume once they confirm it.',
                      style: AppTypography.bodySmall(AppColors.rose),
                    ),
                  ),
                for (final d in owedToMe)
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${d['doctorName'] ?? d['facilityName'] ?? 'The other side'} owes you ${amount(d)}.',
                          style: AppTypography.bodySmall(colors.textSecondary),
                        ),
                      ),
                      TextButton(
                        onPressed: () => _confirm(d['assignmentId'] as String),
                        child: const Text('Received'),
                      ),
                    ],
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
