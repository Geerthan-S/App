// Instant payout for the doctor through a regulated lender. Until a lender is
// connected it only says "Coming soon". Afterwards the poster sees the lender's
// Key Fact Statement, gives each consent and follows the status; the doctor
// sees whether the lender has paid.

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/config/backend_config.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/business_repository.dart';
import '../data/cancellation_repository.dart' show BookingSide;

class FinancingRepository {
  static DocumentReference<Map<String, dynamic>> _ref(String assignmentId) =>
      FirebaseFirestore.instance.collection('financingRequests').doc(assignmentId);

  /// Null when there is no request, or it belongs to a colleague.
  static Stream<Map<String, dynamic>?> watch(String assignmentId) async* {
    try {
      await for (final d in _ref(assignmentId).snapshots()) {
        yield d.data();
      }
    } on FirebaseException {
      yield null;
    }
  }

  static Future<Map<String, dynamic>?> kfs(String assignmentId) async =>
      (await _ref(assignmentId).collection('private').doc('kfs').get()).data();

  static Future<void> request(String assignmentId) =>
      BackendConfig.functions.httpsCallable('requestInstantPayout').call<Map<String, dynamic>>({'assignmentId': assignmentId});

  static Future<void> accept(String assignmentId, List<String> consents) =>
      BackendConfig.functions.httpsCallable('acceptKfs').call<Map<String, dynamic>>({'assignmentId': assignmentId, 'consents': consents});
}

/// The consents the server requires, in the words the borrower agrees to.
const financingConsents = <String, String>{
  'kfs_read': 'I have read the Key Fact Statement.',
  'credit_check': 'The lender may check my credit information.',
  'data_sharing_with_lender': 'HealthForce may share this booking and its attendance record with the lender.',
  'cooling_off_understood': 'I know I can exit within the cooling-off period without a penalty.',
};

String financingStatusLabel(String? status, String partner, BookingSide side) => switch (status) {
      'kfs_shown' => side == BookingSide.poster ? 'Offer ready. Review it to continue.' : 'Instant payout requested',
      'accepted' => side == BookingSide.poster ? 'Accepted. The lender pays the doctor after check-out.' : '$partner pays you after check-out',
      'work_completed' => 'Shift confirmed to $partner',
      'disbursed_by_lender' => side == BookingSide.poster ? '$partner paid the doctor' : 'Paid instantly by $partner',
      'repaid' => side == BookingSide.poster ? 'Repaid to $partner' : 'Paid instantly by $partner',
      'defaulted' => side == BookingSide.poster ? 'Repayment overdue. Contact $partner.' : 'Paid instantly by $partner',
      'cancelled' => 'Instant payout cancelled',
      _ => 'Being prepared',
    };

class BookingFinancing extends StatelessWidget {
  final String assignmentId;
  final String status;
  final BookingSide side;

  const BookingFinancing({super.key, required this.assignmentId, required this.status, required this.side});

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessFeatures.load(),
      builder: (context, snap) {
        final features = snap.data ?? const <String, dynamic>{};
        if (!BusinessFeatures.isOn(features, 'lending_enabled')) return const SizedBox.shrink();
        final lending = Map<String, dynamic>.from(features['lending'] as Map? ?? const {});
        if (lending['configured'] != true) {
          return side == BookingSide.poster && status == 'confirmed' ? const FinancingComingSoon() : const SizedBox.shrink();
        }
        return StreamBuilder<Map<String, dynamic>?>(
          stream: FinancingRepository.watch(assignmentId),
          builder: (context, reqSnap) => _FinancingCard(
            assignmentId: assignmentId,
            bookingStatus: status,
            side: side,
            lending: lending,
            request: reqSnap.data,
          ),
        );
      },
    );
  }
}

class FinancingComingSoon extends StatelessWidget {
  const FinancingComingSoon({super.key});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return AppCard(
      margin: const EdgeInsets.only(top: AppSpacing.xs),
      child: Row(children: [
        Icon(Icons.bolt_outlined, color: colors.textMuted),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Instant payout for the doctor', style: AppTypography.labelBold(colors.textPrimary)),
            Text('Coming soon', style: AppTypography.bodySmall(colors.textMuted)),
          ]),
        ),
      ]),
    );
  }
}

class _FinancingCard extends StatefulWidget {
  final String assignmentId;
  final String bookingStatus;
  final BookingSide side;
  final Map<String, dynamic> lending;
  final Map<String, dynamic>? request;

  const _FinancingCard({required this.assignmentId, required this.bookingStatus, required this.side, required this.lending, this.request});

  @override
  State<_FinancingCard> createState() => _FinancingCardState();
}

class _FinancingCardState extends State<_FinancingCard> {
  bool _busy = false;

  Future<void> _request() async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await FinancingRepository.request(widget.assignmentId);
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Not available.')));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not request it. Check your connection.')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final request = widget.request;
    final partner = widget.lending['partnerName'] as String? ?? 'the lender';
    final isPoster = widget.side == BookingSide.poster;
    if (request == null && (!isPoster || widget.bookingStatus != 'confirmed')) return const SizedBox.shrink();
    final status = request?['status'] as String?;
    final isBorrower = request?['borrowerUid'] == FirebaseAuth.instance.currentUser?.uid;
    return AppCard(
      margin: const EdgeInsets.only(top: AppSpacing.xs),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Instant payout for the doctor', style: AppTypography.labelBold(colors.textPrimary)),
          const SizedBox(height: 4),
          Text(
            request == null ? '$partner pays the doctor right after check-out and you repay $partner later.' : financingStatusLabel(status, partner, widget.side),
            style: AppTypography.bodySmall(colors.textSecondary),
          ),
          if (isPoster && (request == null || status == 'draft' || status == 'cancelled') && widget.bookingStatus == 'confirmed') ...[
            const SizedBox(height: AppSpacing.sm),
            AppSecondaryButton(label: 'See the offer', isLoading: _busy, onPressed: _busy ? null : _request),
          ],
          if (isPoster && isBorrower && status == 'kfs_shown') ...[
            const SizedBox(height: AppSpacing.sm),
            AppButton(
              label: 'Review the Key Fact Statement',
              onPressed: () => showModalBottomSheet<void>(
                useRootNavigator: true,
                context: context,
                isScrollControlled: true,
                useSafeArea: true,
                builder: (_) => _KfsSheet(assignmentId: widget.assignmentId, partner: partner, lending: widget.lending),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _KfsSheet extends StatefulWidget {
  final String assignmentId;
  final String partner;
  final Map<String, dynamic> lending;

  const _KfsSheet({required this.assignmentId, required this.partner, required this.lending});

  @override
  State<_KfsSheet> createState() => _KfsSheetState();
}

class _KfsSheetState extends State<_KfsSheet> {
  late final _kfs = FinancingRepository.kfs(widget.assignmentId);
  // Nothing is ticked in advance: each consent is the borrower's own act.
  final _agreed = <String>{};
  bool _busy = false;

  Future<void> _accept() async {
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await FinancingRepository.accept(widget.assignmentId, _agreed.toList());
      if (mounted) Navigator.pop(context);
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not accept.')));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not accept. Check your connection.')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final officer = Map<String, dynamic>.from(widget.lending['grievanceOfficer'] as Map? ?? const {});
    return Padding(
      padding: const EdgeInsets.fromLTRB(AppSpacing.gutter, 0, AppSpacing.gutter, AppSpacing.lg),
      child: FutureBuilder<Map<String, dynamic>?>(
        future: _kfs,
        builder: (context, snap) {
          final kfs = snap.data;
          if (kfs == null) {
            return SizedBox(
              height: 200,
              child: Center(child: snap.hasError ? const Text('The statement could not be loaded.') : const CircularProgressIndicator()),
            );
          }
          final coolingOff = parseIsoLocal(kfs['coolingOffUntilIso']);
          final due = parseIsoLocal(kfs['repaymentDueIso']);
          return SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SheetHeader(title: 'Key Fact Statement', subtitle: 'From ${widget.partner}, the lender', onClose: () => Navigator.pop(context)),
                DetailRow(label: 'Annual percentage rate', value: '${kfs['aprPercent']}%'),
                DetailRow(label: 'Total you repay', value: formatPaise(kfs['totalPayablePaise'])),
                if (due != null) DetailRow(label: 'Repay by', value: formatDayTime(due)),
                if (coolingOff != null) DetailRow(label: 'Cooling-off until', value: formatDayTime(coolingOff)),
                for (final line in List<Map<dynamic, dynamic>>.from(kfs['lines'] as List? ?? const []))
                  DetailRow(label: line['label'] as String? ?? '', value: line['value'] as String? ?? ''),
                TextButton(
                  onPressed: () => launchUrl(Uri.parse(kfs['documentUrl'] as String? ?? ''), mode: LaunchMode.externalApplication),
                  child: const Text('Open the full statement'),
                ),
                for (final entry in financingConsents.entries)
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: Text(entry.value, style: AppTypography.bodyMedium(colors.textPrimary)),
                    value: _agreed.contains(entry.key),
                    onChanged: (on) => setState(() => on == true ? _agreed.add(entry.key) : _agreed.remove(entry.key)),
                  ),
                if ((officer['name'] as String? ?? '').isNotEmpty)
                  Text('Grievance officer: ${[officer['name'], officer['email'], officer['phone']].whereType<String>().where((s) => s.isNotEmpty).join(' · ')}',
                      style: AppTypography.bodySmall(colors.textMuted)),
                const SizedBox(height: AppSpacing.sm),
                AppButton(
                  label: 'Accept the offer',
                  isLoading: _busy,
                  onPressed: _agreed.length == financingConsents.length && !_busy ? _accept : null,
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}
