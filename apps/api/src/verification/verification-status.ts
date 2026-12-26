import {
  IdentityDocumentKind,
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfileCreationMode,
  ProfilePhotoType,
  type NidDocument,
  type Profile,
  type ProfilePhoto,
} from '@prisma/client';

export type AbroadPhoneUserFields = {
  emailVerifiedAt?: Date | string | null;
  phoneVerifiedAt?: Date | string | null;
  phoneReviewStatus?: MediaReviewStatus | null;
  phone?: string | null;
};

export type ProfileVerificationPayload = Pick<
  Profile,
  | 'profileBiodataReviewStatus'
  | 'nidVerifiedAt'
  | 'creatorNidVerifiedAt'
  | 'creationMode'
> & {
  identityDocumentKind?: IdentityDocumentKind | null;
  photos: Pick<ProfilePhoto, 'type' | 'status'>[];
  nidDocuments: Pick<NidDocument, 'side' | 'status' | 'subject'>[];
  /** Present for email/abroad members; used to require staff phone approval. */
  user?: AbroadPhoneUserFields | null;
};

/** Email/abroad accounts must have staff-approved foreign mobile before full verification. */
export function isAbroadPhonePending(
  user: AbroadPhoneUserFields | null | undefined,
): boolean {
  if (!user?.emailVerifiedAt) {
    return false;
  }
  if (user.phoneReviewStatus === MediaReviewStatus.approved) {
    return false;
  }
  return user.phoneReviewStatus != null || !user.phoneVerifiedAt;
}

export function requiresAbroadPhoneReview(
  user: AbroadPhoneUserFields | null | undefined,
): boolean {
  return (
    !!user?.emailVerifiedAt &&
    (user.phoneReviewStatus != null || !user.phoneVerifiedAt)
  );
}

function requiredNidSides(
  kind: IdentityDocumentKind | null | undefined,
): NidDocumentSide[] {
  if (kind === IdentityDocumentKind.passport) {
    return [NidDocumentSide.front];
  }
  return [NidDocumentSide.front, NidDocumentSide.back];
}

function hasApprovedIdentityDocs(
  documents: Pick<NidDocument, 'side' | 'status' | 'subject'>[],
  subject: NidDocumentSubject,
  verifiedAt: Date | null,
  kind: IdentityDocumentKind | null | undefined,
): boolean {
  if (!verifiedAt) {
    return false;
  }

  const sides = requiredNidSides(kind);
  return sides.every((side) => {
    const doc = documents.find(
      (entry) => entry.subject === subject && entry.side === side,
    );
    return doc?.status === MediaReviewStatus.approved;
  });
}

function photosAreVerified(
  photos: Pick<ProfilePhoto, 'type' | 'status'>[],
): boolean {
  const primaries = photos.filter(
    (photo) => photo.type === ProfilePhotoType.primary,
  );
  // A declined replacement must not un-verify the earlier approved passport photo.
  if (primaries.some((photo) => photo.status === MediaReviewStatus.pending)) {
    return false;
  }
  return primaries.some((photo) => photo.status === MediaReviewStatus.approved);
}

export function isOnBehalfProfile(
  profile: Pick<Profile, 'creationMode'>,
): boolean {
  return profile.creationMode === ProfileCreationMode.on_behalf;
}

export function hasVerificationRejections(
  profile: ProfileVerificationPayload,
): boolean {
  if (profile.profileBiodataReviewStatus === MediaReviewStatus.rejected) {
    return true;
  }

  if (
    profile.photos.some((photo) => photo.status === MediaReviewStatus.rejected)
  ) {
    return true;
  }

  if (profile.user?.phoneReviewStatus === MediaReviewStatus.rejected) {
    return true;
  }

  return profile.nidDocuments.some(
    (doc) => doc.status === MediaReviewStatus.rejected,
  );
}

export function isProfileFullyVerified(
  profile: ProfileVerificationPayload,
): boolean {
  if (profile.profileBiodataReviewStatus !== MediaReviewStatus.approved) {
    return false;
  }

  if (!photosAreVerified(profile.photos)) {
    return false;
  }

  if (isAbroadPhonePending(profile.user)) {
    return false;
  }

  if (isOnBehalfProfile(profile)) {
    return hasApprovedIdentityDocs(
      profile.nidDocuments,
      NidDocumentSubject.creator,
      profile.creatorNidVerifiedAt,
      profile.identityDocumentKind,
    );
  }

  return hasApprovedIdentityDocs(
    profile.nidDocuments,
    NidDocumentSubject.member,
    profile.nidVerifiedAt,
    profile.identityDocumentKind,
  );
}

export function isNidReadyForReview(
  profile: Pick<
    Profile,
    'nidVerifiedAt' | 'creatorNidVerifiedAt' | 'creationMode'
  > & {
    identityDocumentKind?: IdentityDocumentKind | null;
  },
  documents: Pick<NidDocument, 'side' | 'status' | 'subject'>[],
  subject: NidDocumentSubject,
): boolean {
  const verifiedAt =
    subject === NidDocumentSubject.creator
      ? profile.creatorNidVerifiedAt
      : profile.nidVerifiedAt;

  if (verifiedAt) {
    return false;
  }

  const sides = requiredNidSides(profile.identityDocumentKind);
  const scoped = sides.map((side) =>
    documents.find((doc) => doc.subject === subject && doc.side === side),
  );

  if (scoped.some((doc) => !doc)) {
    return false;
  }

  return scoped.some((doc) => doc?.status === MediaReviewStatus.pending);
}

export function identityDocumentRequiresBack(
  kind: IdentityDocumentKind | null | undefined,
): boolean {
  return kind !== IdentityDocumentKind.passport;
}

/**
 * Submitted NID work that cannot be approved yet because a required side is
 * missing. Officers can reject the uploaded side so the member uploads both.
 */
export function isNidIncompleteForReview(
  profile: Pick<
    Profile,
    'nidVerifiedAt' | 'creatorNidVerifiedAt' | 'creationMode'
  > & {
    identityDocumentKind?: IdentityDocumentKind | null;
  },
  documents: Pick<NidDocument, 'side' | 'status' | 'subject'>[],
  subject: NidDocumentSubject,
): boolean {
  const verifiedAt =
    subject === NidDocumentSubject.creator
      ? profile.creatorNidVerifiedAt
      : profile.nidVerifiedAt;
  if (verifiedAt) {
    return false;
  }
  if (isNidReadyForReview(profile, documents, subject)) {
    return false;
  }

  const sides = requiredNidSides(profile.identityDocumentKind);
  const scoped = documents.filter((doc) => doc.subject === subject);
  const missingRequiredSide = sides.some(
    (side) => !scoped.some((doc) => doc.side === side),
  );
  if (!missingRequiredSide) {
    return false;
  }

  return scoped.some((doc) => doc.status !== MediaReviewStatus.rejected);
}

export type VerificationPackageProfile = Pick<
  Profile,
  'creationMode' | 'nidVerifiedAt' | 'creatorNidVerifiedAt'
> & {
  profileBiodataReviewStatus?: MediaReviewStatus | null;
  identityDocumentKind?: IdentityDocumentKind | null;
  photos: Array<
    Pick<ProfilePhoto, 'type' | 'status'> & {
      createdAt?: Date | string | null;
    }
  >;
  nidDocuments: Array<
    Pick<NidDocument, 'side' | 'status' | 'subject'> & {
      submittedAt?: Date | string | null;
      createdAt?: Date | string | null;
    }
  >;
  verificationSubmittedAt?: Date | string | null;
  user?: AbroadPhoneUserFields | null;
};

function timestampMs(value: Date | string | null | undefined) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Replacement photo or NID uploaded after the last Submit/Resubmit is not queued yet. */
export function packageAwaitingMemberResubmit(
  profile: Pick<
    VerificationPackageProfile,
    'verificationSubmittedAt' | 'photos' | 'nidDocuments'
  >,
): boolean {
  const submittedAt = timestampMs(profile.verificationSubmittedAt);
  if (submittedAt == null) return false;

  const newerPendingPhoto = profile.photos.some((photo) => {
    if (photo.status !== MediaReviewStatus.pending) return false;
    const createdAt = timestampMs(photo.createdAt);
    return createdAt != null && createdAt > submittedAt;
  });
  if (newerPendingPhoto) return true;

  return profile.nidDocuments.some((doc) => {
    if (doc.status !== MediaReviewStatus.pending) return false;
    const uploadedAt = timestampMs(doc.submittedAt) ?? timestampMs(doc.createdAt);
    return uploadedAt != null && uploadedAt > submittedAt;
  });
}

/**
 * Same bar as member/staff submitForVerification: primary photo + required ID
 * sides, and abroad phone present when that flow applies.
 */
export function isVerificationPackageComplete(
  profile: VerificationPackageProfile,
): boolean {
  const hasPrimary = profile.photos.some(
    (photo) => photo.type === ProfilePhotoType.primary,
  );
  if (!hasPrimary) {
    return false;
  }

  const onBehalf = isOnBehalfProfile(profile);
  const requiredSubject = onBehalf
    ? NidDocumentSubject.creator
    : NidDocumentSubject.member;
  const requiredDocs = profile.nidDocuments.filter(
    (doc) => doc.subject === requiredSubject,
  );
  const sides = requiredNidSides(profile.identityDocumentKind);
  if (!sides.every((side) => requiredDocs.some((doc) => doc.side === side))) {
    return false;
  }

  if (requiresAbroadPhoneReview(profile.user)) {
    if (!profile.user?.phone) {
      return false;
    }
    if (profile.user.phoneReviewStatus === MediaReviewStatus.rejected) {
      return false;
    }
  }

  return true;
}

/**
 * Member/staff must have clicked Submit at least once.
 * A later biodata rejection does not undo that submission, so NID and photos
 * from the same package can still be approved.
 */
export function hasSubmittedVerificationPackage(
  profile: Pick<VerificationPackageProfile, 'profileBiodataReviewStatus'> & {
    verificationSubmittedAt?: Date | string | null;
  },
): boolean {
  if (profile.verificationSubmittedAt) {
    return true;
  }
  return (
    profile.profileBiodataReviewStatus === MediaReviewStatus.pending ||
    profile.profileBiodataReviewStatus === MediaReviewStatus.approved ||
    profile.profileBiodataReviewStatus === MediaReviewStatus.rejected
  );
}

/**
 * Main VO queue: only fully submitted packages that still need review work.
 * Incomplete drafts (photo uploaded, NID missing, etc.) stay out.
 */
export function isEligibleForVerificationQueue(
  profile: VerificationPackageProfile,
): boolean {
  // Uploaded media without Submit must not enter the VO queue.
  if (!hasSubmittedVerificationPackage(profile)) {
    return false;
  }

  // Replacing a rejected photo or NID must wait for Resubmit.
  if (packageAwaitingMemberResubmit(profile)) {
    return false;
  }

  // A submitted profile can lose a NID side after review of the other items.
  // Keep it queued so officers can reject the incomplete ID.
  if (
    isNidIncompleteForReview(
      profile,
      profile.nidDocuments,
      NidDocumentSubject.member,
    ) ||
    (isOnBehalfProfile(profile) &&
      isNidIncompleteForReview(
        profile,
        profile.nidDocuments,
        NidDocumentSubject.creator,
      ))
  ) {
    return true;
  }

  if (!isVerificationPackageComplete(profile)) {
    return false;
  }

  if (profile.profileBiodataReviewStatus === MediaReviewStatus.pending) {
    return true;
  }

  if (
    profile.photos.some((photo) => photo.status === MediaReviewStatus.pending)
  ) {
    return true;
  }

  if (
    isNidReadyForReview(
      profile,
      profile.nidDocuments,
      NidDocumentSubject.member,
    )
  ) {
    return true;
  }

  if (
    isOnBehalfProfile(profile) &&
    isNidReadyForReview(
      profile,
      profile.nidDocuments,
      NidDocumentSubject.creator,
    )
  ) {
    return true;
  }

  // Phone-only follow-up after biodata, photos, and NID are already decided.
  if (
    profile.user?.phoneReviewStatus === MediaReviewStatus.pending &&
    profile.user.phone
  ) {
    return true;
  }

  return false;
}
