// Report a duty, a person, a duty-chat message or a review to meDiAC moderation.
// Store UGC rules (Apple 1.2, Google Play UGC) need an in-app report on every
// piece of content other people can see; the server files it for staff review.

import 'package:flutter/material.dart';
import '../../features/settings/data/account_repository.dart' show callableErrorMessage;
import '../config/backend_config.dart';
import '../design_system/app_colors.dart';

const _reasons = <String>[
  'Abusive or harassing',
  'Spam or scam',
  'False or misleading',
  'Inappropriate content',
  'Unsafe practice',
  'Other',
];

/// Files a report and tells the user the outcome. [targetType] is `duty`, `user`, `message` or `review`;
/// a `message` also needs its [conversationId].
Future<void> showReportSheet(
  BuildContext context, {
  required String targetType,
  required String targetId,
  required String what,
  String? conversationId,
}) async {
  final details = TextEditingController();
  var reason = _reasons.first;
  final send = await showDialog<bool>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setState) => AlertDialog(
        title: Text('Report $what'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              RadioGroup<String>(
                groupValue: reason,
                onChanged: (v) => setState(() => reason = v!),
                child: Column(children: [
                  for (final r in _reasons)
                    RadioListTile<String>(contentPadding: EdgeInsets.zero, dense: true, title: Text(r), value: r),
                ]),
              ),
              TextField(
                controller: details,
                maxLength: 500,
                maxLines: 3,
                decoration: const InputDecoration(hintText: 'Anything our team should know (optional)'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.rose),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Report'),
          ),
        ],
      ),
    ),
  );
  final text = details.text.trim();
  details.dispose();
  if (send != true || !context.mounted) return;
  final messenger = ScaffoldMessenger.of(context);
  try {
    await BackendConfig.functions.httpsCallable('submitModerationReport').call<Map<String, dynamic>>({
      'targetType': targetType,
      'targetId': targetId,
      if (conversationId != null) 'conversationId': conversationId,
      'reason': reason,
      if (text.isNotEmpty) 'details': text,
    });
    messenger.showSnackBar(const SnackBar(content: Text('Thanks. Our team reviews every report within 24 hours.')));
  } catch (e) {
    messenger.showSnackBar(
      SnackBar(backgroundColor: AppColors.rose, content: Text(callableErrorMessage(e, 'Could not send the report. Try again.'))),
    );
  }
}

/// A small "Report" action for a review card; hidden when the review has no id.
class ReportReviewButton extends StatelessWidget {
  final Object? feedbackId;
  const ReportReviewButton({super.key, required this.feedbackId});

  @override
  Widget build(BuildContext context) {
    final id = feedbackId;
    if (id is! String || id.isEmpty) return const SizedBox.shrink();
    return Align(
      alignment: Alignment.centerRight,
      child: TextButton.icon(
        style: TextButton.styleFrom(visualDensity: VisualDensity.compact),
        icon: const Icon(Icons.flag_outlined, size: 16),
        label: const Text('Report'),
        onPressed: () => showReportSheet(context, targetType: 'review', targetId: id, what: 'review'),
      ),
    );
  }
}
