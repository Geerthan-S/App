import 'dart:async';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart' show Position;
import '../../../core/services/device_location.dart';
import '../../../core/services/location_service.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_inputs.dart';
import '../../../core/widgets/duty_row.dart';
import '../../../core/widgets/state_views.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../duty_marketplace/data/duty_repository.dart';

class SearchScreen extends StatefulWidget {
  const SearchScreen({super.key});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  static const String _anyShift = 'Any shift';
  static const String _allSpecialties = 'All specialties';
  static const List<String> _shiftFilters = [
    _anyShift,
    'Morning',
    'Day',
    'Night',
  ];

  static const _ratings = {'Any rating': 0.0, '3★ and up': 3.0, '4★ and up': 4.0, '4.5★ and up': 4.5};
  static const _distances = {'Any distance': 0.0, 'Within 5 km': 5.0, 'Within 10 km': 10.0, 'Within 25 km': 25.0};
  static const _sorts = ['Soonest', 'Nearest', 'Top rated'];

  final TextEditingController _searchController = TextEditingController();
  String _rating = 'Any rating';
  String _distance = 'Any distance';
  String _sort = 'Soonest';
  Position? _here;
  bool _locating = false;
  StreamSubscription<List<Map<String, dynamic>>>? _subscription;
  List<Map<String, dynamic>> _allDuties = [];
  bool _loaded = false;
  String _query = '';
  String _specialty = _allSpecialties;
  String _shift = _anyShift;

  @override
  void initState() {
    super.initState();
    _subscription = DutyRepository.watchPublished().listen((duties) {
      if (mounted) {
        setState(() {
          _allDuties = duties;
          _loaded = true;
        });
      }
    });
  }

  @override
  void dispose() {
    _subscription?.cancel();
    _searchController.dispose();
    super.dispose();
  }

  List<String> get _specialties {
    final set = <String>{
      for (final d in _allDuties)
        if ((d['specialtyName'] as String? ?? '').isNotEmpty)
          d['specialtyName'] as String,
    };
    return set.toList()..sort();
  }

  /// Distance from the phone to the duty's facility pin, or null when either is unknown.
  double? _km(Map<String, dynamic> duty) {
    final geo = duty['geo'];
    final here = _here;
    if (geo is! Map || here == null) return null;
    return LocationService.calculateDistanceKm(
      lat1: here.latitude,
      lon1: here.longitude,
      lat2: (geo['latitude'] as num).toDouble(),
      lon2: (geo['longitude'] as num).toDouble(),
    );
  }

  /// Distance filters and the Nearest sort need the phone's position.
  Future<void> _needLocation() async {
    if (_here != null || _locating) return;
    if (!await DeviceLocation.explainFirst(context, 'Your position is used on this phone to show distances and sort duties by nearest. It is not sent to meDiAC.')) return;
    if (!mounted) return;
    setState(() => _locating = true);
    final pos = await DeviceLocation.current();
    if (!mounted) return;
    setState(() {
      _here = pos;
      _locating = false;
    });
    if (pos == null) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
        content: Text('Turn on location to filter or sort by distance.'),
      ));
    }
  }

  List<Map<String, dynamic>> get _matchingDuties {
    final query = _query.trim().toLowerCase();
    final minRating = _ratings[_rating]!;
    final maxKm = _distances[_distance]!;
    final list = _allDuties.map((d) => {...d, 'distanceKm': _km(d) ?? d['distanceKm']}).where((duty) {
      if (minRating > 0 && ((duty['posterRating'] as num?) ?? 0) < minRating) return false;
      if (maxKm > 0 && _here != null) {
        final km = duty['distanceKm'] as num?;
        if (km == null || km > maxKm) return false;
      }
      if (_specialty != _allSpecialties &&
          duty['specialtyName'] != _specialty) {
        return false;
      }
      if (_shift != _anyShift) {
        final shiftType = (duty['shiftType'] as String? ?? '').toLowerCase();
        if (!shiftType.startsWith(_shift.toLowerCase())) return false;
      }
      if (query.isEmpty) return true;
      final haystack = [
        duty['facilityName'],
        duty['specialtyName'],
        duty['city'],
        duty['department'],
        duty['qualificationRequired'],
      ].whereType<String>().join(' ').toLowerCase();
      return haystack.contains(query);
    }).toList();
    int byStart(Map<String, dynamic> a, Map<String, dynamic> b) =>
        (a['startAtIso'] as String? ?? '').compareTo(b['startAtIso'] as String? ?? '');
    list.sort(switch (_sort) {
      'Nearest' => (a, b) =>
          ((a['distanceKm'] as num?) ?? 1e9).compareTo((b['distanceKm'] as num?) ?? 1e9),
      // Best-rated posters first; unrated ones after, soonest first.
      'Top rated' => (a, b) {
          final r = ((b['posterRating'] as num?) ?? 0).compareTo((a['posterRating'] as num?) ?? 0);
          return r != 0 ? r : byStart(a, b);
        },
      _ => byStart,
    });
    return list;
  }

  bool get _hasFilters =>
      _specialty != _allSpecialties ||
      _shift != _anyShift ||
      _rating != 'Any rating' ||
      _distance != 'Any distance';

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final results = _matchingDuties;
    final isSearching = _query.trim().isNotEmpty || _hasFilters;
    final specialties = _specialties;
    if (!specialties.contains(_specialty)) _specialty = _allSpecialties;

    return Scaffold(
      backgroundColor: colors.bg,
      body: SafeArea(
        bottom: false,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.gutter,
                20,
                AppSpacing.gutter,
                16,
              ),
              child: Text(
                'Search',
                style: AppTypography.display(colors.textPrimary),
              ),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.gutter,
              ),
              child: AppSearchField(
                controller: _searchController,
                hintText: 'Hospital, specialty or city',
                onChanged: (value) => setState(() => _query = value),
                showClear: _query.trim().isNotEmpty,
                onClear: () => setState(() {
                  _searchController.clear();
                  _query = '';
                }),
              ),
            ),
            const SizedBox(height: AppSpacing.sm),
            _FilterRow(
              options: _shiftFilters,
              selected: _shift,
              onSelected: (v) => setState(() => _shift = v),
            ),
            if (specialties.isNotEmpty) ...[
              const SizedBox(height: AppSpacing.xs),
              _FilterRow(
                options: [_allSpecialties, ...specialties],
                selected: _specialty,
                onSelected: (v) => setState(() => _specialty = v),
              ),
            ],
            const SizedBox(height: AppSpacing.xs),
            _FilterRow(
              options: _ratings.keys.toList(),
              selected: _rating,
              onSelected: (v) => setState(() => _rating = v),
            ),
            const SizedBox(height: AppSpacing.xs),
            _FilterRow(
              options: _distances.keys.toList(),
              selected: _distance,
              onSelected: (v) {
                setState(() => _distance = v);
                if (v != 'Any distance') _needLocation();
              },
            ),
            const SizedBox(height: AppSpacing.xs),
            _FilterRow(
              options: _sorts,
              selected: _sort,
              onSelected: (v) {
                setState(() => _sort = v);
                if (v == 'Nearest') _needLocation();
              },
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.gutter,
                22,
                AppSpacing.gutter,
                4,
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      isSearching ? 'Results' : 'All open duties',
                      style: AppTypography.headingMedium(
                        colors.textPrimary,
                      ).copyWith(fontSize: 17),
                    ),
                  ),
                  if (_loaded)
                    Text(
                      '${results.length} ${results.length == 1 ? 'duty' : 'duties'}',
                      style: AppTypography.bodySmall(colors.textSecondary),
                    ),
                  if (_hasFilters) ...[
                    const SizedBox(width: AppSpacing.sm),
                    GestureDetector(
                      onTap: () => setState(() {
                        _specialty = _allSpecialties;
                        _shift = _anyShift;
                        _rating = 'Any rating';
                        _distance = 'Any distance';
                      }),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Text(
                          'Clear filters',
                          style: AppTypography.labelBold(colors.textPrimary),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
            Expanded(
              child: !_loaded
                  ? const LoadingView()
                  : results.isEmpty
                  ? SingleChildScrollView(
                      child: EmptyStateView(
                        icon: isSearching
                            ? Icons.search_off_outlined
                            : Icons.inbox_outlined,
                        title: isSearching
                            ? 'No results found'
                            : 'No duties available',
                        description: isSearching
                            ? 'Try a different facility, specialty, or city.'
                            : 'New duties matching your specialty will appear here.',
                      ),
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(
                        AppSpacing.gutter,
                        0,
                        AppSpacing.gutter,
                        AppSpacing.navBarClearance,
                      ),
                      itemCount: results.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 10),
                      itemBuilder: (context, index) =>
                          DutyRow(duty: results[index]),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FilterRow extends StatelessWidget {
  final List<String> options;
  final String selected;
  final ValueChanged<String> onSelected;

  const _FilterRow({
    required this.options,
    required this.selected,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 40,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.gutter,
          vertical: 2,
        ),
        itemCount: options.length,
        separatorBuilder: (_, __) => const SizedBox(width: AppSpacing.xs),
        itemBuilder: (context, i) => AppFilterChip(
          label: options[i],
          selected: options[i] == selected,
          onTap: () => onSelected(options[i]),
        ),
      ),
    );
  }
}
