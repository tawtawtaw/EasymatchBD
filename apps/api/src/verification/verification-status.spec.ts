import {
  IdentityDocumentKind,
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfileCreationMode,
  ProfilePhotoType,
} from '@prisma/client';
import {
  isEligibleForVerificationQueue,
  isNidIncompleteForReview,
  isProfileFullyVerified,
  isVerificationPackageComplete,
} from './verification-status';

function baseProfile(
  overrides: Partial<Parameters<typeof isVerificationPackageComplete>[0]> = {},
) {
  return {
    creationMode: ProfileCreationMode.self,
    nidVerifiedAt: null,
    creatorNidVerifiedAt: null,
    profileBiodataReviewStatus: MediaReviewStatus.pending,
    identityDocumentKind: IdentityDocumentKind.nid,
    verificationSubmittedAt: new Date('2026-01-02T00:00:00.000Z'),
    photos: [
      {
        type: ProfilePhotoType.primary,
        status: MediaReviewStatus.pending,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    nidDocuments: [
      {
        side: NidDocumentSide.front,
        status: MediaReviewStatus.pending,
        subject: NidDocumentSubject.member,
        submittedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        side: NidDocumentSide.back,
        status: MediaReviewStatus.pending,
        subject: NidDocumentSubject.member,
        submittedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    user: null,
    ...overrides,
  };
}

describe('isVerificationPackageComplete', () => {
  it('accepts a fully submitted self package', () => {
    expect(isVerificationPackageComplete(baseProfile())).toBe(true);
  });

  it('rejects missing primary photo', () => {
    expect(
      isVerificationPackageComplete(
        baseProfile({
          photos: [],
        }),
      ),
    ).toBe(false);
  });

  it('rejects missing NID back for non-passport', () => {
    expect(
      isVerificationPackageComplete(
        baseProfile({
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('accepts passport with front only', () => {
    expect(
      isVerificationPackageComplete(
        baseProfile({
          identityDocumentKind: IdentityDocumentKind.passport,
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('requires creator ID for on-behalf profiles', () => {
    expect(
      isVerificationPackageComplete(
        baseProfile({
          creationMode: ProfileCreationMode.on_behalf,
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(false);

    expect(
      isVerificationPackageComplete(
        baseProfile({
          creationMode: ProfileCreationMode.on_behalf,
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.creator,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.creator,
            },
          ],
        }),
      ),
    ).toBe(true);
  });
});

describe('isEligibleForVerificationQueue', () => {
  it('excludes incomplete drafts even with pending photo', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          nidDocuments: [],
          profileBiodataReviewStatus: null,
        }),
      ),
    ).toBe(false);
  });

  it('excludes complete media package that was never submitted', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: null,
          verificationSubmittedAt: null,
        }),
      ),
    ).toBe(false);
  });

  it('includes complete package with biodata pending', () => {
    expect(isEligibleForVerificationQueue(baseProfile())).toBe(true);
  });

  it('includes a submitted profile when only replacement photos are pending', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          nidVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.pending,
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
              type: ProfilePhotoType.gallery,
              status: MediaReviewStatus.pending,
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('excludes a reuploaded NID until the member resubmits', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-03T00:00:00.000Z'),
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.pending,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-03T00:00:00.000Z'),
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('keeps a submitted package queued after biodata is rejected and NID is still pending', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.rejected,
        }),
      ),
    ).toBe(true);
  });

  it('keeps a rejected package queued even if the submit stamp is missing', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.rejected,
          verificationSubmittedAt: null,
        }),
      ),
    ).toBe(true);
  });

  it('includes biodata-approved package with pending primary photo', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.pending,
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
              submittedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('includes a submitted profile when a required NID side is missing', () => {
    const profile = baseProfile({
      profileBiodataReviewStatus: MediaReviewStatus.approved,
      photos: [
        {
          type: ProfilePhotoType.primary,
          status: MediaReviewStatus.approved,
        },
      ],
      nidDocuments: [
        {
          side: NidDocumentSide.front,
          status: MediaReviewStatus.pending,
          subject: NidDocumentSubject.member,
        },
      ],
    });
    expect(
      isNidIncompleteForReview(
        profile,
        profile.nidDocuments,
        NidDocumentSubject.member,
      ),
    ).toBe(true);
    expect(isEligibleForVerificationQueue(profile)).toBe(true);
  });

  it('includes a submitted package when only the foreign phone is pending', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.approved,
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
          ],
          user: {
            emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
            phone: '+966571805767',
            phoneVerifiedAt: null,
            phoneReviewStatus: MediaReviewStatus.pending,
          },
        }),
      ),
    ).toBe(true);
  });

  it('excludes complete package with nothing pending', () => {
    expect(
      isEligibleForVerificationQueue(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.approved,
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(false);
  });

  it('stays fully verified when a declined passport replacement is still on the profile', () => {
    expect(
      isProfileFullyVerified(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          nidVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.approved,
            },
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.rejected,
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('is not fully verified while a passport-photo replacement is pending', () => {
    expect(
      isProfileFullyVerified(
        baseProfile({
          profileBiodataReviewStatus: MediaReviewStatus.approved,
          nidVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
          photos: [
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.approved,
            },
            {
              type: ProfilePhotoType.primary,
              status: MediaReviewStatus.pending,
            },
          ],
          nidDocuments: [
            {
              side: NidDocumentSide.front,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
            {
              side: NidDocumentSide.back,
              status: MediaReviewStatus.approved,
              subject: NidDocumentSubject.member,
            },
          ],
        }),
      ),
    ).toBe(false);
  });
});
