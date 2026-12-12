// Full screen while an SOS is open: call 112, text the emergency contacts from
// the phone, follow the response, and "I'm safe" to end it.

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_cards.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/sos_repository.dart';
import 'sos_button.dart' show callEmergencyServices;
import '../../../core/widgets/workspace_hero.dart';

class SosActiveScreen extends StatefulWidget {
  final String incidentId;

  /// Known right after triggering; otherwise the text message goes without a link.
  final String? trackUrl;

  const SosActiveScreen({super.key, required this.incidentId, this.trackUrl});

  static Future<void> open(BuildContext context, String incidentId) => Navigator.of(context, rootNavigator: true)
      .push<void>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => SosActiveScreen(incidentId: incidentId)));

  @override
  State<SosActiveScreen> createState() => _SosActiveScreenState();
}

class _SosActiveScreenState extends State<SosActiveScreen> {
  late final Stream<Map<String, dynamic>?> _incident = SosRepository.watchIncident(widget.incidentId);
  bool _ending = false;

  @override
  void initState() {
    super.initState();
    // Also covers reopening the app while an incident is still open.
    SosTracker.start(widget.incidentId);
  }

  Future<void> _textContacts(List<EmergencyContact> contacts) async {
    final link = widget.trackUrl == null ? '' : ' My live location: ${widget.trackUrl}';
    final body = Uri.encodeComponent('SOS. I need help.$link');
    await launchUrl(Uri.parse('sms:${contacts.map((c) => c.phone).join(',')}?body=$body'));
  }

  Future<void> _safe() async {
    final reason = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: const Text('End the SOS?'),
        children: [
          for (final r in const ['I am safe now', 'Pressed by mistake'])
            SimpleDialogOption(onPressed: () => Navigator.pop(ctx, r), child: Text(r)),
          SimpleDialogOption(onPressed: () => Navigator.pop(ctx), child: const Text('Keep it active')),
        ],
      ),
    );
    if (reason == null || !mounted) return;
    setState(() => _ending = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await SosRepository.cancel(widget.incidentId, reason);
    } on FirebaseFunctionsException catch (e) {
      messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not end the SOS.')));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not end the SOS. Check your connection.')));
    } finally {
      if (mounted) setState(() => _ending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Scaffold(
      backgroundColor: colors.bg,
      appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: const Text('SOS')),
      body: StreamBuilder<Map<String, dynamic>?>(
        stream: _incident,
        builder: (context, snap) {
          final incident = snap.data;
          if (incident == null) return const Center(child: CircularProgressIndicator());
          final status = incident['status'] as String? ?? 'active';
          final isOpen = status == 'active' || status == 'acknowledged';
          if (!isOpen) SosTracker.stop();
          final locations = incident['locations'] as List? ?? const [];
          final last = locations.isEmpty ? null : parseIsoLocal((locations.last as Map)['atIso']);
          final sms = List<Map<dynamic, dynamic>>.from(incident['smsResults'] as List? ?? const []);
          final texted = sms.where((s) => s['sent'] == true).length;
          return ListView(
            padding: const EdgeInsets.all(AppSpacing.gutter),
            children: [
              AppCard(
                color: isOpen ? AppColors.rose : null,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      switch (status) {
                        'active' => 'SOS active',
                        'acknowledged' => 'meDiAC is responding',
                        'resolved' => 'SOS closed by meDiAC',
                        _ => 'SOS ended',
                      },
                      style: AppTypography.headingLarge(isOpen ? Colors.white : colors.textPrimary),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      isOpen
                          ? (last == null ? 'Your location has not been shared yet. Turn on location if you can.' : 'Location last sent at ${formatTime(last)}. It keeps being sent with the screen off; do not swipe the app away.')
                          : 'Your location is no longer shared.',
                      style: AppTypography.bodyMedium(isOpen ? Colors.white : colors.textSecondary),
                    ),
                  ],
                ),
              ),
              if (isOpen) ...[
                const SizedBox(height: AppSpacing.lg),
                const AppButton(label: 'Call 112', icon: Icons.call_rounded, backgroundColor: AppColors.rose, onPressed: callEmergencyServices),
                const SizedBox(height: AppSpacing.sm),
                StreamBuilder<List<EmergencyContact>>(
                  stream: SosRepository.watchContacts(),
                  builder: (context, contactSnap) {
                    final contacts = contactSnap.data ?? const [];
                    if (contacts.isEmpty) return const SizedBox.shrink();
                    return AppSecondaryButton(label: 'Text my emergency contacts', icon: Icons.sms_rounded, onPressed: () => _textContacts(contacts));
                  },
                ),
                const SizedBox(height: AppSpacing.sm),
                AppSecondaryButton(label: 'I\'m safe', icon: Icons.check_rounded, isLoading: _ending, onPressed: _ending ? null : _safe),
              ],
              const SizedBox(height: AppSpacing.lg),
              RowGroup(children: [
                ListRow(
                  icon: Icons.local_hospital_rounded,
                  title: incident['organizationId'] == null ? 'No shift in progress' : 'Hospital alerted',
                  subtitle: incident['facilityName'] as String?,
                ),
                ListRow(
                  icon: Icons.sms_rounded,
                  title: sms.isEmpty ? 'No emergency contacts saved' : '$texted of ${sms.length} contacts texted automatically',
                  subtitle: sms.isNotEmpty && texted < sms.length ? 'Automatic text messages are not available yet. Use the button above to text them yourself.' : null,
                ),
              ]),
            ],
          );
        },
      ),
    );
  }
}
