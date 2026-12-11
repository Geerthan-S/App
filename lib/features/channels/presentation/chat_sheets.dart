// Sheets used by a chat: forward picker, search, mute, members, edit channel,
// and the pinned-messages bar.

import 'dart:async';
import 'dart:io';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../../../core/design_system/app_buttons.dart';
import '../../../core/design_system/app_colors.dart';
import '../../../core/design_system/app_spacing.dart';
import '../../../core/design_system/app_typography.dart';
import '../../../core/widgets/ui_kit.dart';
import '../../business/data/business_repository.dart';
import '../data/channel_repository.dart';
import '../domain/chat_models.dart';
import 'channel_screen.dart' show openDirectChat;

Future<T?> _sheet<T>(BuildContext context, Widget child) => showModalBottomSheet<T>(
      useRootNavigator: true,
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(AppSpacing.gutter, 0, AppSpacing.gutter, MediaQuery.of(ctx).viewInsets.bottom + AppSpacing.md),
        child: child,
      ),
    );

void _error(BuildContext context, Object e, String fallback) {
  final message = e is FirebaseFunctionsException ? e.message ?? fallback : fallback;
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(backgroundColor: AppColors.rose, content: Text(message)));
}

class ChatAvatar extends StatelessWidget {
  final ChatSummary chat;

  const ChatAvatar({super.key, required this.chat});

  @override
  Widget build(BuildContext context) {
    final fallback = chat.ref.isDirect
        ? InitialsAvatar(name: chat.title, size: 40)
        : CircleAvatar(
            radius: 20,
            backgroundColor: context.appColors.surfaceElevated,
            child: Icon(chat.isPrivate ? Icons.lock_outline_rounded : Icons.tag_rounded, size: 20, color: context.appColors.textSecondary),
          );
    if (chat.photoPath == null) return fallback;
    return FutureBuilder(
      future: ChannelRepository.mediaBytes(chat.photoPath!),
      builder: (context, snap) => snap.data == null ? fallback : CircleAvatar(radius: 20, backgroundImage: MemoryImage(snap.data!)),
    );
  }
}

/// Picks up to the allowed number of chats to forward to.
class ForwardSheet extends StatefulWidget {
  const ForwardSheet({super.key});

  static Future<List<ChatRef>?> show(BuildContext context) => _sheet<List<ChatRef>>(context, const ForwardSheet());

  @override
  State<ForwardSheet> createState() => _ForwardSheetState();
}

class _ForwardSheetState extends State<ForwardSheet> {
  final _source = ChatListSource();
  final _selected = <ChatRef>{};
  int _max = 5;

  @override
  void initState() {
    super.initState();
    BusinessFeatures.load().then((f) {
      if (mounted) setState(() => _max = ((f['channels'] as Map?)?['maxForwardTargets'] as num? ?? 5).toInt());
    });
  }

  @override
  void dispose() {
    _source.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.7,
      child: Column(
        children: [
          SheetHeader(title: 'Forward to', subtitle: 'Up to $_max chats', onClose: () => Navigator.pop(context)),
          Expanded(
            child: StreamBuilder<List<ChatSummary>>(
              stream: _source.stream,
              initialData: _source.latest,
              builder: (context, snap) {
                if (!snap.hasData) return const Center(child: CircularProgressIndicator());
                return ListView(children: [
                  for (final c in snap.data!.where((c) => !c.isClosed))
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      secondary: ChatAvatar(chat: c),
                      title: Text(c.title),
                      value: _selected.contains(c.ref),
                      onChanged: !_selected.contains(c.ref) && _selected.length >= _max
                          ? null
                          : (on) => setState(() => on == true ? _selected.add(c.ref) : _selected.remove(c.ref)),
                    ),
                ]);
              },
            ),
          ),
          AppButton(label: 'Forward', onPressed: _selected.isEmpty ? null : () => Navigator.pop(context, _selected.toList())),
        ],
      ),
    );
  }
}

class SearchMessagesSheet extends StatefulWidget {
  final ChatRef chat;

  const SearchMessagesSheet({super.key, required this.chat});

  static Future<void> show(BuildContext context, ChatRef chat) => _sheet<void>(context, SearchMessagesSheet(chat: chat));

  @override
  State<SearchMessagesSheet> createState() => _SearchMessagesSheetState();
}

class _SearchMessagesSheetState extends State<SearchMessagesSheet> {
  final _query = TextEditingController();
  Future<List<Map<String, dynamic>>>? _results;

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.75,
      child: Column(
        children: [
          SheetHeader(title: 'Search messages', subtitle: 'Whole words of three letters or more', onClose: () => Navigator.pop(context)),
          TextField(
            controller: _query,
            autofocus: true,
            textInputAction: TextInputAction.search,
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Words in the message'),
            onSubmitted: (q) {
              if (q.trim().length >= 2) setState(() { _results = ChannelRepository.search(widget.chat, q.trim()); });
            },
          ),
          const SizedBox(height: AppSpacing.sm),
          Expanded(
            child: _results == null
                ? const SizedBox.shrink()
                : FutureBuilder<List<Map<String, dynamic>>>(
                    future: _results,
                    builder: (context, snap) {
                      if (snap.connectionState == ConnectionState.waiting) return const Center(child: CircularProgressIndicator());
                      if (snap.hasError) return Text('Could not search. Try again.', style: AppTypography.bodyMedium(AppColors.rose));
                      final list = snap.data ?? const [];
                      if (list.isEmpty) return Text('Nothing found.', style: AppTypography.bodyMedium(colors.textMuted));
                      return ListView(children: [
                        for (final m in list)
                          ListTile(
                            contentPadding: EdgeInsets.zero,
                            title: Text(m['text'] as String? ?? ''),
                            subtitle: Text([
                              m['senderName'] as String? ?? '',
                              if (m['createdAtMs'] is num) formatDayTime(DateTime.fromMillisecondsSinceEpoch((m['createdAtMs'] as num).toInt())),
                            ].join(' · ')),
                          ),
                      ]);
                    },
                  ),
          ),
        ],
      ),
    );
  }
}

/// Mute for 8 hours, a week, or until turned back on.
Future<void> showMuteSheet(BuildContext context, ChatRef chat) async {
  final choice = await _sheet<Duration>(
    context,
    StreamBuilder<String?>(
      stream: ChannelRepository.watchMutedUntil(chat),
      builder: (ctx, snap) {
        final until = DateTime.tryParse(snap.data ?? '')?.toLocal();
        final muted = until != null && until.isAfter(DateTime.now());
        return Column(mainAxisSize: MainAxisSize.min, children: [
          SheetHeader(title: 'Mute notifications', subtitle: muted ? 'Muted until ${formatDayTime(until)}' : null, onClose: () => Navigator.pop(ctx)),
          ListTile(title: const Text('8 hours'), onTap: () => Navigator.pop(ctx, const Duration(hours: 8))),
          ListTile(title: const Text('1 week'), onTap: () => Navigator.pop(ctx, const Duration(days: 7))),
          ListTile(title: const Text('Until I turn it back on'), onTap: () => Navigator.pop(ctx, const Duration(days: 36500))),
          if (muted) ListTile(title: const Text('Unmute'), onTap: () => Navigator.pop(ctx, Duration.zero)),
        ]);
      },
    ),
  );
  if (choice == null || !context.mounted) return;
  try {
    await ChannelRepository.mute(chat, choice == Duration.zero ? null : DateTime.now().add(choice));
  } catch (e) {
    if (context.mounted) _error(context, e, 'Could not change notifications.');
  }
}

class MembersSheet extends StatefulWidget {
  final String channelId;
  final String myRole;

  const MembersSheet({super.key, required this.channelId, required this.myRole});

  static Future<void> show(BuildContext context, {required String channelId, required String myRole}) =>
      _sheet<void>(context, MembersSheet(channelId: channelId, myRole: myRole));

  @override
  State<MembersSheet> createState() => _MembersSheetState();
}

class _MembersSheetState extends State<MembersSheet> {
  late Future<List<Map<String, dynamic>>> _members = _load();

  bool get _canModerate => widget.myRole == 'owner' || widget.myRole == 'moderator';

  Future<List<Map<String, dynamic>>> _load() async {
    const order = {'owner': 0, 'moderator': 1};
    final members = await ChannelRepository.members(ChatRef.channel(widget.channelId));
    members.sort((a, b) {
      final byRole = (order[a['role']] ?? 2).compareTo(order[b['role']] ?? 2);
      return byRole != 0 ? byRole : (a['displayName'] as String? ?? '').compareTo(b['displayName'] as String? ?? '');
    });
    return members;
  }

  Future<void> _run(Future<void> Function() action, String failure) async {
    try {
      await action();
      if (mounted) setState(() { _members = _load(); });
    } catch (e) {
      if (mounted) _error(context, e, failure);
    }
  }

  Future<void> _add() async {
    final doctorId = await _sheet<String>(context, const _DirectPicker());
    if (doctorId != null) await _run(() => ChannelRepository.addMember(widget.channelId, doctorId), 'Could not add this doctor.');
  }

  Future<void> _action(String action, Map<String, dynamic> m) async {
    final uid = m['uid'] as String;
    switch (action) {
      case 'message':
        Navigator.pop(context);
        await openDirectChat(context, uid, m['displayName'] as String? ?? 'Doctor');
      case 'promote':
        await _run(() => ChannelRepository.setRole(widget.channelId, uid, 'moderator'), 'Could not change the role.');
      case 'demote':
        await _run(() => ChannelRepository.setRole(widget.channelId, uid, 'member'), 'Could not change the role.');
      case 'remove':
        await _run(() => ChannelRepository.removeMember(widget.channelId, uid), 'Could not remove this member.');
    }
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.75,
      child: Column(
        children: [
          SheetHeader(title: 'Members', onClose: () => Navigator.pop(context)),
          if (_canModerate)
            AppSecondaryButton(label: 'Add a doctor you chat with', icon: Icons.person_add_alt_rounded, onPressed: _add),
          Expanded(
            child: FutureBuilder<List<Map<String, dynamic>>>(
              future: _members,
              builder: (context, snap) {
                if (!snap.hasData) return const Center(child: CircularProgressIndicator());
                return ListView(children: [
                  for (final m in snap.data!)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: InitialsAvatar(name: m['displayName'] as String? ?? 'Doctor', size: 40),
                      title: Text(m['displayName'] as String? ?? 'Doctor'),
                      subtitle: switch (m['role']) { 'owner' => const Text('Owner'), 'moderator' => const Text('Moderator'), _ => null },
                      trailing: m['uid'] == ChannelRepository.uid
                          ? null
                          : PopupMenuButton<String>(
                              onSelected: (a) => _action(a, m),
                              itemBuilder: (_) => [
                                const PopupMenuItem(value: 'message', child: Text('Message privately')),
                                if (widget.myRole == 'owner' && m['role'] == 'member') const PopupMenuItem(value: 'promote', child: Text('Make moderator')),
                                if (widget.myRole == 'owner' && m['role'] == 'moderator') const PopupMenuItem(value: 'demote', child: Text('Remove as moderator')),
                                if (_canModerate && m['role'] != 'owner') const PopupMenuItem(value: 'remove', child: Text('Remove from channel')),
                              ],
                            ),
                    ),
                ]);
              },
            ),
          ),
        ],
      ),
    );
  }
}

/// Picks a doctor from the caller's direct chats.
class _DirectPicker extends StatefulWidget {
  const _DirectPicker();

  @override
  State<_DirectPicker> createState() => _DirectPickerState();
}

class _DirectPickerState extends State<_DirectPicker> {
  final _source = ChatListSource();

  @override
  void dispose() {
    _source.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.6,
      child: Column(
        children: [
          SheetHeader(title: 'Add a doctor', subtitle: 'Doctors you have a direct chat with', onClose: () => Navigator.pop(context)),
          Expanded(
            child: StreamBuilder<List<ChatSummary>>(
              stream: _source.stream,
              initialData: _source.latest,
              builder: (context, snap) {
                if (!snap.hasData) return const Center(child: CircularProgressIndicator());
                final direct = snap.data!.where((c) => c.ref.isDirect && c.otherUid != null).toList();
                if (direct.isEmpty) return const Text('Start a direct chat first.');
                return ListView(children: [
                  for (final c in direct)
                    ListTile(contentPadding: EdgeInsets.zero, leading: ChatAvatar(chat: c), title: Text(c.title), onTap: () => Navigator.pop(context, c.otherUid)),
                ]);
              },
            ),
          ),
        ],
      ),
    );
  }
}

class EditChannelSheet extends StatefulWidget {
  final String channelId;
  final Map<String, dynamic> channel;

  const EditChannelSheet({super.key, required this.channelId, required this.channel});

  static Future<void> show(BuildContext context, {required String channelId, required Map<String, dynamic> channel}) =>
      _sheet<void>(context, EditChannelSheet(channelId: channelId, channel: channel));

  @override
  State<EditChannelSheet> createState() => _EditChannelSheetState();
}

class _EditChannelSheetState extends State<EditChannelSheet> {
  late final _name = TextEditingController(text: widget.channel['name'] as String?);
  late final _description = TextEditingController(text: widget.channel['description'] as String?);
  late final _tags = TextEditingController(text: List<String>.from(widget.channel['tags'] as List? ?? const []).join(', '));
  File? _photo;
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    _tags.dispose();
    super.dispose();
  }

  Future<void> _pickPhoto() async {
    final picked = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 80, maxWidth: 800);
    if (picked != null && mounted) setState(() => _photo = File(picked.path));
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await ChannelRepository.updateChannel(
        widget.channelId,
        name: _name.text.trim(),
        description: _description.text.trim(),
        tags: _tags.text.split(',').map((t) => t.trim()).where((t) => t.isNotEmpty).toList(),
        photo: _photo,
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) _error(context, e, 'Could not save the channel.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SheetHeader(title: 'Edit channel', onClose: () => Navigator.pop(context)),
          TextField(controller: _name, maxLength: 60, decoration: const InputDecoration(labelText: 'Channel name')),
          TextField(controller: _description, maxLength: 300, decoration: const InputDecoration(labelText: 'What is it about?')),
          TextField(controller: _tags, decoration: const InputDecoration(labelText: 'Tags, comma separated')),
          const SizedBox(height: AppSpacing.sm),
          AppSecondaryButton(label: _photo == null ? 'Choose a photo' : 'Photo chosen · change', icon: Icons.image_rounded, onPressed: _pickPhoto),
          const SizedBox(height: AppSpacing.md),
          AppButton(label: 'Save', isLoading: _busy, onPressed: _busy ? null : _save),
        ],
      ),
    );
  }
}

/// The pinned messages of a channel, one line each.
class PinnedBar extends StatelessWidget {
  final ChatRef chat;
  final List<String> messageIds;

  const PinnedBar({super.key, required this.chat, required this.messageIds});

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return Container(
      width: double.infinity,
      color: colors.surface,
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md, vertical: AppSpacing.xs),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final id in messageIds)
            FutureBuilder<Map<String, dynamic>?>(
              key: ValueKey(id),
              future: ChannelRepository.message(chat, id),
              builder: (context, snap) {
                final m = snap.data;
                if (m == null || m['deleted'] == true) return const SizedBox.shrink();
                final text = m['text'] as String? ?? '';
                return Row(children: [
                  Icon(Icons.push_pin_rounded, size: 14, color: colors.textMuted),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text('${m['senderName']}: ${text.isEmpty ? 'Attachment' : text}',
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.bodySmall(colors.textSecondary)),
                  ),
                ]);
              },
            ),
        ],
      ),
    );
  }
}

/// People this user blocked, with unblock.
class BlockedSheet extends StatelessWidget {
  const BlockedSheet({super.key});

  static Future<void> show(BuildContext context) => _sheet<void>(context, const BlockedSheet());

  @override
  Widget build(BuildContext context) {
    final colors = context.appColors;
    return StreamBuilder<Set<String>>(
      stream: ChannelRepository.watchMyBlocks(),
      builder: (context, blockSnap) => StreamBuilder<List<Map<String, dynamic>>>(
        stream: ChannelRepository.watchMyThreads(),
        builder: (context, threadSnap) {
          final names = <String, String>{
            for (final t in threadSnap.data ?? const <Map<String, dynamic>>[])
              for (final e in (t['names'] as Map? ?? const {}).entries) e.key as String: e.value as String? ?? 'Doctor',
          };
          final blocked = (blockSnap.data ?? const <String>{}).toList();
          return Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SheetHeader(title: 'Blocked', onClose: () => Navigator.pop(context)),
              if (blocked.isEmpty) Text('You have not blocked anyone.', style: AppTypography.bodyMedium(colors.textMuted)),
              for (final uid in blocked)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(names[uid] ?? 'Doctor'),
                  trailing: TextButton(
                    onPressed: () async {
                      try {
                        await ChannelRepository.setBlocked(uid, blocked: false);
                      } catch (e) {
                        if (context.mounted) _error(context, e, 'Could not unblock.');
                      }
                    },
                    child: const Text('Unblock'),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
