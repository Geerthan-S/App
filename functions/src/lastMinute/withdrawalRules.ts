/** Pure rules behind last-minute withdrawals: the approval threshold and the repost check. */

import type { WithdrawalPolicy } from '../shared/businessConfig';

const DAY_MS = 86400000;
/** A similar duty published this soon after a withdrawal looks like a repost. */
export const REPOST_WINDOW_MS = 48 * 3600000;

/** Withdrawal times still inside the rolling window, oldest first. */
export const recentWithdrawals = (timestamps: unknown, policy: WithdrawalPolicy, nowMs = Date.now()): string[] =>
  (Array.isArray(timestamps) ? timestamps : [])
    .filter((t): t is string => typeof t === 'string' && nowMs - new Date(t).getTime() < policy.approvalThreshold.windowDays * DAY_MS)
    .sort();

export const needsApproval = (timestamps: unknown, policy: WithdrawalPolicy, nowMs = Date.now()): boolean =>
  recentWithdrawals(timestamps, policy, nowMs).length >= policy.approvalThreshold.count;

export interface RepostCandidate {
  dutyId: string;
  specialtyName: string;
  startAt: string;
  endAt: string;
  publishedAtMs: number | null;
}

const overlaps = (a: { startAt: string; endAt: string }, b: { startAt: string; endAt: string }): boolean =>
  new Date(a.startAt).getTime() < new Date(b.endAt).getTime() && new Date(b.startAt).getTime() < new Date(a.endAt).getTime();

/** The first other duty with the same specialty and an overlapping time published within 48 h of the withdrawal. */
export const findRepost = (
  withdrawn: { dutyId: string; specialtyName: string; startAt: string; endAt: string; withdrawnAtMs: number },
  candidates: RepostCandidate[]
): RepostCandidate | null =>
  candidates.find(c =>
    c.dutyId !== withdrawn.dutyId &&
    c.publishedAtMs !== null &&
    c.publishedAtMs >= withdrawn.withdrawnAtMs &&
    c.publishedAtMs <= withdrawn.withdrawnAtMs + REPOST_WINDOW_MS &&
    c.specialtyName.trim().toLowerCase() === withdrawn.specialtyName.trim().toLowerCase() &&
    overlaps(c, withdrawn)
  ) ?? null;
