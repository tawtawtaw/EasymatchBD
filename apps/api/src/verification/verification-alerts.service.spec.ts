import {
  IdentityDocumentKind,
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfileCreationMode,
  ProfilePhotoType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationAlertsService } from './verification-alerts.service';

function uploadedProfile(
  overrides: Partial<
    Parameters<VerificationAlertsService['buildSummary']>[0]
  > = {},
) {
  return {
    profileBiodataReviewStatus: null,
    nidVerifiedAt: null,
    creatorNidVerifiedAt: null,
    creationMode: ProfileCreationMode.self,
    isVerified: false,
    verificationSubmittedAt: null,
    identityDocumentKind: IdentityDocumentKind.nid,
    photos: [
      {
        id: 'photo-1',
        type: ProfilePhotoType.primary,
        status: MediaReviewStatus.pending,
        createdAt: new Date('2026-12-24T18:43:13.000Z'),
      },
    ],
    nidDocuments: [
      {
        side: NidDocumentSide.front,
        status: MediaReviewStatus.pending,
        subject: NidDocumentSubject.member,
        submittedAt: new Date('2026-12-24T18:44:16.000Z'),
      },
      {
        side: NidDocumentSide.back,
        status: MediaReviewStatus.pending,
        subject: NidDocumentSubject.member,
        submittedAt: new Date('2026-12-24T18:44:25.000Z'),
      },
    ],
    user: {
      emailVerifiedAt: null,
      phoneVerifiedAt: new Date('2026-12-24T18:40:00.000Z'),
      phoneReviewStatus: null,
      phone: '+8801823451234',
    },
    ...overrides,
  };
}

describe('VerificationAlertsService.buildSummary', () => {
  const service = new VerificationAlertsService({} as PrismaService);

  it('keeps uploaded photo and NID saved until the member submits', () => {
    const summary = service.buildSummary(uploadedProfile());

    expect(summary.find((item) => item.labelKey === 'biodata')?.status).toBe(
      'not_submitted',
    );
    expect(summary.find((item) => item.labelKey === 'nid')?.status).toBe('saved');
    expect(summary.find((item) => item.labelKey === 'photoPrimary')?.status).toBe(
      'saved',
    );
  });

  it('marks uploaded photo and NID pending after the package is submitted', () => {
    const summary = service.buildSummary(
      uploadedProfile({
        profileBiodataReviewStatus: MediaReviewStatus.pending,
        verificationSubmittedAt: new Date('2026-12-24T18:50:00.000Z'),
      }),
    );

    expect(summary.find((item) => item.labelKey === 'biodata')?.status).toBe(
      'pending',
    );
    expect(summary.find((item) => item.labelKey === 'nid')?.status).toBe(
      'pending',
    );
    expect(summary.find((item) => item.labelKey === 'photoPrimary')?.status).toBe(
      'pending',
    );
  });

  it('keeps the approved passport photo after a replacement is declined', () => {
    const summary = service.buildSummary(
      uploadedProfile({
        profileBiodataReviewStatus: MediaReviewStatus.approved,
        verificationSubmittedAt: new Date('2026-12-24T18:50:00.000Z'),
        photos: [
          {
            id: 'photo-approved',
            type: ProfilePhotoType.primary,
            status: MediaReviewStatus.approved,
            createdAt: new Date('2026-12-24T18:43:13.000Z'),
          },
          {
            id: 'photo-declined',
            type: ProfilePhotoType.primary,
            status: MediaReviewStatus.rejected,
            createdAt: new Date('2026-12-25T19:06:39.000Z'),
          },
        ],
      }),
    );

    expect(summary.find((item) => item.labelKey === 'photoPrimary')).toMatchObject({
      status: 'approved',
      photoId: 'photo-approved',
      needsAction: false,
    });
  });
});
