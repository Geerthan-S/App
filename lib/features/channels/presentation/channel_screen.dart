// One chat, a channel or a direct thread: live messages, replies, reactions,
// forwarding, pins, search, voice notes, images and PDFs (when the media switch
// is on), mute, block, report and group admin.

import 'dart:async';
import 'dart:io';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:record/record.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/state_views.dart';
import '../../business/data/business_repository.dart';
import '../data/channel_repository.dart';
import '../domain/chat_models.dart';
import 'chat_sheets.dart';
import 'message_bubble.dart';
import '../../../core/widgets/workspace_hero.dart';

class ChannelScreen extends StatefulWidget {
  final ChatRef chat;
  final String name;

  const ChannelScreen({super.key, required this.chat, required this.name});

  @override
  State<ChannelScreen> createState() => _ChannelScreenState();
}

class _ChannelScreenState extends State<ChannelScreen> {
  final _text = TextEditingController();
  final _recorder = AudioRecorder();
  late final _chatStream = ChannelRepository.watchChat(widget.chat);
  late final _messageStream = ChannelRepository.watchMessages(widget.chat);
  late final _memberStream = ChannelRepository.watchMyMember(widget.chat);
  Stream<Map<String, dynamic>?>? _otherMemberStream;
  StreamSubscription<List<Map<String, dynamic>>>? _readSub;
  String? _lastReadMessageId;
  Map<String, dynamic>? _replyTo;
  bool _sending = false;
  bool _recording = false;
  DateTime? _recordStart;
  bool _mediaOn = false;
  int _deleteMinutes = 60;

  ChatRef get _chat => widget.chat;
  String? get _me => ChannelRepository.uid;

  /// Thread ids are the two user ids, sorted and joined.
  String? get _otherUid {
    if (!_chat.isDirect || _me == null) return null;
    final id = _chat.id;
    return id.startsWith('${_me}_') ? id.substring(_me!.length + 1) : id.substring(0, id.length - _me!.length - 1);
  }

  @override
  void initState() {
    super.initState();
    if (_otherUid != null) _otherMemberStream = ChannelRepository.watchMember(_chat, _otherUid!);
    BusinessFeatures.load().then((f) {
      if (!mounted) return;
      setState(() {
        _mediaOn = BusinessFeatures.isOn(f, 'channels_media_enabled');
        _deleteMinutes = ((f['channels'] as Map?)?['deleteForEveryoneMinutes'] as num? ?? 60).toInt();
      });
    });
    // Being on this screen means having read what arrives.
    _readSub = ChannelRepository.watchMessages(_chat).listen((messages) {
      final last = messages.isEmpty ? null : messages.last['messageId'] as String;
      if (last == null || last == _lastReadMessageId) return;
      _lastReadMessageId = last;
      ChannelRepository.markRead(_chat).catchError((Object _) {});
    }, onError: (_) {});
  }

  @override
  void dispose() {
    _readSub?.cancel();
    _recorder.dispose();
    _text.dispose();
    super.dispose();
  }

  void _snack(String m, {bool error = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: error ? AppColors.rose : null, content: Text(m)));
  }

  /// Runs a server action; returns false (after telling the user) when it fails.
  Future<bool> _run(Future<void> Function() action, {String failure = 'Could not send. Check your connection.'}) async {
    setState(() => _sending = true);
    try {
      await action();
      return true;
    } on FirebaseFunctionsException catch (e) {
      _snack(e.message ?? failure, error: true);
    } catch (_) {
      _snack(failure, error: true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
    return false;
  }

  String? get _replyId => _replyTo?['messageId'] as String?;

  Future<void> _sendText() async {
    final text = _text.text.trim();
    if (text.isEmpty) return;
    if (await _run(() => ChannelRepository.sendText(_chat, text, replyToId: _replyId)) && mounted) {
      _text.clear();
      setState(() => _replyTo = null);
    }
  }

  Future<void> _sendFile(File file, String type, {int? seconds, String? fileName}) async {
    final caption = type == 'voice' ? '' : _text.text.trim();
    final sent = await _run(() => ChannelRepository.sendMedia(_chat,
        file: file, type: type, durationSeconds: seconds, caption: caption, fileName: fileName, replyToId: _replyId));
    if (sent && mounted) {
      if (type != 'voice') _text.clear();
      setState(() => _replyTo = null);
    }
  }

  Future<void> _attach() async {
    final choice = await showModalBottomSheet<String>(
      useRootNavigator: true,
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.image_rounded), title: const Text('Image'), onTap: () => Navigator.pop(ctx, 'image')),
          ListTile(leading: const Icon(Icons.picture_as_pdf_rounded), title: const Text('PDF document (up to 10 MB)'), onTap: () => Navigator.pop(ctx, 'document')),
        ]),
      ),
    );
    if (choice == 'image') {
      final picked = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 80, maxWidth: 1600);
      if (picked != null) await _sendFile(File(picked.path), 'image');
    } else if (choice == 'document') {
      final picked = await FilePicker.platform.pickFiles(type: FileType.custom, allowedExtensions: ['pdf']);
      final file = picked?.files.singleOrNull;
      if (file?.path == null) return;
      if (file!.size > 10 * 1024 * 1024) {
        _snack('Choose a PDF up to 10 MB.', error: true);
        return;
      }
      await _sendFile(File(file.path!), 'document', fileName: file.name);
    }
  }

  Future<void> _toggleRecording() async {
    if (_recording) {
      final path = await _recorder.stop();
      final seconds = DateTime.now().difference(_recordStart!).inSeconds;
      setState(() => _recording = false);
      if (path == null || seconds < 1) return;
      await _sendFile(File(path), 'voice', seconds: seconds);
      return;
    }
    if (!await _recorder.hasPermission()) {
      _snack('Allow microphone access to send voice notes.', error: true);
      return;
    }
    final path = '${Directory.systemTemp.path}/voice_${DateTime.now().millisecondsSinceEpoch}.m4a';
    await _recorder.start(const RecordConfig(encoder: AudioEncoder.aacLc, bitRate: 32000, sampleRate: 22050), path: path);
    setState(() {
      _recording = true;
      _recordStart = DateTime.now();
    });
  }

  Future<void> _react(Map<String, dynamic> m, String emoji) => _run(
        () => ChannelRepository.react(_chat, m['messageId'] as String, myReaction(m, _me) == emoji ? null : emoji),
        failure: 'Could not react.',
      );

  Future<void> _messageActions(Map<String, dynamic> m, bool canModerate, List<String> pinnedIds) async {
    final mine = m['senderId'] == _me;
    final messageId = m['messageId'] as String;
    final pinned = pinnedIds.contains(messageId);
    final sentAt = (m['createdAtMs'] as num?)?.toInt();
    final inWindow = sentAt != null && DateTime.now().millisecondsSinceEpoch - sentAt <= _deleteMinutes * 60000;
    final choice = await showModalBottomSheet<String>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        ListTile item(String value, IconData icon, String label) =>
            ListTile(leading: Icon(icon), title: Text(label), onTap: () => Navigator.pop(ctx, value));
        return SafeArea(
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: [
                    for (final emoji in chatReactions)
                      InkWell(
                        borderRadius: BorderRadius.circular(AppSpacing.radiusPill),
                        onTap: () => Navigator.pop(ctx, 'react:$emoji'),
                        child: Container(
                          padding: const EdgeInsets.all(8),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: myReaction(m, _me) == emoji ? ctx.appColors.accentSoft : null,
                          ),
                          child: Text(emoji, style: const TextStyle(fontSize: 26)),
                        ),
                      ),
                  ],
                ),
              ),
              item('reply', Icons.reply_rounded, 'Reply'),
              item('forward', Icons.shortcut_rounded, 'Forward'),
              if ((m['text'] as String? ?? '').isNotEmpty) item('copy', Icons.copy_rounded, 'Copy'),
              if (canModerate) item('pin', pinned ? Icons.push_pin_rounded : Icons.push_pin_rounded, pinned ? 'Unpin' : 'Pin'),
              if (mine && !_chat.isDirect) item('seen', Icons.done_all_rounded, 'Seen by'),
              if (!mine && !_chat.isDirect) item('direct', Icons.chat_bubble_outline_rounded, 'Message privately'),
              item('deleteMe', Icons.delete_outline_rounded, 'Delete for me'),
              if (canModerate || (mine && inWindow)) item('deleteAll', Icons.delete_forever_rounded, 'Delete for everyone'),
              if (!mine) item('report', Icons.flag_rounded, 'Report to meDiAC'),
            ]),
          ),
        );
      },
    );
    if (!mounted || choice == null) return;
    if (choice.startsWith('react:')) {
      await _react(m, choice.substring(6));
      return;
    }
    switch (choice) {
      case 'reply':
        setState(() => _replyTo = m);
      case 'forward':
        final targets = await ForwardSheet.show(context);
        if (targets == null || targets.isEmpty) return;
        if (await _run(() => ChannelRepository.forward(_chat, messageId, targets), failure: 'Could not forward.')) {
          _snack('Forwarded to ${targets.length} ${targets.length == 1 ? 'chat' : 'chats'}.');
        }
      case 'copy':
        await Clipboard.setData(ClipboardData(text: m['text'] as String));
      case 'pin':
        await _run(() => ChannelRepository.pin(_chat.id, messageId, pinned: !pinned), failure: 'Could not change the pin.');
      case 'seen':
        final members = await ChannelRepository.members(_chat);
        if (mounted) _snack('Seen by ${seenBy(m, members)} of ${members.length - 1}');
      case 'direct':
        await openDirectChat(context, m['senderId'] as String, m['senderName'] as String? ?? 'Doctor');
      case 'deleteMe':
        await _run(() => ChannelRepository.deleteMessage(_chat, messageId, forEveryone: false), failure: 'Could not delete.');
      case 'deleteAll':
        await _run(() => ChannelRepository.deleteMessage(_chat, messageId, forEveryone: true), failure: 'Could not delete.');
      case 'report':
        final reason = await showDialog<String>(
          context: context,
          builder: (ctx) => SimpleDialog(title: const Text('Why are you reporting this?'), children: [
            for (final r in const [
              ['spam', 'Spam or advertising'],
              ['abuse', 'Abusive or harassing'],
              ['patient_privacy', 'Shares identifiable patient details'],
              ['misinformation', 'Dangerous medical misinformation'],
              ['other', 'Something else'],
            ])
              SimpleDialogOption(onPressed: () => Navigator.pop(ctx, r[0]), child: Text(r[1])),
          ]),
        );
        if (reason == null) return;
        if (await _run(() => ChannelRepository.report(_chat, messageId, reason), failure: 'Could not report.')) {
          _snack('Reported. Our moderators will see this message.');
        }
    }
  }

  Future<void> _menu(String action, Map<String, dynamic>? chat, String? role) async {
    switch (action) {
      case 'invite':
        final code = await ChannelRepository.inviteCode(_chat.id);
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Invite code'),
            content: SelectableText(code ?? 'This channel is public: anyone can find and join it.', style: AppTypography.headingSmall(ctx.appColors.textPrimary)),
            actions: [
              if (code != null)
                TextButton(onPressed: () => Clipboard.setData(ClipboardData(text: code)), child: const Text('Copy')),
              TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
            ],
          ),
        );
      case 'search':
        await SearchMessagesSheet.show(context, _chat);
      case 'members':
        await MembersSheet.show(context, channelId: _chat.id, myRole: role ?? 'member');
      case 'edit':
        await EditChannelSheet.show(context, channelId: _chat.id, channel: chat ?? const {});
      case 'mute':
        await showMuteSheet(context, _chat);
      case 'block':
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('Block this doctor?'),
            content: const Text('The chat is hidden and neither of you can message the other. They are not told. Unblock in Community › Blocked.'),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
              ElevatedButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Block')),
            ],
          ),
        );
        if (ok == true && await _run(() => ChannelRepository.setBlocked(_otherUid!, blocked: true), failure: 'Could not block.') && mounted) {
          Navigator.of(context).pop();
        }
      case 'leave':
        if (await _run(() => ChannelRepository.leave(_chat.id), failure: 'Could not leave.') && mounted) Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return StreamBuilder<Map<String, dynamic>?>(
      stream: _chatStream,
      builder: (context, chatSnap) => StreamBuilder<Map<String, dynamic>?>(
        stream: _memberStream,
        builder: (context, memberSnap) {
          final chat = chatSnap.data;
          final membership = memberSnap.data;
          final role = membership?['role'] as String?;
          final canModerate = !_chat.isDirect && (role == 'owner' || role == 'moderator');
          final canRead = _chat.isDirect || membership != null;
          final pinnedIds = List<String>.from(chat?['pinnedMessageIds'] as List? ?? const []);
          final names = chat?['names'] as Map? ?? const {};
          final specialties = chat?['specialties'] as Map? ?? const {};
          final title = (_chat.isDirect ? names[_otherUid] : chat?['name']) as String? ?? widget.name;
          final members = chat == null ? null : '${chat['memberCount']} members';
          final subtitle = _chat.isDirect ? specialties[_otherUid] as String? : members;
          return Scaffold(
            backgroundColor: colors.bg,
            appBar: AppBar(
        flexibleSpace: const AppBarFade(),
        title: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, maxLines: 1, overflow: TextOverflow.ellipsis),
                  if (subtitle != null) Text(subtitle, style: AppTypography.bodySmall(colors.textMuted)),
                ],
              ),
              actions: [
                if (canRead)
                  PopupMenuButton<String>(
                    onSelected: (a) => _menu(a, chat, role),
                    itemBuilder: (_) => [
                      const PopupMenuItem(value: 'search', child: Text('Search messages')),
                      const PopupMenuItem(value: 'mute', child: Text('Mute notifications')),
                      if (!_chat.isDirect) const PopupMenuItem(value: 'members', child: Text('Members')),
                      if (canModerate) const PopupMenuItem(value: 'edit', child: Text('Edit channel')),
                      if (canModerate) const PopupMenuItem(value: 'invite', child: Text('Invite code')),
                      if (_chat.isDirect) const PopupMenuItem(value: 'block', child: Text('Block')),
                      if (!_chat.isDirect && role != 'owner') const PopupMenuItem(value: 'leave', child: Text('Leave channel')),
                    ],
                  ),
              ],
            ),
            body: Column(
              children: [
                if (pinnedIds.isNotEmpty && canRead) PinnedBar(chat: _chat, messageIds: pinnedIds),
                Expanded(
                  child: !canRead && memberSnap.connectionState != ConnectionState.waiting
                      ? const EmptyStateView(icon: Icons.lock_outline_rounded, title: 'Join to read', description: 'Join this channel from Community to see messages.')
                      : StreamBuilder<Map<String, dynamic>?>(
                          stream: _otherMemberStream,
                          builder: (context, otherSnap) => StreamBuilder<List<Map<String, dynamic>>>(
                            stream: _messageStream,
                            builder: (context, snap) {
                              final messages = visibleMessages(snap.data ?? const [], _me).reversed.toList();
                              if (snap.connectionState == ConnectionState.waiting) return const LoadingView();
                              if (messages.isEmpty) {
                                return const EmptyStateView(icon: Icons.forum_rounded, title: 'No messages yet', description: 'Start the conversation.');
                              }
                              return ListView.builder(
                                reverse: true,
                                padding: const EdgeInsets.all(AppSpacing.md),
                                itemCount: messages.length,
                                itemBuilder: (context, i) {
                                  final m = messages[i];
                                  return MessageBubble(
                                    key: ValueKey(m['messageId']),
                                    message: m,
                                    mine: m['senderId'] == _me,
                                    myUid: _me,
                                    showSender: !_chat.isDirect,
                                    read: _chat.isDirect ? isReadBy(m, otherSnap.data) : null,
                                    onLongPress: () => _messageActions(m, canModerate, pinnedIds),
                                    onTapReactions: () => _messageActions(m, canModerate, pinnedIds),
                                  );
                                },
                              );
                            },
                          ),
                        ),
                ),
                if (canRead) _composer(colors),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _composer(AppColorsExtension colors) {
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(AppSpacing.sm, AppSpacing.xs, AppSpacing.sm, AppSpacing.xs),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (_replyTo != null)
              Row(
                children: [
                  Expanded(
                    child: ReplyQuote(
                      name: _replyTo!['senderName'] as String? ?? 'Doctor',
                      preview: (_replyTo!['text'] as String? ?? '').isNotEmpty ? _replyTo!['text'] as String : 'Attachment',
                    ),
                  ),
                  IconButton(tooltip: 'Cancel reply', icon: const Icon(Icons.close_rounded), onPressed: () => setState(() => _replyTo = null)),
                ],
              ),
            Row(
              children: [
                if (_mediaOn)
                  IconButton(tooltip: 'Attach', icon: const Icon(Icons.attach_file_rounded), onPressed: _sending || _recording ? null : _attach),
                Expanded(
                  child: _recording
                      ? Text('Recording… tap the mic to send', style: AppTypography.bodyMedium(AppColors.rose))
                      : TextField(
                          controller: _text,
                          minLines: 1,
                          maxLines: 5,
                          textCapitalization: TextCapitalization.sentences,
                          decoration: const InputDecoration(hintText: 'Message'),
                        ),
                ),
                if (_mediaOn)
                  IconButton(
                    tooltip: _recording ? 'Send voice note' : 'Record voice note',
                    icon: Icon(_recording ? Icons.stop_circle_rounded : Icons.mic_none_rounded, color: _recording ? AppColors.rose : null),
                    onPressed: _sending ? null : _toggleRecording,
                  ),
                IconButton(
                  tooltip: 'Send',
                  icon: _sending ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.send_rounded),
                  onPressed: _sending || _recording ? null : _sendText,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Opens (creating if needed) the direct chat with a doctor.
Future<void> openDirectChat(BuildContext context, String doctorId, String name) async {
  final messenger = ScaffoldMessenger.of(context);
  final router = GoRouter.of(context);
  try {
    final chat = await ChannelRepository.startDirect(doctorId);
    unawaited(router.push('/channel', extra: {...chat.toMap(), 'name': name}));
  } on FirebaseFunctionsException catch (e) {
    messenger.showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(e.message ?? 'Could not open the chat.')));
  } catch (_) {
    messenger.showSnackBar(const SnackBar(backgroundColor: AppColors.rose, content: Text('Could not open the chat. Check your connection.')));
  }
}
