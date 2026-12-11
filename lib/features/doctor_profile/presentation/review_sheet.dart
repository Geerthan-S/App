import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/errors/error_envelope.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/doctor_repository.dart';

/// Reasons a 1–3 star review must pick from; the server checks the same list.
const lowRatingReasons = {
  'late_arrival': 'Arrived late',
  'left_early': 'Left early',
  'payment_delayed': 'Payment delayed',
  'not_as_described': 'Duty not as described',
  'behaviour': 'Unprofessional behaviour',
  'other': 'Other',
};

/// Short questions per reviewed side; the server checks the same keys.
const reviewQuestions = {
  'doctor': {
    'punctuality': 'Punctuality',
    'professionalism': 'Professionalism',
    'clinicalWork': 'Clinical work',
  },
  'organization': {
    'paymentOnTime': 'Paid on time',
    'professionalism': 'Professionalism',
    'dutyAsDescribed': 'Duty as described',
  },
};

/// Star rating, short questions and an optional comment for a completed duty, used by both sides. A rating of
/// 3 or less also needs a reason (meeting 2026-12-05).
void showReviewSheet(
  BuildContext context, {
  required String title,
  required String subtitle,
  required String hint,
  required String targetId,
  required String targetType,
  required String assignmentId,
}) {
  final commentCtrl = TextEditingController();
  int rating = 0;
  String? reason;
  final questions = reviewQuestions[targetType]!;
  final answers = <String, int>{};
  bool submitting = false;
  showModalBottomSheet<void>(
    useRootNavigator: true,
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (ctx) => StatefulBuilder(
      builder: (bCtx, setSheet) {
        final needsReason = rating > 0 && rating <= 3;
        final ready = rating > 0 &&
            (!needsReason || reason != null) &&
            answers.length == questions.length;
        void fail(String msg) {
          setSheet(() => submitting = false);
          ScaffoldMessenger.of(ctx).showSnackBar(
            SnackBar(backgroundColor: AppColors.rose, content: Text(msg)),
          );
        }

        return Padding(
          padding: EdgeInsets.only(
            left: AppSpacing.gutter,
            right: AppSpacing.gutter,
            bottom: MediaQuery.of(bCtx).viewInsets.bottom + 20,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SheetHeader(
                  title: title,
                  subtitle: subtitle,
                  onClose: () => Navigator.pop(ctx),
                ),
                const SizedBox(height: AppSpacing.md),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: List.generate(
                    5,
                    (i) => IconButton(
                      tooltip: i == 0 ? '1 star' : '${i + 1} stars',
                      icon: Icon(
                        i < rating
                            ? Icons.star_rounded
                            : Icons.star_border_rounded,
                        color: AppColors.amber,
                        size: 36,
                      ),
                      onPressed: () => setSheet(() {
                        rating = i + 1;
                        if (rating > 3) reason = null;
                      }),
                    ),
                  ),
                ),
                if (needsReason) ...[
                  const SizedBox(height: AppSpacing.sm),
                  const Text('What went wrong?'),
                  const SizedBox(height: AppSpacing.xs),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    children: [
                      for (final e in lowRatingReasons.entries)
                        ChoiceChip(
                          label: Text(e.value),
                          selected: reason == e.key,
                          onSelected: (_) => setSheet(() => reason = e.key),
                        ),
                    ],
                  ),
                ],
                const SizedBox(height: AppSpacing.sm),
                for (final q in questions.entries)
                  Row(
                    children: [
                      Expanded(child: Text(q.value)),
                      for (var i = 1; i <= 5; i++)
                        IconButton(
                          visualDensity: VisualDensity.compact,
                          tooltip: '${q.value}: $i of 5',
                          icon: Icon(
                            i <= (answers[q.key] ?? 0)
                                ? Icons.star_rounded
                                : Icons.star_border_rounded,
                            color: AppColors.amber,
                            size: 22,
                          ),
                          onPressed: () => setSheet(() => answers[q.key] = i),
                        ),
                    ],
                  ),
                const SizedBox(height: AppSpacing.sm),
                TextField(
                  controller: commentCtrl,
                  maxLines: 3,
                  maxLength: 500,
                  decoration: InputDecoration(hintText: '$hint (optional)'),
                ),
                const SizedBox(height: AppSpacing.md),
                AppButton(
                  label: 'Submit Review',
                  isLoading: submitting,
                  onPressed: !ready
                      ? null
                      : () async {
                          setSheet(() => submitting = true);
                          try {
                            await DoctorRepository.submitReview(
                              targetId: targetId,
                              targetType: targetType,
                              assignmentId: assignmentId,
                              rating: rating,
                              comment: commentCtrl.text.trim(),
                              lowRatingReason: reason,
                              answers: answers,
                            );
                            if (ctx.mounted) Navigator.pop(ctx);
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  backgroundColor: AppColors.emerald,
                                  content: Text('Review submitted.'),
                                ),
                              );
                            }
                          } on FirebaseFunctionsException catch (e) {
                            fail(
                              e.domainCode == 'APPLICATION_ALREADY_EXISTS'
                                  ? 'You already reviewed this duty.'
                                  : e.message ?? 'Review failed. Try again.',
                            );
                          } catch (_) {
                            fail('Review failed. Try again.');
                          }
                        },
                ),
              ],
            ),
          ),
        );
      },
    ),
  );
}
