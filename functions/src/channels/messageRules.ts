/** Pure helpers shared by channel messages and direct messages. */

import { keywordsOf } from './channelRules';

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
export type Reaction = typeof REACTIONS[number];

export const MESSAGE_TYPES = ['text', 'voice', 'image', 'document'] as const;
export type MessageType = typeof MESSAGE_TYPES[number];

/** Sorted, so both doctors resolve to the same thread. */
export const directThreadId = (a: string, b: string): string => [a, b].sort().join('_');

export const MAX_PINS = 3;
const MAX_KEYWORDS = 40;
const MAX_QUERY_WORDS = 10;

export const messageKeywords = (text: string): string[] => keywordsOf(text).slice(0, MAX_KEYWORDS);
export const searchWords = (query: string): string[] => keywordsOf(query).slice(0, MAX_QUERY_WORDS);

/** One line for lists, replies and notifications. */
export const previewOf = (message: { type?: unknown; text?: unknown; media?: { fileName?: unknown } | null; deleted?: unknown }, max = 120): string => {
  if (message.deleted === true) return 'Message removed';
  const text = String(message.text ?? '').trim();
  const cut = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  switch (message.type) {
    case 'voice': return '🎤 Voice note';
    case 'image': return cut ? `🖼 ${cut}` : '🖼 Image';
    case 'document': return `📄 ${message.media?.fileName ?? 'Document'}`;
    default: return cut;
  }
};

/** The reactions map after `uid` picks `emoji` (or removes theirs with null). One per person. */
export const applyReaction = (
  reactions: Record<string, string[]> | undefined, uid: string, emoji: Reaction | null
): Record<string, string[]> => {
  const next: Record<string, string[]> = {};
  for (const [key, uids] of Object.entries(reactions ?? {})) {
    const others = uids.filter(u => u !== uid);
    if (others.length) next[key] = others;
  }
  if (emoji) next[emoji] = [...(next[emoji] ?? []), uid];
  return next;
};

export const withinDeleteWindow = (createdAtMs: number | null, minutes: number, nowMs = Date.now()): boolean =>
  createdAtMs !== null && nowMs - createdAtMs <= minutes * 60000;

/** A file name safe to show and to use as a download name. */
export const safeFileName = (name: unknown): string => {
  const base = String(name ?? '').split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return base || 'Document.pdf';
};

export const isMutedNow = (mutedUntil: unknown, nowMs = Date.now()): boolean =>
  typeof mutedUntil === 'string' && new Date(mutedUntil).getTime() > nowMs;
