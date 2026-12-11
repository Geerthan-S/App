/**
 * Main Bottom Navigation Shell
 * Home / Search / Post (/add-post) / Duties (/messages) / Profile
 */

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'app_bottom_nav_bar.dart';

class MainScaffold extends StatelessWidget {
  final StatefulNavigationShell navigationShell;
  final List<NavDestination> destinations;

  const MainScaffold({super.key, required this.navigationShell, this.destinations = AppBottomNavBar.doctorTabs});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBody: true,
      body: navigationShell,
      bottomNavigationBar: AppBottomNavBar(
        currentIndex: navigationShell.currentIndex,
        destinations: destinations,
        onTap: (index) {
          navigationShell.goBranch(
            index,
            initialLocation: index == navigationShell.currentIndex,
          );
        },
      ),
    );
  }
}
