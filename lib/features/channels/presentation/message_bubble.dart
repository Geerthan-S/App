// One message, in a channel or a direct thread: reply quote, forwarded mark,
// text, image, voice note or PDF, reactions, time and read ticks.

import 'dart:async';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../data/channel_repository.dart';

class MessageBubble extends StatelessWidget {
  final Map<String, dynamic> message;
  final bool mine;

  /// Outlines the reaction this user picked.
  final String? myUid;

  /// Channels name the sender; direct threads do not need to.
  final bool showSender;

  /// Null hides the ticks (channels); true shows "read".
  final bool? read;
  final VoidCallback? onLongPress;
  final VoidCallback? onTapReactions;

  const MessageBubble({
    super.key,
    required this.message,
    required this.mine,
    this.myUid,
    this.showSender = true,
    this.read,
    this.onLongPress,
    this.onTapReactions,
  });

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final deleted = message['deleted'] == true;
    final media = message['media'] as Map?;
    final type = message['type'] as String? ?? 'text';
    final at = (message['createdAt'] as dynamic)?.toDate() as DateTime?;
    final replyTo = message['replyTo'] as Map?;
    final reactions = Map<String, dynamic>.from(message['reactions'] as Map? ?? const {});
    final text = message['text'] as String? ?? '';
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: Column(
        crossAxisAlignment: mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
        children: [
          GestureDetector(
            onLongPress: deleted ? null : onLongPress,
            child: Container(
              margin: const EdgeInsets.symmetric(vertical: 4),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
              decoration: BoxDecoration(
                color: mine ? colors.accentSoft : colors.surface,
                borderRadius: BorderRadius.circular(AppSpacing.radiusMd),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (!mine && showSender)
                    Text(
                      [message['senderName'], message['senderSpecialty']].whereType<String>().join(' · '),
                      style: AppTypography.bodySmall(colors.textMuted).copyWith(fontWeight: FontWeight.w600),
                    ),
                  if (deleted)
                    Text('Message removed', style: AppTypography.bodySmall(colors.textMuted).copyWith(fontStyle: FontStyle.italic))
                  else ...[
                    if (message['forwarded'] == true)
                      Row(mainAxisSize: MainAxisSize.min, children: [
                        Icon(Icons.shortcut_rounded, size: 14, color: colors.textMuted),
                        const SizedBox(width: 4),
                        Text('Forwarded', style: AppTypography.bodySmall(colors.textMuted).copyWith(fontStyle: FontStyle.italic)),
                      ]),
                    if (replyTo != null) ReplyQuote(name: replyTo['senderName'] as String? ?? 'Doctor', preview: replyTo['preview'] as String? ?? ''),
                    if (type == 'image' && media != null) _MediaImage(path: media['path'] as String),
                    if (type == 'voice' && media != null) _VoiceNote(path: media['path'] as String, seconds: (media['durationSeconds'] as num?)?.toInt()),
                    if (type == 'document' && media != null)
                      _DocumentTile(
                        path: media['path'] as String,
                        name: media['fileName'] as String? ?? 'Document.pdf',
                        bytes: (media['sizeBytes'] as num?)?.toInt(),
                      ),
                    if (text.isNotEmpty) Text(text, style: AppTypography.bodyMedium(colors.textPrimary)),
                  ],
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (at != null) Text(formatTime(at), style: AppTypography.bodySmall(colors.textMuted).copyWith(fontSize: 10)),
                      if (mine && read != null && !deleted) ...[
                        const SizedBox(width: 4),
                        Icon(
                          read! ? Icons.done_all_rounded : Icons.done_rounded,
                          size: 14,
                          semanticLabel: read! ? 'Read' : 'Sent',
                          color: read! ? AppColors.emerald : colors.textMuted,
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
          ),
          if (reactions.isNotEmpty && !deleted)
            GestureDetector(
              onTap: onTapReactions,
              child: Wrap(
                spacing: 4,
                children: [
                  for (final entry in reactions.entries)
                    if ((entry.value as List).isNotEmpty)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                        decoration: BoxDecoration(
                          color: colors.surfaceElevated,
                          borderRadius: BorderRadius.circular(AppSpacing.radiusPill),
                          border: (entry.value as List).contains(myUid) ? Border.all(color: colors.accent) : null,
                        ),
                        child: Text('${entry.key} ${(entry.value as List).length}', style: AppTypography.bodySmall(colors.textPrimary)),
                      ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class ReplyQuote extends StatelessWidget {
  final String name;
  final String preview;

  const ReplyQuote({super.key, required this.name, required this.preview});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Container(
      margin: const EdgeInsets.only(bottom: 4),
      padding: const EdgeInsets.only(left: 8),
      decoration: BoxDecoration(border: Border(left: BorderSide(color: colors.accent, width: 3))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(name, style: AppTypography.bodySmall(colors.textPrimary).copyWith(fontWeight: FontWeight.w600)),
          Text(preview, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppTypography.bodySmall(colors.textSecondary)),
        ],
      ),
    );
  }
}

class _MediaImage extends StatefulWidget {
  final String path;

  const _MediaImage({required this.path});

  @override
  State<_MediaImage> createState() => _MediaImageState();
}

class _MediaImageState extends State<_MediaImage> {
  late final _bytes = ChannelRepository.mediaBytes(widget.path);

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _bytes,
      builder: (context, snap) {
        if (snap.hasError) return const Icon(Icons.broken_image_rounded);
        if (snap.data == null) {
          return const SizedBox(width: 180, height: 120, child: Center(child: CircularProgressIndicator(strokeWidth: 2)));
        }
        return Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.memory(snap.data!, width: 220, fit: BoxFit.cover)),
        );
      },
    );
  }
}

class _DocumentTile extends StatefulWidget {
  final String path;
  final String name;
  final int? bytes;

  const _DocumentTile({required this.path, required this.name, this.bytes});

  @override
  State<_DocumentTile> createState() => _DocumentTileState();
}

class _DocumentTileState extends State<_DocumentTile> {
  bool _loading = false;

  Future<void> _open() async {
    setState(() => _loading = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final data = await ChannelRepository.mediaBytes(widget.path);
      if (data == null) throw StateError('empty');
      final dir = await getTemporaryDirectory();
      // The stored name is unique; the shown name may not be.
      final file = File('${dir.path}/${widget.path.split('/').last}');
      await file.writeAsBytes(data, flush: true);
      final result = await OpenFilex.open(file.path, type: 'application/pdf');
      if (result.type == ResultType.noAppToOpen) {
        messenger.showSnackBar(const SnackBar(content: Text('Install a PDF viewer to open this document.')));
      }
    } catch (_) {
      messenger.showSnackBar(const SnackBar(content: Text('Could not open the document.')));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    final size = widget.bytes == null ? '' : ' · ${(widget.bytes! / 1024 / 1024).toStringAsFixed(1)} MB';
    return InkWell(
      onTap: _loading ? null : _open,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            _loading
                ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.picture_as_pdf_rounded, color: AppColors.rose),
            const SizedBox(width: 8),
            Flexible(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(widget.name, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppTypography.bodyMedium(colors.textPrimary)),
                  Text('PDF$size', style: AppTypography.bodySmall(colors.textMuted)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _VoiceNote extends StatefulWidget {
  final String path;
  final int? seconds;

  const _VoiceNote({required this.path, this.seconds});

  @override
  State<_VoiceNote> createState() => _VoiceNoteState();
}

class _VoiceNoteState extends State<_VoiceNote> {
  final _player = AudioPlayer();
  bool _playing = false;
  bool _loading = false;
  StreamSubscription<void>? _done;

  @override
  void initState() {
    super.initState();
    _done = _player.onPlayerComplete.listen((_) {
      if (mounted) setState(() => _playing = false);
    });
  }

  @override
  void dispose() {
    _done?.cancel();
    _player.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    if (_playing) {
      await _player.stop();
      setState(() => _playing = false);
      return;
    }
    setState(() => _loading = true);
    final bytes = await ChannelRepository.mediaBytes(widget.path);
    if (!mounted) return;
    setState(() => _loading = false);
    if (bytes == null) return;
    await _player.play(BytesSource(bytes, mimeType: 'audio/mp4'));
    setState(() => _playing = true);
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          icon: _loading
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : Icon(_playing ? Icons.stop_rounded : Icons.play_arrow_rounded),
          onPressed: _loading ? null : _toggle,
        ),
        Text('Voice note${widget.seconds != null ? ' · ${widget.seconds}s' : ''}', style: AppTypography.bodySmall(colors.textSecondary)),
      ],
    );
  }
}
