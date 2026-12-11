/** Reviews: question scores, a reason for 1–3 stars, one review per side, running stats. */
import { adminDb, call, clearFirestore, CONSENT, describeWithEmulator, expectDomainError } from './helpers/emulator';
import { submitFeedback } from '../src/feedback/feedbackFunctions';

jest.setTimeout(60_000);
const db = () => adminDb();
const ORG_ANSWERS = { paymentOnTime: 4, professionalism: 5, dutyAsDescribed: 4 };
const DOC_ANSWERS = { punctuality: 5, professionalism: 5, clinicalWork: 4 };

describeWithEmulator('reviews', () => {
  beforeAll(() => { adminDb(); });
  beforeEach(async () => {
    await clearFirestore();
    for (const uid of ['doc1', 'staff1', 'staff2']) await db().doc(`users/${uid}`).set(CONSENT, { merge: true });
    await db().doc('doctors/doc1').set({ fullName: 'Dr Asha' });
    await db().doc('organizations/o1').set({ displayName: 'City Care' });
    for (const uid of ['staff1', 'staff2']) {
      await db().doc(`organizations/o1/members/${uid}`).set({ status: 'active', role: 'owner', uid });
    }
    await db().doc('assignments/a1').set({ organizationId: 'o1', doctorId: 'doc1', status: 'completed' });
  });
  const review = (rating: number, extra: Record<string, unknown> = {}, assignmentId = 'a1') => call(submitFeedback, 'doc1', {
    targetId: 'o1', targetType: 'organization', assignmentId, rating, answers: ORG_ANSWERS, ...extra,
  });

  test('a low rating without a reason, or with an unknown one, is refused', async () => {
    await expectDomainError(review(2), 'VALIDATION_FAILED');
    await expectDomainError(review(3, { lowRatingReason: 'whatever' }), 'VALIDATION_FAILED');
  });

  test('every question needs a 1-5 answer and no extra keys', async () => {
    await expectDomainError(review(5, { answers: { paymentOnTime: 4 } }), 'VALIDATION_FAILED');
    await expectDomainError(review(5, { answers: { ...ORG_ANSWERS, paymentOnTime: 6 } }), 'VALIDATION_FAILED');
    await expectDomainError(review(5, { answers: { ...ORG_ANSWERS, extra: 3 } }), 'VALIDATION_FAILED');
  });

  test('saved with answers and reason; comment optional; stats kept per target', async () => {
    await review(2, { lowRatingReason: 'payment_delayed' });
    const saved = (await db().doc('feedback/a1_organization').get()).data();
    expect(saved).toMatchObject({ rating: 2, lowRatingReason: 'payment_delayed', answers: ORG_ANSWERS, comment: '' });

    await db().doc('assignments/a2').set({ organizationId: 'o1', doctorId: 'doc1', status: 'completed' });
    await review(5, { comment: 'great' }, 'a2');
    expect((await db().doc('feedback/a2_organization').get()).data()?.lowRatingReason).toBeUndefined();
    expect((await db().doc('ratingStats/o1').get()).data()).toMatchObject({ count: 2, sum: 7, average: 3.5 });
  });

  test('two staff of one hospital cannot both review the same doctor for one duty', async () => {
    const byStaff = (uid: string) => call(submitFeedback, uid, {
      targetId: 'doc1', targetType: 'doctor', assignmentId: 'a1', rating: 5, answers: DOC_ANSWERS,
    });
    await byStaff('staff1');
    await expectDomainError(byStaff('staff2'), 'APPLICATION_ALREADY_EXISTS');
  });
});

describeWithEmulator('poster rating on duties', () => {
  beforeEach(async () => { await clearFirestore(); });
  test('open duties get the poster average; closed ones are left alone', async () => {
    const { syncPosterRating } = await import('../src/feedback/feedbackFunctions');
    await db().doc('duties/p1').set({ organizationId: 'o1', status: 'published' });
    await db().doc('duties/p2').set({ organizationId: 'o1', status: 'completed' });
    expect(await syncPosterRating('o1', 4.2)).toBe(1);
    expect((await db().doc('duties/p1').get()).data()!.posterRating).toBe(4.2);
    expect((await db().doc('duties/p2').get()).data()!.posterRating).toBeUndefined();
  });
});
