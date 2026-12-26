import {
  IdentityDocumentKind,
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfileCreationMode,
  ProfilePhotoType,
} from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { rejectedPhotoBlocksVerificationSubmit } from '@easymatch/shared';
import {
  hasSubmittedVerificationPackage,
  isNidIncompleteForReview,
  isVerificationPackageComplete,
  packageAwaitingMemberResubmit,
} from '../verification/verification-status';
import {
  buildPublicBrowseProfileWhere,
  type DiscoveryFilterInput,
} from '../discovery/discovery-filters';

/** Lifecycle scopes available on Super Admin biodata CSV export. */
export type BiodataExportLifecycleStatus =
  | 'verified'
  | 'pending_review'
  | 'needs_changes'
  | 'in_progress'
  | 'paused'
  | 'all';

export const BIODATA_EXPORT_LIFECYCLE_STATUSES: BiodataExportLifecycleStatus[] =
  [
    'verified',
    'pending_review',
    'needs_changes',
    'in_progress',
    'paused',
    'all',
  ];

export function parseBiodataExportLifecycleStatus(
  value: string | undefined,
): BiodataExportLifecycleStatus {
  const normalized = value?.trim().toLowerCase();
  if (
    normalized &&
    (BIODATA_EXPORT_LIFECYCLE_STATUSES as string[]).includes(normalized)
  ) {
    return normalized as BiodataExportLifecycleStatus;
  }
  return 'verified';
}

/** Same derive path as Admin Profiles for pending / in progress / paused. */
export function needsExportLifecycleDeriveFilter(
  status: BiodataExportLifecycleStatus,
): boolean {
  return (
    status === 'pending_review' ||
    status === 'in_progress' ||
    status === 'paused'
  );
}

/**
 * Discovery attribute filters only — no verified/paused gate.
 * Lifecycle is applied separately via {@link applyExportLifecycleStatusFilter}.
 */
export function buildBiodataExportDiscoveryWhere(
  filters: DiscoveryFilterInput,
): Prisma.ProfileWhereInput {
  const where = buildPublicBrowseProfileWhere(filters);
  delete where.isVerified;
  delete where.isPaused;
  return where;
}

function andWhere(
  where: Prisma.ProfileWhereInput,
  clause: Prisma.ProfileWhereInput,
) {
  const existing = where.AND
    ? Array.isArray(where.AND)
      ? where.AND
      : [where.AND]
    : [];
  where.AND = [...existing, clause];
}

function rejectionWhere(): Prisma.ProfileWhereInput {
  return {
    OR: [
      { profileBiodataReviewStatus: MediaReviewStatus.rejected },
      {
        AND: [
          {
            photos: {
              some: {
                type: ProfilePhotoType.primary,
                status: MediaReviewStatus.rejected,
              },
            },
          },
          {
            photos: {
              none: {
                type: ProfilePhotoType.primary,
                status: {
                  in: [MediaReviewStatus.approved, MediaReviewStatus.pending],
                },
              },
            },
          },
        ],
      },
      { nidDocuments: { some: { status: MediaReviewStatus.rejected } } },
      { user: { is: { phoneReviewStatus: MediaReviewStatus.rejected } } },
    ],
  };
}

function withoutRejectionWhere(): Prisma.ProfileWhereInput {
  return {
    AND: [
      {
        OR: [
          { profileBiodataReviewStatus: null },
          {
            profileBiodataReviewStatus: {
              not: MediaReviewStatus.rejected,
            },
          },
        ],
      },
      {
        OR: [
          {
            photos: {
              none: {
                type: ProfilePhotoType.primary,
                status: MediaReviewStatus.rejected,
              },
            },
          },
          {
            photos: {
              some: {
                type: ProfilePhotoType.primary,
                status: {
                  in: [MediaReviewStatus.approved, MediaReviewStatus.pending],
                },
              },
            },
          },
        ],
      },
      { nidDocuments: { none: { status: MediaReviewStatus.rejected } } },
      {
        user: {
          is: {
            OR: [
              { phoneReviewStatus: null },
              { phoneReviewStatus: { not: MediaReviewStatus.rejected } },
            ],
          },
        },
      },
    ],
  };
}

function pendingReviewWhere(): Prisma.ProfileWhereInput {
  return {
    OR: [
      { profileBiodataReviewStatus: MediaReviewStatus.pending },
      { photos: { some: { status: MediaReviewStatus.pending } } },
      { nidDocuments: { some: { status: MediaReviewStatus.pending } } },
      { user: { is: { phoneReviewStatus: MediaReviewStatus.pending } } },
    ],
  };
}

function withoutPendingReviewWhere(): Prisma.ProfileWhereInput {
  return {
    AND: [
      {
        OR: [
          { profileBiodataReviewStatus: null },
          {
            profileBiodataReviewStatus: {
              not: MediaReviewStatus.pending,
            },
          },
        ],
      },
      { photos: { none: { status: MediaReviewStatus.pending } } },
      { nidDocuments: { none: { status: MediaReviewStatus.pending } } },
      {
        user: {
          is: {
            OR: [
              { phoneReviewStatus: null },
              { phoneReviewStatus: { not: MediaReviewStatus.pending } },
            ],
          },
        },
      },
    ],
  };
}

/** SQL approx of submit bar; exact package checks happen in derive. */
function packageSubmittedApproxWhere(): Prisma.ProfileWhereInput {
  return {
    AND: [
      { photos: { some: { type: ProfilePhotoType.primary } } },
      { nidDocuments: { some: {} } },
      {
        profileBiodataReviewStatus: {
          in: [MediaReviewStatus.pending, MediaReviewStatus.approved],
        },
      },
    ],
  };
}

export function applyExportLifecycleStatusFilter(
  where: Prisma.ProfileWhereInput,
  status: BiodataExportLifecycleStatus,
) {
  if (status === 'all') return;

  switch (status) {
    case 'verified':
      where.isVerified = true;
      where.isPaused = false;
      andWhere(where, withoutRejectionWhere());
      andWhere(where, withoutPendingReviewWhere());
      return;
    case 'paused':
      where.isPaused = true;
      andWhere(where, withoutRejectionWhere());
      return;
    case 'needs_changes':
      andWhere(where, rejectionWhere());
      return;
    case 'pending_review':
      andWhere(where, pendingReviewWhere());
      andWhere(where, withoutRejectionWhere());
      andWhere(where, packageSubmittedApproxWhere());
      return;
    case 'in_progress':
      where.isVerified = false;
      where.isPaused = false;
      andWhere(where, withoutRejectionWhere());
      return;
    default:
      return;
  }
}

export type ExportLifecycleProfile = {
  isVerified: boolean;
  isPaused: boolean;
  creationMode: ProfileCreationMode | null;
  identityDocumentKind: IdentityDocumentKind | null;
  nidVerifiedAt: Date | null;
  creatorNidVerifiedAt: Date | null;
  profileBiodataReviewStatus: MediaReviewStatus | null;
  verificationSubmittedAt?: Date | string | null;
  photos: {
    type: ProfilePhotoType;
    status: MediaReviewStatus;
    createdAt?: Date | string | null;
  }[];
  nidDocuments: {
    side: NidDocumentSide;
    subject: NidDocumentSubject;
    status: MediaReviewStatus;
    submittedAt?: Date | string | null;
    createdAt?: Date | string | null;
  }[];
  user: {
    isActive: boolean;
    phone: string | null;
    phoneReviewStatus: MediaReviewStatus | null;
    phoneVerifiedAt: Date | null;
    emailVerifiedAt: Date | null;
  };
};

/**
 * Same priority order as Admin Profiles directory deriveMemberLifecycleStatus.
 */
export function deriveExportLifecycleStatus(
  profile: ExportLifecycleProfile,
): Exclude<BiodataExportLifecycleStatus, 'all'> | 'inactive' {
  if (!profile.user.isActive) return 'inactive';

  if (hasRejectedWork(profile)) return 'needs_changes';
  if (hasPendingReviewWork(profile)) return 'pending_review';
  if (profile.isPaused) return 'paused';
  if (profile.isVerified) return 'verified';
  return 'in_progress';
}

function hasRejectedWork(profile: ExportLifecycleProfile): boolean {
  if (profile.profileBiodataReviewStatus === MediaReviewStatus.rejected) {
    return true;
  }
  if (rejectedPhotoBlocksVerificationSubmit(profile.photos)) {
    return true;
  }
  if (
    profile.nidDocuments.some((d) => d.status === MediaReviewStatus.rejected)
  ) {
    return true;
  }
  return profile.user.phoneReviewStatus === MediaReviewStatus.rejected;
}

function hasPendingReviewWork(profile: ExportLifecycleProfile): boolean {
  const packageProfile = {
    creationMode: profile.creationMode,
    nidVerifiedAt: profile.nidVerifiedAt,
    creatorNidVerifiedAt: profile.creatorNidVerifiedAt,
    profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
    verificationSubmittedAt: profile.verificationSubmittedAt,
    identityDocumentKind: profile.identityDocumentKind,
    photos: profile.photos,
    nidDocuments: profile.nidDocuments,
    user: {
      phone: profile.user.phone,
      phoneReviewStatus: profile.user.phoneReviewStatus,
      phoneVerifiedAt: profile.user.phoneVerifiedAt,
      emailVerifiedAt: profile.user.emailVerifiedAt,
    },
  };

  if (
    !hasSubmittedVerificationPackage(packageProfile) ||
    packageAwaitingMemberResubmit(packageProfile)
  ) {
    return false;
  }
  if (
    isNidIncompleteForReview(
      packageProfile,
      profile.nidDocuments,
      NidDocumentSubject.member,
    ) ||
    (profile.creationMode === ProfileCreationMode.on_behalf &&
      isNidIncompleteForReview(
        packageProfile,
        profile.nidDocuments,
        NidDocumentSubject.creator,
      ))
  ) {
    return true;
  }
  if (!isVerificationPackageComplete(packageProfile)) {
    return false;
  }

  if (profile.profileBiodataReviewStatus === MediaReviewStatus.pending) {
    return true;
  }
  if (profile.photos.some((p) => p.status === MediaReviewStatus.pending)) {
    return true;
  }
  if (
    profile.nidDocuments.some((d) => d.status === MediaReviewStatus.pending)
  ) {
    return true;
  }
  return profile.user.phoneReviewStatus === MediaReviewStatus.pending;
}
