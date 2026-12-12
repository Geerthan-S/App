import 'package:flutter/material.dart';
import '../../../core/widgets/state_views.dart';
import '../../../core/widgets/workspace_hero.dart';

/// The hospital the dashboard has selected. The Chats and Team tabs follow it.
final currentHospital = ValueNotifier<({String id, String name})?>(null);

/// A hospital tab that needs a registered hospital; before that it points to the dashboard.
class HospitalTab extends StatelessWidget {
  final String title;
  final Widget Function(({String id, String name}) hospital) builder;

  const HospitalTab({super.key, required this.title, required this.builder});

  @override
  Widget build(BuildContext context) => ValueListenableBuilder(
        valueListenable: currentHospital,
        builder: (context, hospital, _) => hospital != null
            ? builder(hospital)
            : Scaffold(
                appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Text(title)),
                body: const EmptyStateView(
                  icon: Icons.apartment_rounded,
                  title: 'Register your hospital first',
                  description: 'Set up your hospital from the Dashboard tab.',
                ),
              ),
      );
}
