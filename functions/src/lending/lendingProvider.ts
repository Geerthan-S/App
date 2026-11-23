/**
 * The interface a regulated lender (bank or NBFC) is integrated behind.
 *
 * BLOCKED_EXTERNAL: no partner is connected. HealthForce may only act as a
 * Lending Service Provider: the lender decides, lends and collects, and money
 * moves only between the lender and bank accounts, never through HealthForce.
 * The `none` provider refuses every call. See docs/business/lending.md.
 */

import { DomainError } from '../shared/errors';
import type { LendingPolicy } from '../shared/businessConfig';

export type LendingModel = LendingPolicy['model'];

export interface FinancingParty { organizationId: string; borrowerUid: string; payeeDoctorId: string }

export interface FinancingTerms extends FinancingParty {
  assignmentId: string;
  model: LendingModel;
  amountPaise: number;
  shiftStartAt: string;
  shiftEndAt: string;
}

/** The lender's Key Fact Statement, shown as received. HealthForce never computes or edits it. */
export interface KeyFactStatement {
  documentUrl: string;
  aprPercent: number;
  totalPayablePaise: number;
  repaymentDueIso: string;
  /** The borrower may exit without penalty until then. */
  coolingOffUntilIso: string;
  lines: { label: string; value: string }[];
}

/** What proves the work was done: the recorded check-in and check-out. */
export interface AttendanceProof {
  assignmentId: string;
  checkInAtIso: string | null;
  checkInDistanceMeters: number | null;
  checkOutAtIso: string | null;
  checkOutDistanceMeters: number | null;
  discrepancies: string[];
  completedAtIso: string;
}

export interface LendingProvider {
  checkEligibility(terms: FinancingTerms): Promise<{ eligible: boolean; reason?: string }>;
  createApplication(terms: FinancingTerms): Promise<{ lenderRef: string }>;
  getKfs(lenderRef: string): Promise<KeyFactStatement>;
  acceptOffer(lenderRef: string, consents: { code: string; atIso: string }[]): Promise<void>;
  notifyWorkCompleted(lenderRef: string | null, proof: AttendanceProof): Promise<void>;
  getStatus(lenderRef: string): Promise<{ status: 'disbursed_by_lender' | 'repaid' | 'defaulted' | 'pending' }>;
}

export const LENDING_NOT_CONFIGURED = 'LENDING_NOT_CONFIGURED';

const refuse = (): never => {
  throw new DomainError(LENDING_NOT_CONFIGURED, 'Instant payout is not available yet: no lending partner is connected', 'lending_none');
};

const noneProvider: LendingProvider = {
  checkEligibility: async () => refuse(),
  createApplication: async () => refuse(),
  getKfs: async () => refuse(),
  acceptOffer: async () => refuse(),
  notifyWorkCompleted: async () => refuse(),
  getStatus: async () => refuse(),
};

const PROVIDERS: Record<LendingPolicy['provider'], LendingProvider> = { none: noneProvider };

let override: LendingProvider | null = null;
/** Tests exercise the platform side against a stand-in; production has no other way to set this. */
export const setLendingProviderForTests = (provider: LendingProvider | null): void => { override = provider; };

export const lendingProviderFor = (policy: LendingPolicy): LendingProvider => override ?? PROVIDERS[policy.provider];
export const isLendingConfigured = (policy: LendingPolicy): boolean => override !== null || policy.provider !== 'none';
