/**
 * SMS to a doctor's emergency contacts.
 *
 * BLOCKED_EXTERNAL: no provider is connected. In India, transactional SMS needs
 * a DLT-registered sender (entity, header and message template approved by an
 * operator) and a contract with an SMS gateway. Until then the `none` provider
 * records that nothing was sent; it never pretends otherwise.
 */

import type { SosPolicy } from '../shared/businessConfig';

export interface SmsMessage { to: string; text: string }

export interface SmsResult {
  sent: boolean;
  reason?: string;
  providerMessageId?: string;
}

export interface SmsProvider {
  send(message: SmsMessage): Promise<SmsResult>;
}

export const SMS_NOT_CONFIGURED = 'SMS_PROVIDER_NOT_CONFIGURED';

const noneProvider: SmsProvider = {
  send: async () => ({ sent: false, reason: SMS_NOT_CONFIGURED }),
};

const PROVIDERS: Record<SosPolicy['smsProvider'], SmsProvider> = { none: noneProvider };

export const smsProviderFor = (policy: SosPolicy): SmsProvider => PROVIDERS[policy.smsProvider];

/** Sends to each contact on its own, so one failure never stops the rest. */
export const sendToContacts = async (
  provider: SmsProvider, contacts: { name: string; phone: string }[], text: string
): Promise<{ name: string; phoneLast4: string; sent: boolean; reason: string | null; atIso: string }[]> =>
  Promise.all(contacts.map(async contact => {
    let result: SmsResult;
    try {
      result = await provider.send({ to: contact.phone, text });
    } catch (error) {
      console.error('SOS SMS failed', { error });
      result = { sent: false, reason: 'SMS_SEND_FAILED' };
    }
    return { name: contact.name, phoneLast4: contact.phone.slice(-4), sent: result.sent, reason: result.reason ?? null, atIso: new Date().toISOString() };
  }));
