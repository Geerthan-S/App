import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:healthcare_workforce/core/design_system/app_theme.dart';
import 'package:healthcare_workforce/features/business/data/cancellation_repository.dart' show BookingSide;
import 'package:healthcare_workforce/features/business/presentation/booking_financing.dart';

void main() {
  test('each side reads the status in its own words', () {
    expect(financingStatusLabel('disbursed_by_lender', 'Acme Bank', BookingSide.doctor), 'Paid instantly by Acme Bank');
    expect(financingStatusLabel('disbursed_by_lender', 'Acme Bank', BookingSide.poster), 'Acme Bank paid the doctor');
    // The borrower's repayment trouble is not the doctor's business.
    expect(financingStatusLabel('defaulted', 'Acme Bank', BookingSide.doctor), 'Paid instantly by Acme Bank');
    expect(financingStatusLabel('accepted', 'Acme Bank', BookingSide.doctor), isNot(contains('Paid')));
    expect(financingStatusLabel('work_completed', 'Acme Bank', BookingSide.doctor), isNot(contains('Paid')));
  });

  test('the app asks for exactly the consents the server requires', () {
    expect(financingConsents.keys, ['kfs_read', 'credit_check', 'data_sharing_with_lender', 'cooling_off_understood']);
  });

  testWidgets('without a lender the card only says coming soon', (tester) async {
    await tester.pumpWidget(MaterialApp(theme: AppTheme.lightTheme, home: const Scaffold(body: FinancingComingSoon())));
    expect(find.text('Coming soon'), findsOneWidget);
    expect(find.byType(ElevatedButton), findsNothing);
  });
}
