// The red SOS button: press, a five-second countdown that can be cancelled,
// then the alert goes out and the "SOS active" screen opens.

import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_typography.dart';
import '../../business/data/business_repository.dart';
import '../data/sos_repository.dart';
import 'sos_active_screen.dart';

Future<void> callEmergencyServices() => launchUrl(Uri(scheme: 'tel', path: '112'));

/// Hidden while the module is off. Shows "SOS active" when an incident is open.
class SosButton extends StatelessWidget {
  final String? assignmentId;

  const SosButton({super.key, this.assignmentId});

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<Map<String, dynamic>>(
      future: BusinessFeatures.load(),
      builder: (context, features) {
        if (!BusinessFeatures.isOn(features.data ?? const {}, 'sos_enabled')) return const SizedBox.shrink();
        return StreamBuilder<Map<String, dynamic>?>(
          stream: SosRepository.watchOpenIncident(),
          builder: (context, snap) {
            final open = snap.data;
            return AppButton(
              label: open == null ? 'SOS' : 'SOS active · open',
              icon: Icons.sos_rounded,
              backgroundColor: AppColors.rose,
              onPressed: () => open == null
                  ? SosCountdown.start(context, assignmentId: assignmentId)
                  : SosActiveScreen.open(context, open['incidentId'] as String),
            );
          },
        );
      },
    );
  }
}

class SosCountdown extends StatefulWidget {
  final String? assignmentId;
  final int seconds;

  const SosCountdown({super.key, this.assignmentId, this.seconds = 5});

  static Future<void> start(BuildContext context, {String? assignmentId}) => Navigator.of(context, rootNavigator: true).push<void>(
        MaterialPageRoute(fullscreenDialog: true, builder: (_) => SosCountdown(assignmentId: assignmentId)),
      );

  @override
  State<SosCountdown> createState() => _SosCountdownState();
}

class _SosCountdownState extends State<SosCountdown> {
  late int _left = widget.seconds;
  Timer? _timer;
  bool _sending = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    HapticFeedback.heavyImpact();
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      HapticFeedback.mediumImpact();
      setState(() => _left -= 1);
      if (_left <= 0) {
        timer.cancel();
        _send();
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final result = await SosRepository.trigger(assignmentId: widget.assignmentId);
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => SosActiveScreen(incidentId: result['incidentId'] as String, trackUrl: result['trackUrl'] as String?),
      ));
    } on FirebaseFunctionsException catch (e) {
      if (mounted) setState(() => _error = e.message ?? 'The alert could not be sent.');
    } catch (_) {
      if (mounted) setState(() => _error = 'The alert could not be sent. Check your connection.');
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.rose,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_error == null) ...[
                Text(_sending ? 'Sending…' : 'Sending SOS in', textAlign: TextAlign.center, style: AppTypography.headingMedium(Colors.white)),
                if (!_sending)
                  Text('$_left', key: const ValueKey('sos-countdown'), textAlign: TextAlign.center,
                      style: AppTypography.display(Colors.white).copyWith(fontSize: 96, height: 1.3))
                else
                  const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator(color: Colors.white))),
                Text('meDiAC and your hospital are alerted, with your location.', textAlign: TextAlign.center, style: AppTypography.bodyMedium(Colors.white)),
              ] else
                Text(_error!, textAlign: TextAlign.center, style: AppTypography.headingSmall(Colors.white)),
              const SizedBox(height: 48),
              if (_error != null) ...[
                AppButton(label: 'Try again', backgroundColor: AppColors.ink, onPressed: _send),
                const SizedBox(height: 12),
              ],
              const AppButton(label: 'Call 112', icon: Icons.call_rounded, backgroundColor: AppColors.ink, onPressed: callEmergencyServices),
              const SizedBox(height: 12),
              OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  backgroundColor: Colors.transparent, // the theme's white fill hid the white label
                  side: const BorderSide(color: Colors.white),
                  minimumSize: const Size.fromHeight(52),
                ),
                onPressed: _sending ? null : () => Navigator.of(context).pop(),
                child: Text(_error == null ? 'Cancel' : 'Close'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
