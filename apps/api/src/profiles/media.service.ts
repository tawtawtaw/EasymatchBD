import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IdentityDocumentKind,
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfilePhotoType,
  Prisma,
} from '@prisma/client';
import { buildVerificationBiodataChanges, isOnBehalfProfile, photosVisibleToMember, rejectedPhotoBlocksVerificationSubmit, type GallerySlot, resolveGalleryUploadSortOrder, canAddOtherGalleryPhoto, splitGalleryPhotos, planOtherGallerySortOrders, type PhotoVariant } from '@easymatch/shared';
import {
  hasSubmittedVerificationPackage,
  identityDocumentRequiresBack,
  isProfileFullyVerified,
} from '../verification/verification-status';
import {
  buildVerificationBiodataSnapshotFromProfile,
  parseStoredVerificationBiodataSnapshot,
} from '../verification/verification-biodata-snapshot';
import { StorageService } from '../storage/storage.service';
import { PhotoVariantService } from '../storage/photo-variant.service';
import {
  ALLOWED_NID_MIME_TYPES,
  ALLOWED_PHOTO_MIME_TYPES,
  MAX_GALLERY_PHOTOS,
  MAX_NID_BYTES,
  MAX_PHOTO_BYTES,
} from '../storage/storage.constants';
import { PrismaService } from '../prisma/prisma.service';
import { sniffImageMime } from '../storage/storage.utils';
import { generateUniqueProfileCode } from './profile-code.util';
import { invalidateDiscoveryListCache } from '../discovery/discovery-list-cache';
import { VerificationAlertsService } from '../verification/verification-alerts.service';
import { StaffNotificationService } from '../staff/staff-notification.service';
import { ProfilesService } from './profiles.service';
import { invalidateHomeBootstrapCache } from '../discovery/discovery-home-bootstrap-cache';

type UploadedFile = {
  buffer: Buffer;
  mimetype: string;
  size: number;
};

const MEDIA_SUMMARY_CACHE_TTL_MS = 30_000;

/** Human-readable labels for verification submit errors (English). */
const COMPLETION_MISSING_LABELS: Record<string, string> = {
  gender: 'Gender (Personal)',
  dateOfBirth: 'Date of birth (Personal)',
  maritalStatus: 'Marital status (Personal)',
  religion: 'Religion (Personal)',
  prayerPractice: 'Prayer practice (Personal)',
  smokingHabit: 'Smoking habit (Personal)',
  currentDivision: 'Current division (Personal)',
  currentDistrict: 'Current district (Personal)',
  currentCityTown: 'Current city/town (Personal)',
  currentAddressLine: 'Current street address (Personal)',
  permanentDistrict: 'Permanent district (Personal)',
  permanentCityTown: 'Permanent city/town (Personal)',
  permanentAddressLine: 'Permanent street address (Personal)',
  introduction: 'Short introduction (Personal)',
  highestDegree: 'Highest qualification (Personal)',
  educationMedium: 'Education medium (Personal)',
  occupation: 'Occupation (Personal)',
  fatherProfession: "Father's profession (Family)",
  motherProfession: "Mother's profession (Family)",
  ageMin: 'Minimum partner age (Partner)',
  primaryPhoto: 'Passport photo',
  nidFront: 'NID front',
  nidBack: 'NID back',
  passportCopy: 'Passport copy',
  creatorNidFront: 'Creator NID front',
  creatorNidBack: 'Creator NID back',
  foreignPhone: 'Foreign mobile number (abroad)',
};

const profileMediaInclude = {
  photos: {
    orderBy: [
      { type: 'asc' as const },
      { sortOrder: 'asc' as const },
      { createdAt: 'asc' as const },
    ],
  },
  nidDocuments: true,
  user: {
    select: {
      email: true,
      emailVerifiedAt: true,
      phone: true,
      phoneVerifiedAt: true,
      phoneReviewStatus: true,
    },
  },
} satisfies Prisma.ProfileInclude;

type ProfileWithMedia = Prisma.ProfileGetPayload<{
  include: typeof profileMediaInclude;
}>;

type MediaSummaryResponse = {
  creationMode: ProfileWithMedia['creationMode'];
  onBehalfRelation: ProfileWithMedia['onBehalfRelation'];
  identityDocumentKind: IdentityDocumentKind;
  isVerified: boolean;
  verifiedOnBehalf: boolean;
  nidVerifiedAt: Date | null;
  creatorNidVerifiedAt: Date | null;
  profileBiodataReviewStatus: MediaReviewStatus | null;
  profileBiodataReviewedAt: Date | null;
  verificationSubmittedAt: string | null;
  /** Approved biodata was edited and still needs Submit from Photos & Verification. */
  biodataAmendmentPending: boolean;
  photos: Array<{
    id: string;
    type: ProfilePhotoType;
    mimeType: string;
    fileSize: number;
    sortOrder: number;
    status: MediaReviewStatus;
    createdAt: string;
  }>;
  nidDocuments: Array<{
    id: string;
    side: NidDocumentSide;
    subject: NidDocumentSubject;
    mimeType: string;
    fileSize: number;
    status: MediaReviewStatus;
    submittedAt: string;
    reviewedAt: string | null;
  }>;
  nidStatus: 'not_submitted' | 'pending' | 'verified' | 'rejected';
  creatorNidStatus: 'not_submitted' | 'pending' | 'verified' | 'rejected' | null;
  requiresForeignPhone: boolean;
  /** Email (abroad) members may choose NID or passport; local members stay on NID. */
  allowsPassportIdentity: boolean;
  contactPhone: string | null;
  phoneReviewStatus: MediaReviewStatus | null;
  phoneVerifiedAt: string | null;
  verificationFeedback: Awaited<
    ReturnType<VerificationAlertsService['getFeedback']>
  >;
};

@Injectable()
export class MediaService {
  private readonly mediaSummaryCache = new Map<
    string,
    { expiresAt: number; value: MediaSummaryResponse }
  >();
  private readonly mediaSummaryCacheGeneration = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly photoVariants: PhotoVariantService,
    private readonly verificationAlerts: VerificationAlertsService,
    private readonly staffNotifications: StaffNotificationService,
    private readonly profilesService: ProfilesService,
  ) {}

  async getMediaSummary(userId: string): Promise<MediaSummaryResponse> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const cached = this.mediaSummaryCache.get(userId);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }

      const generation = this.mediaSummaryCacheGeneration.get(userId) ?? 0;
      const payload = await this.buildMediaSummary(userId);
      // A submit or review can finish while this read is in flight. Do not
      // put that older summary back in the cache, or Submit appears again.
      if ((this.mediaSummaryCacheGeneration.get(userId) ?? 0) === generation) {
        this.mediaSummaryCache.set(userId, {
          expiresAt: Date.now() + MEDIA_SUMMARY_CACHE_TTL_MS,
          value: payload,
        });
        return payload;
      }
    }

    return this.buildMediaSummary(userId);
  }

  private async buildMediaSummary(
    userId: string,
  ): Promise<MediaSummaryResponse> {
    const profile = await this.ensureProfileWithMedia(userId);
    const visiblePhotos = photosVisibleToMember(profile.photos);
    const feedback = await this.verificationAlerts.getFeedbackForProfile(
      { ...profile, photos: visiblePhotos },
      userId,
    );

    const requiresForeignPhone =
      !!profile.user.emailVerifiedAt &&
      (profile.user.phoneReviewStatus != null || !profile.user.phoneVerifiedAt);
    const allowsPassportIdentity = !!profile.user.emailVerifiedAt;
    const biodataAmendmentPending =
      profile.profileBiodataReviewStatus === MediaReviewStatus.approved &&
      (await this.hasBiodataChangesSinceApproval(profile.id));

    const payload = {
      creationMode: profile.creationMode,
      onBehalfRelation: profile.onBehalfRelation,
      identityDocumentKind: profile.identityDocumentKind,
      isVerified: profile.isVerified,
      verifiedOnBehalf: profile.verifiedOnBehalf,
      nidVerifiedAt: profile.nidVerifiedAt,
      creatorNidVerifiedAt: profile.creatorNidVerifiedAt,
      profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
      profileBiodataReviewedAt: profile.profileBiodataReviewedAt,
      verificationSubmittedAt:
        profile.verificationSubmittedAt?.toISOString() ?? null,
      biodataAmendmentPending,
      photos: visiblePhotos.map((photo) => this.toPhotoDto(photo)),
      nidDocuments: profile.nidDocuments.map((doc) => this.toNidDto(doc)),
      nidStatus: this.resolveNidStatus(
        profile,
        profile.nidDocuments,
        NidDocumentSubject.member,
      ),
      creatorNidStatus: isOnBehalfProfile(profile)
        ? this.resolveNidStatus(
            profile,
            profile.nidDocuments,
            NidDocumentSubject.creator,
          )
        : null,
      requiresForeignPhone,
      allowsPassportIdentity,
      contactPhone: profile.user.phone,
      phoneReviewStatus: profile.user.phoneReviewStatus,
      phoneVerifiedAt: profile.user.phoneVerifiedAt?.toISOString() ?? null,
      verificationFeedback: feedback,
    };

    return payload;
  }

  getVerificationFeedback(userId: string) {
    return this.verificationAlerts.getFeedback(userId);
  }

  async dismissVerificationAlerts(userId: string, alertIds?: string[]) {
    const result = await this.verificationAlerts.dismissAlerts(userId, alertIds);
    this.invalidateMediaSummaryCache(userId);
    return result;
  }

  async submitForVerification(userId: string) {
    const profile = await this.ensureProfile(userId);
    if (!profile.creationMode) {
      throw new BadRequestException(
        'Choose who this profile is for before submitting for verification',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        emailVerifiedAt: true,
        phone: true,
        phoneVerifiedAt: true,
        phoneReviewStatus: true,
      },
    });
    const requiresForeignPhone =
      !!user?.emailVerifiedAt &&
      (user.phoneReviewStatus != null || !user.phoneVerifiedAt);
    if (requiresForeignPhone) {
      if (!user?.phone) {
        throw new BadRequestException(
          'Add a foreign mobile number before submitting for verification',
        );
      }
      if (user.phoneReviewStatus === MediaReviewStatus.rejected) {
        throw new BadRequestException(
          'Update your foreign mobile number after rejection before resubmitting',
        );
      }
    }

    const photos = await this.prisma.profilePhoto.findMany({
      where: { profileId: profile.id },
    });
    const nidDocuments = await this.prisma.nidDocument.findMany({
      where: { profileId: profile.id },
    });

    if (!photos.some((photo) => photo.type === ProfilePhotoType.primary)) {
      throw new BadRequestException('Passport-size photo is required');
    }

    const onBehalf = isOnBehalfProfile(profile);
    const requiredSubject = onBehalf
      ? NidDocumentSubject.creator
      : NidDocumentSubject.member;
    const requiredDocs = nidDocuments.filter(
      (doc) => doc.subject === requiredSubject,
    );
    const passport = profile.identityDocumentKind === IdentityDocumentKind.passport;
    const idLabel = passport ? 'passport copy' : 'NID';

    if (!requiredDocs.some((doc) => doc.side === NidDocumentSide.front)) {
      throw new BadRequestException(
        onBehalf
          ? `Creator ${idLabel} (front) is required`
          : passport
            ? 'Passport copy is required'
            : 'NID front side is required',
      );
    }
    if (
      identityDocumentRequiresBack(profile.identityDocumentKind) &&
      !requiredDocs.some((doc) => doc.side === NidDocumentSide.back)
    ) {
      throw new BadRequestException(
        onBehalf
          ? 'Creator NID back side is required'
          : 'NID back side is required',
      );
    }

    const subjectsToCheck = onBehalf
      ? [NidDocumentSubject.creator, NidDocumentSubject.member]
      : [NidDocumentSubject.member];
    for (const subject of subjectsToCheck) {
      const subjectDocs = nidDocuments.filter((doc) => doc.subject === subject);
      if (
        subjectDocs.some((doc) => doc.status === MediaReviewStatus.rejected)
      ) {
        throw new BadRequestException(
          subject === NidDocumentSubject.creator
            ? 'Re-upload the rejected creator NID documents before resubmitting'
            : 'Re-upload your rejected NID documents before resubmitting',
        );
      }
    }

    const approvedPrimary = photos.some(
      (photo) =>
        photo.type === ProfilePhotoType.primary &&
        photo.status === MediaReviewStatus.approved,
    );
    const rejectedPrimary = photos.some(
      (photo) =>
        photo.type === ProfilePhotoType.primary &&
        photo.status === MediaReviewStatus.rejected,
    );
    const pendingPrimary = photos.some(
      (photo) =>
        photo.type === ProfilePhotoType.primary &&
        photo.status === MediaReviewStatus.pending,
    );
    if (rejectedPrimary && !approvedPrimary && !pendingPrimary) {
      throw new BadRequestException(
        'Replace the rejected passport photo before submitting',
      );
    }
    if (rejectedPrimary && approvedPrimary) {
      for (const photo of photos) {
        if (
          photo.type === ProfilePhotoType.primary &&
          photo.status === MediaReviewStatus.rejected
        ) {
          await this.deletePhotoRecord(photo.id, profile.id);
        }
      }
    }
    // Family and other photos are optional. A declined extra photo must not
    // block a verified member from submitting a biodata change.
    if (rejectedPhotoBlocksVerificationSubmit(photos)) {
      throw new BadRequestException(
        'Replace or remove rejected photos before submitting',
      );
    }

    const completion = await this.profilesService.getCompletionSummary(userId);
    if (completion.completionMissing.length > 0) {
      throw new BadRequestException(
        this.incompleteBiodataMessage(completion.completionMissing),
      );
    }

    const verifiedAt = onBehalf
      ? profile.creatorNidVerifiedAt
      : profile.nidVerifiedAt;
    const requiredSides = identityDocumentRequiresBack(
      profile.identityDocumentKind,
    )
      ? [NidDocumentSide.front, NidDocumentSide.back]
      : [NidDocumentSide.front];
    const requiredSideDocs = requiredDocs.filter((doc) =>
      requiredSides.includes(doc.side),
    );
    const allRequiredNidPending =
      requiredSideDocs.length === requiredSides.length &&
      requiredSideDocs.every((doc) => doc.status === MediaReviewStatus.pending);

    if (
      profile.profileBiodataReviewStatus === MediaReviewStatus.approved &&
      !verifiedAt &&
      allRequiredNidPending
    ) {
      await this.markVerificationSubmitted(profile.id, userId);
      void this.staffNotifications.notifyVerificationSubmission({
        profileId: profile.id,
        profileCode: profile.profileCode,
        detail: 'NID resubmit',
      });
      return {
        submitted: true,
        profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
      };
    }

    if (profile.profileBiodataReviewStatus === MediaReviewStatus.approved) {
      const pendingPrimary = photos.some(
        (photo) =>
          photo.type === ProfilePhotoType.primary &&
          photo.status === MediaReviewStatus.pending,
      );
      const pendingGallery = photos.some(
        (photo) =>
          photo.type === ProfilePhotoType.gallery &&
          photo.status === MediaReviewStatus.pending,
      );
      const pendingPhotos = pendingPrimary || pendingGallery;
      const biodataChanged = await this.hasBiodataChangesSinceApproval(
        profile.id,
      );

      // Verified members can resubmit photos or biodata edits. Unchanged
      // approved biodata stays approved so officers review only what changed.
      if (profile.isVerified || pendingPhotos || biodataChanged) {
        const pauseVerification = biodataChanged || pendingPrimary;
        const reviewUpdate = {
          ...(biodataChanged
            ? {
                profileBiodataReviewStatus: MediaReviewStatus.pending,
                profileBiodataReviewedAt: null,
                profileBiodataReviewedById: null,
              }
            : {}),
          ...(pauseVerification
            ? {
                isVerified: false,
                verifiedOnBehalf: false,
                verifiedAt: null,
                verifiedById: null,
              }
            : {}),
        };
        const updated =
          Object.keys(reviewUpdate).length > 0
            ? await this.prisma.profile.update({
                where: { id: profile.id },
                data: reviewUpdate,
                select: {
                  profileBiodataReviewStatus: true,
                },
              })
            : {
                profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
              };

        await this.markVerificationSubmitted(profile.id, userId);
        void this.staffNotifications.notifyVerificationSubmission({
          profileId: profile.id,
          profileCode: profile.profileCode,
          detail: biodataChanged
            ? pendingPhotos
              ? 'profile amendment'
              : 'biodata'
            : pendingPrimary
              ? 'passport photo'
              : 'extra photos',
        });
        return {
          submitted: true,
          profileBiodataReviewStatus: updated.profileBiodataReviewStatus,
        };
      }

      // Abroad: biodata/ID/photo already approved; only foreign phone awaits staff.
      if (
        requiresForeignPhone &&
        user?.phone &&
        user.phoneReviewStatus === MediaReviewStatus.pending
      ) {
        const hasRejectedPhoto = photos.some(
          (photo) => photo.status === MediaReviewStatus.rejected,
        );
        if (!hasRejectedPhoto) {
          await this.markVerificationSubmitted(profile.id, userId);
          void this.staffNotifications.notifyForeignPhoneSubmission({
            profileId: profile.id,
            profileCode: profile.profileCode,
          });
          return {
            submitted: true,
            profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
            message: 'Foreign mobile is queued for staff review',
          };
        }
      }

      throw new BadRequestException(
        'Re-upload any rejected documents before resubmitting for verification',
      );
    }

    if (profile.profileBiodataReviewStatus === MediaReviewStatus.pending) {
      await this.markVerificationSubmitted(profile.id, userId);
      return {
        submitted: true,
        profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
      };
    }

    const updated = await this.prisma.profile.update({
      where: { id: profile.id },
      data: {
        profileBiodataReviewStatus: MediaReviewStatus.pending,
        profileBiodataReviewedAt: null,
        profileBiodataReviewedById: null,
      },
      select: {
        profileBiodataReviewStatus: true,
      },
    });

    await this.markVerificationSubmitted(profile.id, userId);
    void this.staffNotifications.notifyVerificationSubmission({
      profileId: profile.id,
      profileCode: profile.profileCode,
      detail: 'biodata',
    });
    return {
      submitted: true,
      profileBiodataReviewStatus: updated.profileBiodataReviewStatus,
    };
  }

  private async markVerificationSubmitted(profileId: string, userId: string) {
    await this.prisma.profile.update({
      where: { id: profileId },
      data: { verificationSubmittedAt: new Date() },
    });
    this.invalidateMediaSummaryCache(userId);
  }

  private async hasBiodataChangesSinceApproval(
    profileId: string,
  ): Promise<boolean> {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: {
        familyInfo: true,
        siblings: true,
        paternalRelatives: true,
        maternalRelatives: true,
        partnerPreference: true,
      },
    });
    if (!profile) return false;

    const previous = parseStoredVerificationBiodataSnapshot(
      profile.profileBiodataApprovedSnapshot,
    );
    if (!previous) return false;

    const current = buildVerificationBiodataSnapshotFromProfile(profile);
    return (
      buildVerificationBiodataChanges(current, previous).changedPaths.length > 0
    );
  }

  private incompleteBiodataMessage(completionMissing: string[]): string {
    const labels = completionMissing.map(
      (key) => COMPLETION_MISSING_LABELS[key] ?? key,
    );
    return `Complete all required fields before submitting. Still needed: ${labels.join('; ')}`;
  }

  async uploadPhoto(
    userId: string,
    file: UploadedFile,
    type: ProfilePhotoType,
    gallerySlot?: GallerySlot,
  ) {
    this.assertPhotoFile(file);
    const profile = await this.ensureProfile(userId);

    if (type === ProfilePhotoType.primary) {
      const existingPrimaries = await this.prisma.profilePhoto.findMany({
        where: { profileId: profile.id, type: ProfilePhotoType.primary },
      });
      const approvedPrimary = existingPrimaries.find(
        (photo) => photo.status === MediaReviewStatus.approved,
      );
      const rejectedPrimary = existingPrimaries
        .filter((photo) => photo.status === MediaReviewStatus.rejected)
        .sort(
          (left, right) =>
            right.createdAt.getTime() - left.createdAt.getTime(),
        )[0];
      // Keep the passport photo already on the profile until the replacement
      // is approved. A rejected photo still has to stay, or a later rejection
      // cannot put the earlier photo back.
      const keptPrimary = approvedPrimary ?? rejectedPrimary;
      for (const photo of existingPrimaries) {
        if (keptPrimary && photo.id === keptPrimary.id) continue;
        await this.deletePhotoRecord(photo.id, profile.id);
      }
    } else {
      const slot = gallerySlot ?? 'other';
      const existingGallery = await this.repackGalleryOtherSlots(profile.id);

      if (existingGallery.length >= MAX_GALLERY_PHOTOS && slot !== 'family') {
        throw new BadRequestException(
          `You can upload up to ${MAX_GALLERY_PHOTOS} gallery photos`,
        );
      }

      const { otherPhotos, familyPhoto } = splitGalleryPhotos(existingGallery);
      if (slot === 'other' && otherPhotos.length >= MAX_GALLERY_PHOTOS - 1) {
        throw new BadRequestException(
          'You can upload up to 3 extra photos of yourself',
        );
      }

      const sortOrder = resolveGalleryUploadSortOrder(slot, existingGallery);

      if (slot === 'family' && familyPhoto) {
        await this.deletePhotoRecord(familyPhoto.id, profile.id);
      }

      const storageKey = await this.storage.save(userId, 'photos', file.buffer, file.mimetype);
      const photo = await this.prisma.profilePhoto.create({
        data: {
          profileId: profile.id,
          type,
          storageKey,
          mimeType: file.mimetype,
          fileSize: file.size,
          sortOrder,
          status: MediaReviewStatus.pending,
        },
      });

      this.invalidateMediaSummaryCache(userId);
      return this.toPhotoDto(photo);
    }

    const storageKey = await this.storage.save(userId, 'photos', file.buffer, file.mimetype);
    const photo = await this.prisma.profilePhoto.create({
      data: {
        profileId: profile.id,
        type,
        storageKey,
        mimeType: file.mimetype,
        fileSize: file.size,
        sortOrder: 0,
        status: MediaReviewStatus.pending,
      },
    });

    this.invalidateMediaSummaryCache(userId);
    return this.toPhotoDto(photo);
  }

  async deletePhoto(userId: string, photoId: string) {
    const profile = await this.ensureProfile(userId);
    const photo = await this.prisma.profilePhoto.findFirst({
      where: { id: photoId, profileId: profile.id },
    });
    if (!photo) {
      throw new NotFoundException('Photo not found');
    }
    if (
      photo.type === ProfilePhotoType.primary &&
      hasSubmittedVerificationPackage(profile) &&
      photo.status !== MediaReviewStatus.rejected
    ) {
      throw new BadRequestException(
        'Passport photo cannot be removed after submission. Replace it instead.',
      );
    }
    await this.deletePhotoRecord(photoId, profile.id);
    this.invalidateMediaSummaryCache(userId);
    if (photo.type === ProfilePhotoType.primary) {
      await this.refreshVerificationAfterPrimaryChange(profile.id, userId);
    }
    return { deleted: true };
  }

  /** Restore verification if the member drops a rejected passport-photo replacement. */
  private async refreshVerificationAfterPrimaryChange(
    profileId: string,
    userId: string,
  ) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: {
        photos: true,
        nidDocuments: true,
        user: {
          select: {
            emailVerifiedAt: true,
            phoneVerifiedAt: true,
            phoneReviewStatus: true,
          },
        },
      },
    });
    if (!profile) return;

    const isVerified = isProfileFullyVerified(profile);
    const verifiedOnBehalf = isVerified && isOnBehalfProfile(profile);
    if (
      profile.isVerified !== isVerified ||
      profile.verifiedOnBehalf !== verifiedOnBehalf
    ) {
      await this.prisma.profile.update({
        where: { id: profileId },
        data: {
          isVerified,
          verifiedOnBehalf,
          verifiedAt: isVerified ? new Date() : null,
          verifiedById: isVerified ? profile.verifiedById : null,
        },
      });
    }
    invalidateHomeBootstrapCache(userId);
    this.invalidateMediaSummaryCache(userId);
  }

  async setPrimaryPhoto(userId: string, photoId: string) {
    const profile = await this.ensureProfile(userId);
    const photo = await this.prisma.profilePhoto.findFirst({
      where: { id: photoId, profileId: profile.id },
    });
    if (!photo) {
      throw new NotFoundException('Photo not found');
    }

    const existingPrimary = await this.prisma.profilePhoto.findFirst({
      where: {
        profileId: profile.id,
        type: ProfilePhotoType.primary,
        status: MediaReviewStatus.approved,
      },
    }) ?? await this.prisma.profilePhoto.findFirst({
      where: { profileId: profile.id, type: ProfilePhotoType.primary },
    });

    if (existingPrimary && existingPrimary.id !== photo.id) {
      const remainingGallery = await this.prisma.profilePhoto.findMany({
        where: {
          profileId: profile.id,
          type: ProfilePhotoType.gallery,
          id: { not: photo.id },
        },
        select: { id: true, sortOrder: true, createdAt: true },
      });
      await this.prisma.profilePhoto.update({
        where: { id: existingPrimary.id },
        data: {
          type: ProfilePhotoType.gallery,
          sortOrder: this.nextGallerySortOrder(remainingGallery),
        },
      });
    }

    const updated = await this.prisma.profilePhoto.update({
      where: { id: photo.id },
      data: { type: ProfilePhotoType.primary, sortOrder: 0 },
    });

    this.invalidateMediaSummaryCache(userId);
    return this.toPhotoDto(updated);
  }

  async uploadNid(
    userId: string,
    file: UploadedFile,
    side: NidDocumentSide,
    subject: NidDocumentSubject = NidDocumentSubject.member,
  ) {
    this.assertNidFile(file);
    const profile = await this.ensureProfile(userId);
    if (!profile.creationMode) {
      throw new BadRequestException(
        'Choose who this profile is for before uploading NID',
      );
    }

    if (
      subject === NidDocumentSubject.creator &&
      !isOnBehalfProfile(profile)
    ) {
      throw new BadRequestException(
        'Creator NID is only required for on-behalf profiles',
      );
    }

    if (
      profile.identityDocumentKind === IdentityDocumentKind.passport &&
      side === NidDocumentSide.back
    ) {
      throw new BadRequestException(
        'Passport copy uses a single upload — switch to NID if you need front and back',
      );
    }

    const verifiedAt =
      subject === NidDocumentSubject.creator
        ? profile.creatorNidVerifiedAt
        : profile.nidVerifiedAt;

    if (verifiedAt) {
      throw new BadRequestException(
        'NID documents cannot be changed after verification',
      );
    }

    const existing = await this.prisma.nidDocument.findUnique({
      where: {
        profileId_side_subject: {
          profileId: profile.id,
          side,
          subject,
        },
      },
    });

    if (existing) {
      await this.storage.delete(existing.storageKey);
      await this.prisma.nidDocument.delete({ where: { id: existing.id } });
    }

    const storageKey = await this.storage.save(userId, 'nid', file.buffer, file.mimetype);
    const document = await this.prisma.nidDocument.create({
      data: {
        profileId: profile.id,
        side,
        subject,
        storageKey,
        mimeType: file.mimetype,
        fileSize: file.size,
        status: MediaReviewStatus.pending,
      },
    });

    await this.prisma.profile.update({
      where: { id: profile.id },
      data: {
        isVerified: false,
        verifiedOnBehalf: false,
        verifiedAt: null,
        verifiedById: null,
        ...(subject === NidDocumentSubject.creator
          ? { creatorNidVerifiedAt: null }
          : { nidVerifiedAt: null }),
      },
    });

    this.invalidateMediaSummaryCache(userId);
    return this.toNidDto(document);
  }

  async deleteNid(
    userId: string,
    side: NidDocumentSide,
    subject: NidDocumentSubject = NidDocumentSubject.member,
  ) {
    const profile = await this.ensureProfile(userId);

    const verifiedAt =
      subject === NidDocumentSubject.creator
        ? profile.creatorNidVerifiedAt
        : profile.nidVerifiedAt;

    if (verifiedAt) {
      throw new BadRequestException(
        'NID documents cannot be changed after verification',
      );
    }

    const existing = await this.prisma.nidDocument.findUnique({
      where: {
        profileId_side_subject: {
          profileId: profile.id,
          side,
          subject,
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('NID document not found');
    }

    if (
      hasSubmittedVerificationPackage(profile) &&
      existing.status !== MediaReviewStatus.rejected
    ) {
      throw new BadRequestException(
        'NID documents cannot be removed after submission. Replace a rejected document instead.',
      );
    }

    await this.storage.delete(existing.storageKey);
    await this.prisma.nidDocument.delete({ where: { id: existing.id } });

    this.invalidateMediaSummaryCache(userId);
    return { deleted: true };
  }

  async getPhotoFile(
    userId: string,
    photoId: string,
    variant: PhotoVariant = 'original',
  ) {
    const profile = await this.ensureProfile(userId);
    const photo = await this.prisma.profilePhoto.findFirst({
      where: { id: photoId, profileId: profile.id },
    });
    if (!photo || !(await this.storage.exists(photo.storageKey))) {
      throw new NotFoundException('Photo not found');
    }
    return this.photoVariants.streamOriginalOrVariant(
      photo.storageKey,
      photo.mimeType,
      variant,
    );
  }

  async getNidFile(
    userId: string,
    side: NidDocumentSide,
    subject: NidDocumentSubject = NidDocumentSubject.member,
  ) {
    const profile = await this.ensureProfile(userId);
    const document = await this.prisma.nidDocument.findUnique({
      where: {
        profileId_side_subject: {
          profileId: profile.id,
          side,
          subject,
        },
      },
    });
    if (!document || !(await this.storage.exists(document.storageKey))) {
      throw new NotFoundException('NID document not found');
    }
    return {
      stream: await this.storage.createReadStream(document.storageKey),
      mimeType: document.mimeType,
    };
  }

  private async listGalleryPhotos(profileId: string) {
    return this.prisma.profilePhoto.findMany({
      where: { profileId, type: ProfilePhotoType.gallery },
      select: { id: true, sortOrder: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async repackGalleryOtherSlots(profileId: string) {
    const existingGallery = await this.listGalleryPhotos(profileId);
    const planned = planOtherGallerySortOrders(existingGallery);
    const current = new Map(
      existingGallery.map((photo) => [photo.id, photo.sortOrder]),
    );
    for (const next of planned) {
      if (current.get(next.id) === next.sortOrder) continue;
      await this.prisma.profilePhoto.update({
        where: { id: next.id },
        data: { sortOrder: next.sortOrder },
      });
    }
    return this.listGalleryPhotos(profileId);
  }

  /** After a replacement passport photo is approved, drop the previous primary. */
  async retireSupersededPrimaryPhotos(profileId: string, keepPhotoId: string) {
    const extras = await this.prisma.profilePhoto.findMany({
      where: {
        profileId,
        type: ProfilePhotoType.primary,
        id: { not: keepPhotoId },
      },
    });
    for (const photo of extras) {
      await this.deletePhotoRecord(photo.id, profileId);
    }
  }

  private async deletePhotoRecord(photoId: string, profileId: string) {
    const photo = await this.prisma.profilePhoto.findFirst({
      where: { id: photoId, profileId },
    });
    if (!photo) {
      throw new NotFoundException('Photo not found');
    }
    await this.storage.deleteDerivedPhotos(photo.storageKey);
    await this.storage.delete(photo.storageKey);
    await this.prisma.profilePhoto.delete({ where: { id: photo.id } });
  }

  private nextGallerySortOrder(
    existing: Array<{ id: string; sortOrder: number; createdAt?: Date }>,
  ): number {
    const { otherPhotos } = splitGalleryPhotos(existing);
    if (canAddOtherGalleryPhoto(existing.length, otherPhotos)) {
      return resolveGalleryUploadSortOrder('other', existing);
    }
    try {
      return resolveGalleryUploadSortOrder('family', existing);
    } catch {
      const used = new Set(existing.map((photo) => photo.sortOrder));
      for (let order = 0; order < 10; order += 1) {
        if (!used.has(order)) {
          return order;
        }
      }
      return existing.length;
    }
  }

  private assertPhotoFile(file: UploadedFile) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Photo file is required');
    }
    const mime = sniffImageMime(file.buffer, file.mimetype);
    if (!mime || !ALLOWED_PHOTO_MIME_TYPES.has(mime)) {
      throw new BadRequestException('Photo must be JPEG, PNG, or WebP');
    }
    file.mimetype = mime;
    if (file.size > MAX_PHOTO_BYTES) {
      throw new BadRequestException('Photo must be 5 MB or smaller');
    }
  }

  private assertNidFile(file: UploadedFile) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('NID file is required');
    }
    const reported = (file.mimetype ?? '').toLowerCase();
    if (reported === 'application/pdf') {
      if (file.size > MAX_NID_BYTES) {
        throw new BadRequestException('NID file must be 5 MB or smaller');
      }
      return;
    }
    const mime = sniffImageMime(file.buffer, file.mimetype);
    if (!mime || !ALLOWED_NID_MIME_TYPES.has(mime)) {
      throw new BadRequestException('NID must be JPEG, PNG, WebP, or PDF');
    }
    file.mimetype = mime;
    if (file.size > MAX_NID_BYTES) {
      throw new BadRequestException('NID file must be 5 MB or smaller');
    }
  }

  private invalidateMediaSummaryCache(userId: string) {
    this.mediaSummaryCache.delete(userId);
    this.mediaSummaryCacheGeneration.set(
      userId,
      (this.mediaSummaryCacheGeneration.get(userId) ?? 0) + 1,
    );
    this.profilesService.invalidateMemberProfileCaches(userId);
    invalidateDiscoveryListCache(userId);
  }

  /** Drop cached /profiles/me/media after officer review or verification changes. */
  clearMediaSummaryCacheForUser(userId: string) {
    this.invalidateMediaSummaryCache(userId);
  }

  private async ensureProfileWithMedia(userId: string): Promise<ProfileWithMedia> {
    let profile = await this.prisma.profile.findUnique({
      where: { userId },
      include: profileMediaInclude,
    });

    if (!profile) {
      const profileCode = await generateUniqueProfileCode(this.prisma);
      profile = await this.prisma.profile.create({
        data: { userId, profileCode },
        include: profileMediaInclude,
      });
    }

    return profile;
  }

  private async ensureProfile(userId: string) {
    let profile = await this.prisma.profile.findUnique({ where: { userId } });
    if (!profile) {
      const profileCode = await generateUniqueProfileCode(this.prisma);
      profile = await this.prisma.profile.create({ data: { userId, profileCode } });
    }
    return profile;
  }

  private resolveNidStatus(
    profile: {
      nidVerifiedAt: Date | null;
      creatorNidVerifiedAt: Date | null;
      identityDocumentKind?: IdentityDocumentKind;
    },
    documents: {
      side: NidDocumentSide;
      status: MediaReviewStatus;
      subject: NidDocumentSubject;
    }[],
    subject: NidDocumentSubject,
  ): 'not_submitted' | 'pending' | 'verified' | 'rejected' {
    const verifiedAt =
      subject === NidDocumentSubject.creator
        ? profile.creatorNidVerifiedAt
        : profile.nidVerifiedAt;
    const scoped = documents.filter((doc) => doc.subject === subject);

    if (verifiedAt) return 'verified';
    if (scoped.length === 0) return 'not_submitted';
    if (scoped.some((doc) => doc.status === MediaReviewStatus.rejected)) {
      return 'rejected';
    }
    const front = scoped.find((doc) => doc.side === NidDocumentSide.front);
    const back = scoped.find((doc) => doc.side === NidDocumentSide.back);
    const needsBack = identityDocumentRequiresBack(profile.identityDocumentKind);
    if (!front || (needsBack && !back)) return 'not_submitted';

    if (
      front.status === MediaReviewStatus.approved &&
      (!needsBack || back?.status === MediaReviewStatus.approved)
    ) {
      return 'verified';
    }

    if (
      front.status === MediaReviewStatus.pending ||
      (needsBack && back?.status === MediaReviewStatus.pending)
    ) {
      return 'pending';
    }

    return 'not_submitted';
  }

  private toPhotoDto(photo: {
    id: string;
    type: ProfilePhotoType;
    mimeType: string;
    fileSize: number;
    sortOrder: number;
    status: MediaReviewStatus;
    createdAt: Date;
  }) {
    return {
      id: photo.id,
      type: photo.type,
      mimeType: photo.mimeType,
      fileSize: photo.fileSize,
      sortOrder: photo.sortOrder,
      status: photo.status,
      createdAt: photo.createdAt.toISOString(),
    };
  }

  private toNidDto(document: {
    id: string;
    side: NidDocumentSide;
    subject: NidDocumentSubject;
    mimeType: string;
    fileSize: number;
    status: MediaReviewStatus;
    submittedAt: Date;
    reviewedAt: Date | null;
  }) {
    return {
      id: document.id,
      side: document.side,
      subject: document.subject,
      mimeType: document.mimeType,
      fileSize: document.fileSize,
      status: document.status,
      submittedAt: document.submittedAt.toISOString(),
      reviewedAt: document.reviewedAt?.toISOString() ?? null,
    };
  }
}
