// Community channels, direct messages and the AI assistant. Members read
// messages live from Firestore; posting, joining and moderation go through
// Cloud Functions. Media is read with the signed-in user's permissions (no
// public links).

import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:uuid/uuid.dart';
import '../../../core/config/backend_config.dart';
import '../domain/chat_models.dart';

class ChannelRepository {
  static final _db = FirebaseFirestore.instance;

  static DocumentReference<Map<String, dynamic>> _doc(ChatRef chat) =>
      _db.collection(chat.isDirect ? 'directThreads' : 'channels').doc(chat.id);

  static Future<Map<String, dynamic>> _call(String name, [Map<String, dynamic> data = const {}]) async {
    final result = await BackendConfig.functions.httpsCallable(name).call<Map<String, dynamic>>(data);
    return Map<String, dynamic>.from(result.data);
  }

  static String? get uid => FirebaseAuth.instance.currentUser?.uid;

  /// Channels the user belongs to, by membership index, newest first.
  static Stream<List<String>> watchMyChannelIds() {
    final me = uid;
    if (me == null) return const Stream.empty();
    return _db
        .collection('channelMemberships')
        .where('uid', isEqualTo: me)
        .limit(200)
        .snapshots()
        .map((s) => s.docs.map((d) => d.data()['channelId'] as String).toList());
  }

  static Stream<Map<String, dynamic>?> watchChannel(String channelId) =>
      _db.collection('channels').doc(channelId).snapshots().map((d) => d.exists ? {'channelId': d.id, ...d.data()!} : null);

  /// The channel or thread itself.
  static Stream<Map<String, dynamic>?> watchChat(ChatRef chat) =>
      _doc(chat).snapshots().map((d) => d.exists ? {'id': d.id, ...d.data()!} : null);

  static Stream<Map<String, dynamic>?> watchMember(ChatRef chat, String memberUid) =>
      _doc(chat).collection('members').doc(memberUid).snapshots().map((d) => d.data());

  static Stream<Map<String, dynamic>?> watchMyMember(ChatRef chat) {
    final me = uid;
    return me == null ? const Stream.empty() : watchMember(chat, me);
  }

  static Future<List<Map<String, dynamic>>> members(ChatRef chat, {int limit = 300}) async =>
      (await _doc(chat).collection('members').limit(limit).get()).docs.map((d) => {'uid': d.id, ...d.data()}).toList();

  static Stream<List<Map<String, dynamic>>> watchMessages(ChatRef chat) => _doc(chat)
      .collection('messages')
      .orderBy('createdAt')
      .limitToLast(200)
      .snapshots()
      .map((s) => s.docs.map((d) => {'messageId': d.id, ...d.data()}).toList());

  static Future<Map<String, dynamic>?> message(ChatRef chat, String messageId) async {
    final d = await _doc(chat).collection('messages').doc(messageId).get();
    return d.exists ? {'messageId': d.id, ...d.data()!} : null;
  }

  /// My direct threads, newest first. A thread nobody wrote in yet sorts last.
  static Stream<List<Map<String, dynamic>>> watchMyThreads() {
    final me = uid;
    if (me == null) return const Stream.empty();
    return _db
        .collection('directThreads')
        .where('participants', arrayContains: me)
        .orderBy('lastMessageAtMs', descending: true)
        .limit(100)
        .snapshots()
        .map((s) => s.docs.map((d) => {'id': d.id, ...d.data()}).toList());
  }

  static Stream<Set<String>> watchMyBlocks() {
    final me = uid;
    if (me == null) return const Stream.empty();
    return _db.collection('userBlocks').doc(me).snapshots().map((d) => Set<String>.from(d.data()?['blocked'] as List? ?? const []));
  }

  static Stream<String?> watchMutedUntil(ChatRef chat) {
    final me = uid;
    if (me == null) return const Stream.empty();
    return chat.isDirect
        ? _db.collection('threadSettings').doc('${me}_${chat.id}').snapshots().map((d) => d.data()?['mutedUntil'] as String?)
        : watchMyMember(chat).map((m) => m?['mutedUntil'] as String?);
  }

  static Future<List<Map<String, dynamic>>> recommended({String search = ''}) async {
    final result = await _call('listRecommendedChannels', {if (search.isNotEmpty) 'search': search});
    return List<Map<String, dynamic>>.from((result['channels'] as List).map((e) => Map<String, dynamic>.from(e as Map)));
  }

  static Future<Map<String, dynamic>> create({
    required String name,
    String description = '',
    List<String> tags = const [],
    bool private = false,
  }) =>
      _call('createChannel', {'name': name, 'description': description, 'tags': tags, 'visibility': private ? 'private' : 'public'});

  static Future<void> join(String channelId) => _call('joinChannel', {'channelId': channelId});

  static Future<String> joinByCode(String code) async => (await _call('joinChannelByCode', {'inviteCode': code}))['channelId'] as String;

  static Future<void> leave(String channelId) => _call('leaveChannel', {'channelId': channelId});

  static Future<String?> inviteCode(String channelId) async => (await _call('getChannelInvite', {'channelId': channelId}))['inviteCode'] as String?;

  static Future<void> _send(ChatRef chat, Map<String, dynamic> data) =>
      _call(chat.isDirect ? 'sendDirectMessage' : 'sendChannelMessage', {...chat.toMap(), ...data});

  static Map<String, dynamic> _reply(String? messageId) => messageId == null
      ? const {}
      : {
          'replyTo': {'messageId': messageId},
        };

  static Future<void> sendText(ChatRef chat, String text, {String? replyToId}) =>
      _send(chat, {'type': 'text', 'text': text, ..._reply(replyToId)});

  /// Uploads into the sender's own folder, then posts the message.
  static Future<void> sendMedia(
    ChatRef chat, {
    required File file,
    required String type,
    int? durationSeconds,
    String caption = '',
    String? fileName,
    String? replyToId,
  }) async {
    final (ext, contentType) = switch (type) {
      'voice' => ('m4a', 'audio/mp4'),
      'document' => ('pdf', 'application/pdf'),
      _ => ('jpg', 'image/jpeg'),
    };
    final path = '${chat.isDirect ? 'directThreads' : 'channels'}/${chat.id}/${uid!}/${const Uuid().v4()}.$ext';
    await FirebaseStorage.instance.ref(path).putFile(file, SettableMetadata(contentType: contentType));
    await _send(chat, {
      'type': type,
      'text': caption,
      'mediaPath': path,
      if (durationSeconds != null) 'durationSeconds': durationSeconds,
      if (fileName != null) 'fileName': fileName,
      ..._reply(replyToId),
    });
  }

  static final Map<String, Uint8List> _mediaCache = {};

  static Future<Uint8List?> mediaBytes(String path) async {
    if (_mediaCache.containsKey(path)) return _mediaCache[path];
    final bytes = await FirebaseStorage.instance.ref(path).getData(11 * 1024 * 1024);
    if (bytes != null) _mediaCache[path] = bytes;
    return bytes;
  }

  static Future<void> deleteMessage(ChatRef chat, String messageId, {required bool forEveryone}) =>
      _call('deleteChannelMessage', {...chat.toMap(), 'messageId': messageId, 'forEveryone': forEveryone});

  static Future<void> report(ChatRef chat, String messageId, String reason, {String? details}) =>
      _call('reportChannelMessage', {...chat.toMap(), 'messageId': messageId, 'reason': reason, if (details != null) 'details': details});

  static Future<void> markRead(ChatRef chat) => _call('markChannelRead', chat.toMap());

  static Future<void> mute(ChatRef chat, DateTime? until) =>
      _call('muteChannel', {...chat.toMap(), 'mutedUntil': until?.toUtc().toIso8601String()});

  static Future<void> react(ChatRef chat, String messageId, String? emoji) =>
      _call('reactToMessage', {...chat.toMap(), 'messageId': messageId, 'emoji': emoji});

  static Future<void> forward(ChatRef source, String messageId, List<ChatRef> targets) => _call('forwardMessage', {
        'source': {...source.toMap(), 'messageId': messageId},
        'targets': targets.map((t) => t.toMap()).toList(),
      });

  static Future<List<Map<String, dynamic>>> search(ChatRef chat, String query) async {
    final result = await _call('searchChannelMessages', {...chat.toMap(), 'query': query});
    return List<Map<String, dynamic>>.from((result['messages'] as List).map((e) => Map<String, dynamic>.from(e as Map)));
  }

  static Future<void> pin(String channelId, String messageId, {required bool pinned}) =>
      _call('pinMessage', {'channelId': channelId, 'messageId': messageId, 'pinned': pinned});

  // ── Direct messages and blocks ────────────────────────────
  static Future<ChatRef> startDirect(String doctorId) async =>
      ChatRef.direct((await _call('startDirectThread', {'doctorId': doctorId}))['threadId'] as String);

  static Future<void> setBlocked(String userId, {required bool blocked}) => _call(blocked ? 'blockUser' : 'unblockUser', {'userId': userId});

  // ── Group admin ───────────────────────────────────────────
  static Future<void> setRole(String channelId, String memberUid, String role) =>
      _call('setMemberRole', {'channelId': channelId, 'memberUid': memberUid, 'role': role});

  static Future<void> addMember(String channelId, String doctorId) => _call('addChannelMember', {'channelId': channelId, 'doctorId': doctorId});

  static Future<void> removeMember(String channelId, String memberUid, {bool ban = false}) =>
      _call('removeChannelMember', {'channelId': channelId, 'memberUid': memberUid, 'ban': ban});

  static Future<void> updateChannel(String channelId, {String? name, String? description, List<String>? tags, File? photo}) async {
    String? photoPath;
    if (photo != null) {
      photoPath = 'channels/$channelId/meta/${const Uuid().v4()}.jpg';
      await FirebaseStorage.instance.ref(photoPath).putFile(photo, SettableMetadata(contentType: 'image/jpeg'));
    }
    await _call('updateChannel', {
      'channelId': channelId,
      if (name != null) 'name': name,
      if (description != null) 'description': description,
      if (tags != null) 'tags': tags,
      if (photoPath != null) 'photoPath': photoPath,
    });
  }

  // ── AI assistant ──────────────────────────────────────────
  static Stream<List<Map<String, dynamic>>> watchAiThread() {
    final me = uid;
    if (me == null) return const Stream.empty();
    return _db
        .collection('aiThreads')
        .doc(me)
        .collection('messages')
        .orderBy('createdAtMs')
        .limitToLast(100)
        .snapshots()
        .map((s) => s.docs.map((d) => d.data()).toList());
  }

  static Future<Map<String, dynamic>> aiStatus() => _call('getAssistantStatus');

  static Future<Map<String, dynamic>> ask(String question, {File? image, bool consent = false}) async {
    String? imagePath;
    if (image != null) {
      imagePath = 'ai/${uid!}/${const Uuid().v4()}.jpg';
      await FirebaseStorage.instance.ref(imagePath).putFile(image, SettableMetadata(contentType: 'image/jpeg'));
    }
    return _call('askAssistant', {
      'question': question,
      if (imagePath != null) 'imagePath': imagePath,
      if (imagePath != null) 'patientConsentConfirmed': consent,
    });
  }
}

/// Channels and direct messages in one list, newest first, kept live. Threads
/// with a blocked doctor are hidden.
class ChatListSource {
  final _out = StreamController<List<ChatSummary>>.broadcast();
  final _subs = <StreamSubscription<dynamic>>[];
  final _perChat = <String, List<StreamSubscription<dynamic>>>{};
  final _docs = <String, Map<String, dynamic>>{};
  final _members = <String, Map<String, dynamic>>{};
  Set<String> _channelIds = {};
  List<Map<String, dynamic>> _threads = const [];
  Set<String> _blocked = const {};
  bool _ready = false;

  Stream<List<ChatSummary>> get stream => _out.stream;

  /// The last list sent, for a listener that arrives later (e.g. back on the tab).
  List<ChatSummary>? latest;

  ChatListSource() {
    _subs
      ..add(ChannelRepository.watchMyChannelIds().listen((ids) {
        _channelIds = ids.toSet();
        _ready = true;
        _sync();
      }, onError: (_) {}))
      ..add(ChannelRepository.watchMyThreads().listen((threads) {
        _threads = threads;
        _sync();
      }, onError: (_) {}))
      ..add(ChannelRepository.watchMyBlocks().listen((blocked) {
        _blocked = blocked;
        _emit();
      }, onError: (_) {}));
  }

  void _watch(ChatRef chat) {
    if (_perChat.containsKey(chat.id)) return;
    _perChat[chat.id] = [
      if (!chat.isDirect)
        ChannelRepository.watchChat(chat).listen((d) {
          d == null ? _docs.remove(chat.id) : _docs[chat.id] = d;
          _emit();
        }, onError: (_) {}),
      ChannelRepository.watchMyMember(chat).listen((m) {
        m == null ? _members.remove(chat.id) : _members[chat.id] = m;
        _emit();
      }, onError: (_) {}),
    ];
  }

  void _sync() {
    final wanted = {..._channelIds, for (final t in _threads) t['id'] as String};
    for (final id in _perChat.keys.where((id) => !wanted.contains(id)).toList()) {
      for (final sub in _perChat.remove(id)!) {
        sub.cancel();
      }
      _docs.remove(id);
      _members.remove(id);
    }
    for (final id in _channelIds) {
      _watch(ChatRef.channel(id));
    }
    for (final t in _threads) {
      _watch(ChatRef.direct(t['id'] as String));
    }
    _emit();
  }

  void _emit() {
    final me = ChannelRepository.uid;
    if (!_ready || me == null || _out.isClosed) return;
    latest = sortChats([
      for (final id in _channelIds)
        if (_docs[id] != null) ChatSummary.channel(_docs[id]!, _members[id], me),
      for (final t in _threads) ChatSummary.direct(t, _members[t['id']], me),
    ].where((c) => c.otherUid == null || !_blocked.contains(c.otherUid)).toList());
    _out.add(latest!);
  }

  void dispose() {
    for (final sub in [..._subs, ..._perChat.values.expand((l) => l)]) {
      sub.cancel();
    }
    _out.close();
  }
}
