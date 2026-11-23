// A chat is a channel or a direct thread. Both hold the same message shape, so
// the same screen and widgets show either.

const chatReactions = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

class ChatRef {
  final String id;
  final bool isDirect;

  const ChatRef.channel(this.id) : isDirect = false;
  const ChatRef.direct(this.id) : isDirect = true;

  Map<String, String> toMap() => {isDirect ? 'threadId' : 'channelId': id};

  @override
  bool operator ==(Object other) => other is ChatRef && other.id == id && other.isDirect == isDirect;

  @override
  int get hashCode => Object.hash(id, isDirect);
}

class ChatSummary {
  final ChatRef ref;
  final String title;
  final String? preview;
  final int? lastMessageAtMs;
  final int unread;
  final String? mutedUntil;

  /// The other doctor in a direct thread.
  final String? otherUid;
  final bool isPrivate;
  final bool isClosed;
  final String? photoPath;

  const ChatSummary({
    required this.ref,
    required this.title,
    this.preview,
    this.lastMessageAtMs,
    this.unread = 0,
    this.mutedUntil,
    this.otherUid,
    this.isPrivate = false,
    this.isClosed = false,
    this.photoPath,
  });

  factory ChatSummary.channel(Map<String, dynamic> channel, Map<String, dynamic>? member, String me) => ChatSummary(
        ref: ChatRef.channel(channel['id'] as String),
        title: channel['name'] as String? ?? 'Channel',
        preview: channel['lastMessagePreview'] as String? ?? '${channel['memberCount'] ?? 0} members',
        lastMessageAtMs: (channel['lastMessageAtMs'] as num?)?.toInt(),
        unread: unreadCount(channel, member, me),
        mutedUntil: member?['mutedUntil'] as String?,
        isPrivate: channel['visibility'] == 'private',
        isClosed: channel['status'] == 'closed',
        photoPath: channel['photoPath'] as String?,
      );

  factory ChatSummary.direct(Map<String, dynamic> thread, Map<String, dynamic>? member, String me) {
    final other = List<String>.from(thread['participants'] as List? ?? const []).where((p) => p != me).firstOrNull;
    return ChatSummary(
      ref: ChatRef.direct(thread['id'] as String),
      title: (thread['names'] as Map?)?[other] as String? ?? 'Doctor',
      preview: thread['lastMessagePreview'] as String? ?? 'No messages yet',
      lastMessageAtMs: (thread['lastMessageAtMs'] as num?)?.toInt(),
      unread: unreadCount(thread, member, me),
      otherUid: other,
    );
  }
}

/// Messages since the member last read. A member from before read state was
/// stored counts one, so the chat still stands out.
int unreadCount(Map<String, dynamic> container, Map<String, dynamic>? member, String me) {
  final total = (container['messageCount'] as num? ?? 0).toInt();
  final lastAt = (container['lastMessageAtMs'] as num?)?.toInt();
  if (total == 0 || lastAt == null || container['lastSenderId'] == me) return 0;
  final readCount = (member?['lastReadCount'] as num?)?.toInt();
  if (readCount == null) {
    final readAt = (member?['lastReadAtMs'] as num?)?.toInt() ?? 0;
    return lastAt > readAt ? 1 : 0;
  }
  return total > readCount ? total - readCount : 0;
}

List<ChatSummary> sortChats(List<ChatSummary> chats) =>
    [...chats]..sort((a, b) => (b.lastMessageAtMs ?? 0).compareTo(a.lastMessageAtMs ?? 0));

/// True when the other doctor has read up to this message.
bool isReadBy(Map<String, dynamic> message, Map<String, dynamic>? member) {
  final sent = (message['createdAtMs'] as num?)?.toInt();
  final read = (member?['lastReadAtMs'] as num?)?.toInt();
  return sent != null && read != null && read >= sent;
}

/// Members other than the sender who have read up to this message.
int seenBy(Map<String, dynamic> message, List<Map<String, dynamic>> members) =>
    members.where((m) => m['uid'] != message['senderId'] && isReadBy(message, m)).length;

/// The emoji this user picked, if any.
String? myReaction(Map<String, dynamic> message, String? uid) {
  for (final entry in (message['reactions'] as Map? ?? const {}).entries) {
    if ((entry.value as List).contains(uid)) return entry.key as String;
  }
  return null;
}

/// Messages as this user sees them: without those they deleted for themselves.
List<Map<String, dynamic>> visibleMessages(List<Map<String, dynamic>> messages, String? uid) =>
    messages.where((m) => !(m['deletedFor'] as List? ?? const []).contains(uid)).toList();
