import { isOnBehalfProfile } from "@easymatch/shared";
import type { NidStatus, ProfileMedia } from "@/lib/media";

const MEDIA_COMPLETION_KEYS = [
  "primaryPhoto",
  "nidFront",
  "nidBack",
  "passportCopy",
  "creatorNidFront",
  "creatorNidBack",
  "foreignPhone",
] as const;

export function isMediaCompletionKey(key: string) {
  return (MEDIA_COMPLETION_KEYS as readonly string[]).includes(key);
}

/** Drop photo/NID gaps already satisfied on the media payload (stale profile after upload). */
export function applyMediaCompletionOverrides(
  media: Pick<
    ProfileMedia,
    | "photos"
    | "nidDocuments"
    | "creationMode"
    | "onBehalfRelation"
    | "identityDocumentKind"
    | "contactPhone"
    | "requiresForeignPhone"
  > | null | undefined,
  completionMissing: string[],
): string[] {
  if (!media) return completionMissing;

  const photos = media.photos ?? [];
  const nidDocuments = media.nidDocuments ?? [];
  const onBehalf = isOnBehalfProfile(media);
  const passport = media.identityDocumentKind === "passport";
  return completionMissing.filter((key) => {
    if (key === "primaryPhoto") {
      return !photos.some((photo) => photo.type === "primary");
    }
    if (key === "foreignPhone") {
      return Boolean(media.requiresForeignPhone) && !media.contactPhone;
    }
    if (onBehalf && key === "creatorNidFront") {
      return !nidDocuments.some(
        (doc) => doc.subject === "creator" && doc.side === "front",
      );
    }
    if (onBehalf && key === "creatorNidBack") {
      return passport
        ? false
        : !nidDocuments.some(
            (doc) => doc.subject === "creator" && doc.side === "back",
          );
    }
    if (!onBehalf && (key === "nidFront" || key === "passportCopy")) {
      return !nidDocuments.some(
        (doc) => doc.subject === "member" && doc.side === "front",
      );
    }
    if (!onBehalf && key === "nidBack") {
      return passport
        ? false
        : !nidDocuments.some(
            (doc) => doc.subject === "member" && doc.side === "back",
          );
    }
    return true;
  });
}

export function isBiodataCompleteFromMissing(completionMissing: string[]) {
  return completionMissing.every((key) => isMediaCompletionKey(key));
}

export function isVerificationPackageComplete(media: ProfileMedia) {
  const hasPrimary = media.photos.some((photo) => photo.type === "primary");
  const onBehalf = isOnBehalfProfile(media);
  const requiredSubject = onBehalf ? "creator" : "member";
  const requiredDocs = media.nidDocuments.filter(
    (doc) => doc.subject === requiredSubject,
  );
  const needsBack = media.identityDocumentKind !== "passport";
  const phoneOk =
    !media.requiresForeignPhone ||
    (Boolean(media.contactPhone) && media.phoneReviewStatus !== "rejected");

  return (
    hasPrimary &&
    phoneOk &&
    requiredDocs.some((doc) => doc.side === "front") &&
    (!needsBack || requiredDocs.some((doc) => doc.side === "back"))
  );
}

export function requiredNidStatus(media: ProfileMedia): NidStatus | null {
  return isOnBehalfProfile(media)
    ? (media.creatorNidStatus ?? "not_submitted")
    : media.nidStatus;
}

function uploadedAfterSubmit(
  uploadedAt: string | null | undefined,
  submittedAt: string | null | undefined,
) {
  if (!uploadedAt || !submittedAt) return false;
  return new Date(uploadedAt).getTime() > new Date(submittedAt).getTime();
}

/** Pending photo uploaded after the last submit, so the member still needs to send it. */
export function pendingPhotoNeedsMemberSubmit(
  media: Pick<ProfileMedia, "photos" | "verificationSubmittedAt">,
) {
  const submittedAt = media.verificationSubmittedAt;
  return media.photos.some((photo) => {
    if (photo.status !== "pending") return false;
    if (!submittedAt) return true;
    return uploadedAfterSubmit(photo.createdAt, submittedAt);
  });
}

/** Already-submitted photos or NID files are waiting on an officer. */
export function submittedMediaAwaitingOfficer(media: ProfileMedia) {
  if (!media.verificationSubmittedAt) return false;
  if (packageAwaitingMemberResubmit(media)) return false;
  return (
    media.photos.some((photo) => photo.status === "pending") ||
    media.nidDocuments.some((doc) => doc.status === "pending")
  );
}

/** Photo or NID replaced after the last Submit/Resubmit still needs the member to resubmit. */
export function packageAwaitingMemberResubmit(media: ProfileMedia) {
  if (media.verificationFeedback?.awaitingResubmit) return true;
  const submittedAt = media.verificationSubmittedAt;
  if (!submittedAt) return false;

  const newerPendingPhoto = media.photos.some(
    (photo) =>
      photo.status === "pending" &&
      uploadedAfterSubmit(photo.createdAt, submittedAt),
  );
  if (newerPendingPhoto) return true;

  return media.nidDocuments.some(
    (doc) =>
      doc.status === "pending" &&
      uploadedAfterSubmit(doc.submittedAt, submittedAt),
  );
}

export function nidNeedsResubmit(media: ProfileMedia) {
  const status = requiredNidStatus(media);
  if (status === "rejected") return true;
  if (status !== "pending") return false;
  return packageAwaitingMemberResubmit(media);
}

export function isAwaitingForeignPhoneReview(media: ProfileMedia) {
  return (
    Boolean(media.requiresForeignPhone) &&
    media.phoneReviewStatus === "pending" &&
    media.profileBiodataReviewStatus === "approved" &&
    !media.isVerified
  );
}

export type VerifiedAmendmentCopy =
  | "extraPhotos"
  | "passportPhoto"
  | "biodata"
  | "profileChanges";

/** Pick submit copy for a verified profile from the changes actually waiting. */
export function verifiedAmendmentCopy(
  media: Pick<ProfileMedia, "photos">,
  amendmentDirty: boolean,
): VerifiedAmendmentCopy {
  const pendingPrimary = media.photos.some(
    (photo) => photo.type === "primary" && photo.status === "pending",
  );
  const pendingGallery = media.photos.some(
    (photo) => photo.type === "gallery" && photo.status === "pending",
  );
  const changeCount =
    Number(pendingPrimary) + Number(pendingGallery) + Number(amendmentDirty);
  if (changeCount > 1) return "profileChanges";
  if (amendmentDirty) return "biodata";
  if (pendingPrimary) return "passportPhoto";
  return "extraPhotos";
}

export function computeVerificationSubmitState(
  media: ProfileMedia,
  options?: {
    amendmentDirty?: boolean;
    biodataComplete?: boolean;
  },
) {
  const packageComplete = isVerificationPackageComplete(media);
  const biodataRejected = media.profileBiodataReviewStatus === "rejected";
  const biodataPending = media.profileBiodataReviewStatus === "pending";
  const nidRejected = requiredNidStatus(media) === "rejected";
  const awaitingForeignPhoneReview = isAwaitingForeignPhoneReview(media);
  const canResubmit =
    packageComplete &&
    !nidRejected &&
    (biodataRejected ||
      nidNeedsResubmit(media) ||
      packageAwaitingMemberResubmit(media));
  const approvedPrimary = media.photos.some(
    (photo) => photo.type === "primary" && photo.status === "approved",
  );
  const canSubmitVerifiedAmendment =
    Boolean(options?.biodataComplete) &&
    packageComplete &&
    (media.isVerified ||
      (approvedPrimary && media.profileBiodataReviewStatus === "approved")) &&
    (Boolean(options?.amendmentDirty) ||
      Boolean(media.biodataAmendmentPending) ||
      pendingPhotoNeedsMemberSubmit(media)) &&
    !biodataPending &&
    !nidRejected;
  const awaitingOfficerReview = submittedMediaAwaitingOfficer(media);
  const isPendingReview =
    (biodataPending || awaitingForeignPhoneReview || awaitingOfficerReview) &&
    !canResubmit &&
    !canSubmitVerifiedAmendment;

  return {
    packageComplete,
    biodataRejected,
    biodataPending,
    nidRejected,
    awaitingForeignPhoneReview,
    canResubmit,
    canSubmitVerifiedAmendment,
    isPendingReview,
    readyToSubmit:
      packageComplete &&
      !media.isVerified &&
      !biodataPending &&
      !awaitingForeignPhoneReview &&
      !awaitingOfficerReview &&
      !canResubmit &&
      !nidRejected,
  };
}
