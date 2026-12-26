import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import {
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  Prisma,
  ProfileCreationMode,
  ProfilePhotoType,
  VerificationAlertType,
} from '@prisma/client';
import {
  buildVerificationBiodataChanges,
  isOnBehalfProfile,
  PROFILE_CREATION_MODES,
  type PhotoVariant,
} from '@easymatch/shared';
import { AuthService } from '../auth/auth.service';
import {
  MEMBER_INCOMING_PUSH,
  PUSH_CHANNEL_VERIFICATION,
  PushNotificationService,
} from '../push/push-notification.service';
import {
  biodataAuditExportInclude,
  buildAuditBiodataExport,
} from '../profiles/biodata-audit-export';
import { MediaService } from '../profiles/media.service';
import { ProfilesService } from '../profiles/profiles.service';
import { PrivacyFieldsService } from '../privacy/privacy-fields.service';
import { PrismaService } from '../prisma/prisma.service';
import { PhotoVariantService } from '../storage/photo-variant.service';
import { StorageService } from '../storage/storage.service';
import { VerificationAlertsService } from './verification-alerts.service';
import {
  approvedBiodataSnapshotForRejectRestore,
  buildVerificationBiodataSnapshotFromProfile,
  parseStoredVerificationBiodataSnapshot,
  restoreApprovedBiodataSnapshot,
} from './verification-biodata-snapshot';
import { StaffAssistedService } from './staff-assisted.service';
import { invalidateHomeBootstrapCache } from '../discovery/discovery-home-bootstrap-cache';
import {
  hasSubmittedVerificationPackage,
  isEligibleForVerificationQueue,
  isNidIncompleteForReview,
  isNidReadyForReview,
  isProfileFullyVerified,
} from './verification-status';

const reviewerSelect = {
  id: true,
  role: true,
  email: true,
  phone: true,
  staffProfile: { select: { fullName: true } },
  profile: { select: { fullName: true } },
} satisfies Prisma.UserSelect;

const submissionInclude = {
  user: {
    select: {
      id: true,
      phone: true,
      phoneVerifiedAt: true,
      phoneReviewStatus: true,
      phoneReviewedAt: true,
      email: true,
      emailVerifiedAt: true,
      isActive: true,
      phoneReviewedBy: { select: reviewerSelect },
    },
  },
  familyInfo: true,
  siblings: true,
  paternalRelatives: true,
  maternalRelatives: true,
  partnerPreference: true,
  profileBiodataReviewedBy: { select: reviewerSelect },
  verifiedBy: { select: reviewerSelect },
  photos: {
    orderBy: [{ type: 'asc' as const }, { sortOrder: 'asc' as const }],
    include: { reviewedBy: { select: reviewerSelect } },
  },
  nidDocuments: {
    orderBy: { side: 'asc' as const },
    include: { reviewedBy: { select: reviewerSelect } },
  },
} satisfies Prisma.ProfileInclude;

type ReviewerRecord = {
  id: string;
  role: string;
  email: string | null;
  phone: string | null;
  staffProfile: { fullName: string | null } | null;
  profile: { fullName: string | null } | null;
};

function toReviewerDto(reviewer: ReviewerRecord | null | undefined) {
  if (!reviewer) return null;
  return {
    id: reviewer.id,
    name:
      reviewer.staffProfile?.fullName?.trim() ||
      reviewer.profile?.fullName?.trim() ||
      reviewer.email ||
      reviewer.phone ||
      null,
    role: reviewer.role,
  };
}

type ReviewWriteOptions = {
  notifyMember?: boolean;
  finalize?: boolean;
  reviewerId?: string;
};

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly photoVariants: PhotoVariantService,
    private readonly verificationAlerts: VerificationAlertsService,
    private readonly privacyFields: PrivacyFieldsService,
    @Inject(forwardRef(() => AuthService))
    private readonly authService: AuthService,
    @Inject(forwardRef(() => MediaService))
    private readonly mediaService: MediaService,
    @Inject(forwardRef(() => ProfilesService))
    private readonly profiles: ProfilesService,
    private readonly pushNotifications: PushNotificationService,
    @Inject(forwardRef(() => StaffAssistedService))
    private readonly staffAssisted: StaffAssistedService,
  ) {}

  async getQueue(filters?: {
    q?: string;
    creationMode?: string;
    gender?: string;
  }) {
    const q = filters?.q?.trim();
    const creationModeRaw = filters?.creationMode?.trim();
    const creationMode = PROFILE_CREATION_MODES.includes(
      creationModeRaw as (typeof PROFILE_CREATION_MODES)[number],
    )
      ? (creationModeRaw as ProfileCreationMode)
      : undefined;
    const gender = filters?.gender?.trim();

    const profiles = await this.prisma.profile.findMany({
      where: {
        AND: [
          { user: { isActive: true } },
          // Candidate set: anything with reviewable work. Incomplete packages
          // (not fully submitted) are removed after load via package-complete checks.
          {
            OR: [
              { profileBiodataReviewStatus: MediaReviewStatus.pending },
              { photos: { some: { status: MediaReviewStatus.pending } } },
              {
                nidDocuments: {
                  some: { status: MediaReviewStatus.pending },
                },
              },
              {
                user: {
                  phoneReviewStatus: MediaReviewStatus.pending,
                  phone: { not: null },
                },
              },
            ],
          },
          // Approximate submit bar in SQL so drafts without primary/ID stay out of the fetch.
          { photos: { some: { type: ProfilePhotoType.primary } } },
          { nidDocuments: { some: {} } },
          ...(creationMode ? [{ creationMode }] : []),
          ...(gender ? [{ gender }] : []),
          ...(q
            ? [
                {
                  OR: [
                    {
                      profileCode: {
                        contains: q,
                        mode: 'insensitive' as const,
                      },
                    },
                    {
                      fullName: {
                        contains: q,
                        mode: 'insensitive' as const,
                      },
                    },
                    {
                      user: {
                        is: {
                          phone: { contains: q },
                        },
                      },
                    },
                  ],
                },
              ]
            : []),
        ],
      },
      include: {
        user: {
          select: {
            id: true,
            phone: true,
            phoneReviewStatus: true,
            phoneVerifiedAt: true,
            email: true,
            emailVerifiedAt: true,
          },
        },
        photos: {
          orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
        },
        nidDocuments: true,
      },
      orderBy: { updatedAt: 'desc' },
    });

    return profiles
      .filter((profile) =>
        isEligibleForVerificationQueue({
          creationMode: profile.creationMode,
          nidVerifiedAt: profile.nidVerifiedAt,
          creatorNidVerifiedAt: profile.creatorNidVerifiedAt,
          profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
          verificationSubmittedAt: profile.verificationSubmittedAt,
          identityDocumentKind: profile.identityDocumentKind,
          photos: profile.photos,
          nidDocuments: profile.nidDocuments,
          user: profile.user,
        }),
      )
      .map((profile) => ({
        profileId: profile.id,
        profileCode: profile.profileCode,
        userId: profile.userId,
        fullName: profile.fullName,
        phone: profile.user.phone,
        email: profile.user.email,
        phonePendingReview:
          profile.user.phoneReviewStatus === MediaReviewStatus.pending,
        gender: profile.gender,
        isVerified: profile.isVerified,
        verifiedOnBehalf: profile.verifiedOnBehalf,
        creationMode: profile.creationMode,
        onBehalfRelation: profile.onBehalfRelation,
        identityDocumentKind: profile.identityDocumentKind,
        nidVerifiedAt: profile.nidVerifiedAt?.toISOString() ?? null,
        creatorNidVerifiedAt:
          profile.creatorNidVerifiedAt?.toISOString() ?? null,
        pendingPhotoCount: profile.photos.filter(
          (photo) => photo.status === MediaReviewStatus.pending,
        ).length,
        nidReadyForReview: isNidReadyForReview(
          profile,
          profile.nidDocuments,
          NidDocumentSubject.member,
        ),
        nidIncomplete: isNidIncompleteForReview(
          profile,
          profile.nidDocuments,
          NidDocumentSubject.member,
        ),
        creatorNidReadyForReview: isOnBehalfProfile(profile)
          ? isNidReadyForReview(
              profile,
              profile.nidDocuments,
              NidDocumentSubject.creator,
            )
          : false,
        creatorNidIncomplete: isOnBehalfProfile(profile)
          ? isNidIncompleteForReview(
              profile,
              profile.nidDocuments,
              NidDocumentSubject.creator,
            )
          : false,
        biodataPending:
          profile.profileBiodataReviewStatus === MediaReviewStatus.pending,
        updatedAt: profile.updatedAt.toISOString(),
      }));
  }

  /**
   * Standalone foreign-phone queue for edits after biodata is already approved.
   * New profile submissions (biodata pending) are reviewed in the main queue only.
   */
  async getPhoneQueue() {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        phoneReviewStatus: MediaReviewStatus.pending,
        phone: { not: null },
        profile: {
          profileBiodataReviewStatus: MediaReviewStatus.approved,
        },
      },
      select: {
        id: true,
        phone: true,
        email: true,
        phoneReviewStatus: true,
        updatedAt: true,
        profile: {
          select: {
            id: true,
            profileCode: true,
            fullName: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });

    return users.map((user) => ({
      userId: user.id,
      phone: user.phone,
      email: user.email,
      phoneReviewStatus: user.phoneReviewStatus,
      profileId: user.profile?.id ?? null,
      profileCode: user.profile?.profileCode ?? null,
      fullName: user.profile?.fullName ?? null,
      updatedAt: user.updatedAt.toISOString(),
    }));
  }

  async reviewPhone(
    userId: string,
    decision: 'approved' | 'rejected',
    officerMessage?: string,
    options?: ReviewWriteOptions,
  ) {
    const notifyMember = options?.notifyMember !== false;
    const finalize = options?.finalize !== false;
    const reviewerId = options?.reviewerId;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        phone: true,
        phoneReviewStatus: true,
        profile: { select: { id: true } },
      },
    });
    if (!user || !user.isActive) {
      throw new NotFoundException('User not found');
    }
    if (!user.phone) {
      throw new BadRequestException('Member has not submitted a contact phone');
    }
    if (user.phoneReviewStatus !== MediaReviewStatus.pending) {
      throw new BadRequestException('Contact phone is not pending review');
    }
    if (decision === 'rejected') {
      this.requireRejectionMessage(officerMessage);
    }

    const now = new Date();
    await this.prisma.user.update({
      where: { id: userId },
      data:
        decision === 'approved'
          ? {
              phoneVerifiedAt: now,
              phoneReviewStatus: MediaReviewStatus.approved,
              phoneReviewedAt: now,
              phoneReviewedById: reviewerId ?? null,
            }
          : {
              phoneVerifiedAt: null,
              phoneReviewStatus: MediaReviewStatus.rejected,
              phoneReviewedAt: now,
              phoneReviewedById: reviewerId ?? null,
            },
    });

    this.authService.clearSessionCache(userId);

    await this.verificationAlerts.createAlert(
      userId,
      (decision === 'approved'
        ? 'phone_approved'
        : 'phone_rejected') as VerificationAlertType,
      {
        officerMessage:
          decision === 'rejected' ? officerMessage?.trim() : undefined,
      },
    );

    if (finalize && user.profile?.id) {
      await this.finalizeReview(user.profile.id, userId, reviewerId);
    }

    if (notifyMember && decision === 'rejected') {
      void this.notifyVerificationActionRequired(
        userId,
        officerMessage?.trim() ||
          'Your foreign mobile number was rejected. Update it on Photos & Verification.',
      );
    }

    return {
      userId,
      decision,
      phone: user.phone,
      phoneVerifiedAt:
        decision === 'approved' ? now.toISOString() : null,
      phoneReviewStatus:
        decision === 'approved'
          ? MediaReviewStatus.approved
          : MediaReviewStatus.rejected,
    };
  }

  async getSubmission(profileId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: submissionInclude,
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    const currentSnapshot = buildVerificationBiodataSnapshotFromProfile(profile);
    const previousSnapshot = parseStoredVerificationBiodataSnapshot(
      profile.profileBiodataApprovedSnapshot,
    );
    const biodataChanges = buildVerificationBiodataChanges(
      currentSnapshot,
      previousSnapshot,
    );

    const verificationFeedback =
      await this.verificationAlerts.getFeedbackForProfile(
        {
          profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
          nidVerifiedAt: profile.nidVerifiedAt,
          creatorNidVerifiedAt: profile.creatorNidVerifiedAt,
          creationMode: profile.creationMode,
          isVerified: profile.isVerified,
          verificationSubmittedAt: profile.verificationSubmittedAt,
          identityDocumentKind: profile.identityDocumentKind,
          photos: profile.photos,
          nidDocuments: profile.nidDocuments,
          user: profile.user,
        },
        profile.userId,
      );

    return {
      profileId: profile.id,
      profileCode: profile.profileCode,
      userId: profile.userId,
      createdAt: profile.createdAt.toISOString(),
      updatedAt: profile.updatedAt.toISOString(),
      phone: profile.user.phone,
      phoneVerifiedAt: profile.user.phoneVerifiedAt?.toISOString() ?? null,
      phoneReviewStatus: profile.user.phoneReviewStatus,
      phoneReviewedAt: profile.user.phoneReviewedAt?.toISOString() ?? null,
      phoneReviewedBy: toReviewerDto(profile.user.phoneReviewedBy),
      email: profile.user.email,
      identityDocumentKind: profile.identityDocumentKind,
      isVerified: profile.isVerified,
      isPaused: profile.isPaused,
      pausedAt: profile.pausedAt?.toISOString() ?? null,
      verifiedAt: profile.verifiedAt?.toISOString() ?? null,
      verifiedBy: toReviewerDto(profile.verifiedBy),
      verifiedOnBehalf: profile.verifiedOnBehalf,
      creationMode: profile.creationMode,
      onBehalfRelation: profile.onBehalfRelation,
      createdByStaffId: profile.createdByStaffId,
      consentNote: profile.consentNote,
      consentedAt: profile.consentedAt?.toISOString() ?? null,
      staffInviteSmsSentAt: profile.staffInviteSmsSentAt?.toISOString() ?? null,
      nidVerifiedAt: profile.nidVerifiedAt?.toISOString() ?? null,
      creatorNidVerifiedAt: profile.creatorNidVerifiedAt?.toISOString() ?? null,
      profileBiodataReviewStatus: profile.profileBiodataReviewStatus,
      profileBiodataReviewedAt:
        profile.profileBiodataReviewedAt?.toISOString() ?? null,
      profileBiodataReviewedBy: toReviewerDto(profile.profileBiodataReviewedBy),
      verificationFeedback,
      nidReadyForReview: isNidReadyForReview(
        profile,
        profile.nidDocuments,
        NidDocumentSubject.member,
      ),
      nidIncomplete: isNidIncompleteForReview(
        profile,
        profile.nidDocuments,
        NidDocumentSubject.member,
      ),
      creatorNidReadyForReview: isOnBehalfProfile(profile)
        ? isNidReadyForReview(
            profile,
            profile.nidDocuments,
            NidDocumentSubject.creator,
          )
        : false,
      creatorNidIncomplete: isOnBehalfProfile(profile)
        ? isNidIncompleteForReview(
            profile,
            profile.nidDocuments,
            NidDocumentSubject.creator,
          )
        : false,
      personal: {
        fullName: profile.fullName,
        gender: profile.gender,
        dateOfBirth: profile.dateOfBirth?.toISOString() ?? null,
        maritalStatus: profile.maritalStatus,
        divorceDetails: profile.divorceDetails,
        childrenCount: profile.childrenCount,
        heightUnit: profile.heightUnit,
        heightCm: profile.heightCm,
        weightKg: profile.weightKg,
        complexion: profile.complexion,
        hasDisability: profile.hasDisability,
        disabilityInfo: profile.disabilityInfo,
        religion: profile.religion,
        hasBeard: profile.hasBeard,
        prayerPractice: profile.prayerPractice,
        hijabPractice: profile.hijabPractice,
        smokingHabit: profile.smokingHabit,
        educationMedium: profile.educationMedium,
        highestDegree: profile.highestDegree,
        additionalEducationQualifications:
          profile.additionalEducationQualifications,
        institution: profile.institution,
        educationYear: profile.educationYear,
        educationSubject: profile.educationSubject,
        occupation: profile.occupation,
        company: profile.company,
        designation: profile.designation,
        monthlyIncomeRange: profile.monthlyIncomeRange,
        currentCountry: profile.currentCountry,
        currentDivision: profile.currentDivision,
        currentDistrict: profile.currentDistrict,
        currentUpazila: profile.currentUpazila,
        currentCityTown: profile.currentCityTown,
        currentAddressLine: profile.currentAddressLine,
        permanentCountry: profile.permanentCountry,
        permanentDivision: profile.permanentDivision,
        permanentDistrict: profile.permanentDistrict,
        permanentUpazila: profile.permanentUpazila,
        permanentCityTown: profile.permanentCityTown,
        permanentAddressLine: profile.permanentAddressLine,
        permanentSameAsCurrent: profile.permanentSameAsCurrent,
        biography: profile.biography,
        hobbies: profile.hobbies,
        interests: profile.interests,
        introduction: profile.introduction,
      },
      marital: {
        expectedMarriageTimeline: profile.expectedMarriageTimeline,
        dowryExpectation: profile.dowryExpectation,
        weddingCeremonyPreference: profile.weddingCeremonyPreference,
        expectedParenthoodTimeline: profile.expectedParenthoodTimeline,
        livingArrangements: profile.livingArrangements,
        livingArrangementsOther: profile.livingArrangementsOther,
        expectedKabinAmountMinBdt: profile.expectedKabinAmountMinBdt,
        expectedKabinAmountMaxBdt: profile.expectedKabinAmountMaxBdt,
      },
      familyInfo: profile.familyInfo
        ? {
            fatherName: profile.familyInfo.fatherName,
            fatherIsAlive: profile.familyInfo.fatherIsAlive,
            fatherEducation: profile.familyInfo.fatherEducation,
            fatherProfession: profile.familyInfo.fatherProfession,
            motherName: profile.familyInfo.motherName,
            motherIsAlive: profile.familyInfo.motherIsAlive,
            motherEducation: profile.familyInfo.motherEducation,
            motherProfession: profile.familyInfo.motherProfession,
            familyType: profile.familyInfo.familyType,
            familyStatus: profile.familyInfo.familyStatus,
            familyValues: profile.familyInfo.familyValues,
            familyAssets: profile.familyInfo.familyAssets,
          }
        : null,
      siblings: profile.siblings.map((sibling) => ({
        relationship: sibling.relationship,
        name: sibling.name,
        education: sibling.education,
        profession: sibling.profession,
        maritalStatus: sibling.maritalStatus,
        spouseName: sibling.spouseName,
        spouseEducation: sibling.spouseEducation,
        spouseProfession: sibling.spouseProfession,
      })),
      paternalRelatives: profile.paternalRelatives.map((relative) => ({
        relation: relative.relation,
        name: relative.name,
        education: relative.education,
        profession: relative.profession,
      })),
      maternalRelatives: profile.maternalRelatives.map((relative) => ({
        relation: relative.relation,
        name: relative.name,
        education: relative.education,
        profession: relative.profession,
      })),
      partnerPreference: profile.partnerPreference
        ? {
            ageMin: profile.partnerPreference.ageMin,
            ageMax: profile.partnerPreference.ageMax,
            heightUnit: profile.partnerPreference.heightUnit,
            heightMinCm: profile.partnerPreference.heightMinCm,
            heightMaxCm: profile.partnerPreference.heightMaxCm,
            weightMinKg: profile.partnerPreference.weightMinKg,
            weightMaxKg: profile.partnerPreference.weightMaxKg,
            preferredDistricts: profile.partnerPreference.preferredDistricts,
            minimumEducation: profile.partnerPreference.minimumEducation,
            preferredProfession: profile.partnerPreference.preferredProfession,
            beardPreference: profile.partnerPreference.beardPreference,
            prayerPreference: profile.partnerPreference.prayerPreference,
            hijabPreference: profile.partnerPreference.hijabPreference,
            maritalStatusPref: profile.partnerPreference.maritalStatusPref,
            additionalNotes: profile.partnerPreference.additionalNotes,
          }
        : null,
      photos: profile.photos.map((photo) => ({
        id: photo.id,
        type: photo.type,
        mimeType: photo.mimeType,
        fileSize: photo.fileSize,
        sortOrder: photo.sortOrder,
        status: photo.status,
        createdAt: photo.createdAt.toISOString(),
        reviewedAt: photo.reviewedAt?.toISOString() ?? null,
        reviewedBy: toReviewerDto(photo.reviewedBy),
      })),
      nidDocuments: profile.nidDocuments.map((doc) => ({
        id: doc.id,
        side: doc.side,
        subject: doc.subject,
        mimeType: doc.mimeType,
        fileSize: doc.fileSize,
        status: doc.status,
        submittedAt: doc.submittedAt.toISOString(),
        reviewedAt: doc.reviewedAt?.toISOString() ?? null,
        reviewedBy: toReviewerDto(doc.reviewedBy),
      })),
      biodataChanges,
      ...(await this.profiles.getCompletionSummary(profile.userId)),
    };
  }

  async exportAuditBiodata(profileId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: biodataAuditExportInclude,
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    const rules = await this.privacyFields.listAll();
    return buildAuditBiodataExport(
      profile,
      rules.map((row) => ({
        fieldKey: row.fieldKey,
        isShareable: row.isShareable,
        minPrivacyLevel: row.minPrivacyLevel,
      })),
    );
  }

  /**
   * Officers may delete a member's gallery photo: "your other" or family.
   * The primary passport photo cannot be removed here.
   */
  async removeOtherPhoto(photoId: string) {
    const photo = await this.prisma.profilePhoto.findUnique({
      where: { id: photoId },
      include: {
        profile: {
          select: { id: true, userId: true, user: { select: { isActive: true } } },
        },
      },
    });

    if (!photo) {
      throw new NotFoundException('Photo not found');
    }
    if (!photo.profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }
    if (photo.type !== ProfilePhotoType.gallery) {
      throw new BadRequestException(
        'Only gallery photos can be removed. The main photo must stay on the profile.',
      );
    }

    // Hard-delete DB row + storage objects (not a soft/browser-only hide).
    await this.mediaService.deletePhoto(photo.profile.userId, photoId);
    await this.finalizeReview(photo.profileId, photo.profile.userId);

    return { deleted: true, profileId: photo.profileId };
  }

  async reviewPhoto(
    photoId: string,
    decision: 'approved' | 'rejected',
    officerMessage?: string,
    options?: ReviewWriteOptions,
  ) {
    const notifyMember = options?.notifyMember !== false;
    const finalize = options?.finalize !== false;
    const reviewerId = options?.reviewerId;
    const photo = await this.prisma.profilePhoto.findUnique({
      where: { id: photoId },
      include: {
        profile: {
          select: {
            id: true,
            userId: true,
            profileBiodataReviewStatus: true,
            verificationSubmittedAt: true,
            user: { select: { isActive: true } },
          },
        },
      },
    });

    if (!photo) {
      throw new NotFoundException('Photo not found');
    }
    if (!photo.profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    if (photo.status !== MediaReviewStatus.pending) {
      throw new BadRequestException('Photo has already been reviewed');
    }

    const status =
      decision === 'approved'
        ? MediaReviewStatus.approved
        : MediaReviewStatus.rejected;

    if (decision === 'rejected') {
      this.requireRejectionMessage(officerMessage);
    } else if (
      !hasSubmittedVerificationPackage({
        profileBiodataReviewStatus: photo.profile.profileBiodataReviewStatus,
        verificationSubmittedAt: photo.profile.verificationSubmittedAt,
      })
    ) {
      throw new BadRequestException(
        'Member has not submitted the profile yet. Approve photos after biodata is submitted.',
      );
    }

    const now = new Date();
    const updated = await this.prisma.profilePhoto.update({
      where: { id: photoId },
      data: {
        status,
        reviewedAt: now,
        reviewedById: reviewerId ?? null,
      },
    });

    if (photo.type === ProfilePhotoType.primary) {
      if (decision === 'approved') {
        await this.mediaService.retireSupersededPrimaryPhotos(
          photo.profile.id,
          photo.id,
        );
      } else {
        const previousPrimaries = await this.prisma.profilePhoto.findMany({
          where: {
            profileId: photo.profile.id,
            type: ProfilePhotoType.primary,
            id: { not: photo.id },
          },
          select: { id: true, status: true, createdAt: true },
        });
        const keptPrimary =
          previousPrimaries.find(
            (entry) => entry.status === MediaReviewStatus.approved,
          ) ??
          [...previousPrimaries].sort(
            (left, right) =>
              right.createdAt.getTime() - left.createdAt.getTime(),
          )[0];
        if (keptPrimary) {
          // Put the earlier passport photo back after the replacement is declined.
          await this.mediaService.retireSupersededPrimaryPhotos(
            photo.profile.id,
            keptPrimary.id,
          );
        }
      }
    }

    const alertType = this.photoAlertType(photo.type, decision);
    await this.verificationAlerts.createAlert(photo.profile.userId, alertType, {
      officerMessage:
        decision === 'rejected' ? officerMessage?.trim() : undefined,
      contextKey: decision === 'rejected' ? photoId : undefined,
    });
    if (notifyMember && decision === 'rejected') {
      void this.notifyVerificationActionRequired(
        photo.profile.userId,
        'A verification officer rejected one of your photos. Open Photos & Verification to review.',
      );
    }
    if (finalize) {
      await this.finalizeReview(updated.profileId, photo.profile.userId, reviewerId);
    }

    return {
      id: updated.id,
      status: updated.status,
      profileId: updated.profileId,
    };
  }

  async reviewProfileBiodata(
    profileId: string,
    decision: 'approved' | 'rejected',
    officerMessage?: string,
    options?: ReviewWriteOptions,
  ) {
    const notifyMember = options?.notifyMember !== false;
    const finalize = options?.finalize !== false;
    const reviewerId = options?.reviewerId;
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: submissionInclude,
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    if (profile.profileBiodataReviewStatus !== MediaReviewStatus.pending) {
      throw new BadRequestException(
        'Profile biodata is not pending review or has already been reviewed',
      );
    }

    if (decision === 'rejected') {
      this.requireRejectionMessage(officerMessage);
    }

    const now = new Date();
    const approvedSnapshot =
      decision === 'approved'
        ? buildVerificationBiodataSnapshotFromProfile(profile)
        : undefined;
    // A declined amendment on a previously approved profile puts the last
    // approved biodata back, the same way a declined passport photo does.
    const restoreSnapshot =
      decision === 'rejected'
        ? approvedBiodataSnapshotForRejectRestore(
            profile.profileBiodataApprovedSnapshot,
          )
        : null;
    const status =
      decision === 'approved' || restoreSnapshot
        ? MediaReviewStatus.approved
        : MediaReviewStatus.rejected;

    await this.prisma.$transaction(async (tx) => {
      if (restoreSnapshot) {
        await restoreApprovedBiodataSnapshot(tx, profileId, restoreSnapshot);
      }
      await tx.profile.update({
        where: { id: profileId },
        data: {
          profileBiodataReviewStatus: status,
          profileBiodataReviewedAt: now,
          profileBiodataReviewedById: reviewerId ?? null,
          ...(approvedSnapshot
            ? {
                profileBiodataApprovedSnapshot:
                  approvedSnapshot as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
    });

    if (restoreSnapshot) {
      this.profiles.invalidateMemberProfileCaches(profile.userId);
      this.mediaService.clearMediaSummaryCacheForUser(profile.userId);
    }

    await this.verificationAlerts.createAlert(
      profile.userId,
      decision === 'approved'
        ? VerificationAlertType.biodata_approved
        : VerificationAlertType.biodata_rejected,
      {
        officerMessage:
          decision === 'rejected' ? officerMessage?.trim() : undefined,
        contextKey: decision === 'rejected' ? profileId : undefined,
      },
    );
    if (notifyMember && decision === 'rejected') {
      void this.notifyVerificationActionRequired(
        profile.userId,
        'Your profile biodata was rejected. Open Photos & Verification to review the officer feedback.',
      );
    }
    if (finalize) {
      await this.finalizeReview(profileId, profile.userId, reviewerId);
    }

    return {
      profileId,
      decision,
      profileBiodataReviewStatus: status,
      profileBiodataReviewedAt: now.toISOString(),
      isVerified: await this.getIsVerified(profileId),
    };
  }

  async reviewNid(
    profileId: string,
    decision: 'approved' | 'rejected',
    subject: NidDocumentSubject = NidDocumentSubject.member,
    officerMessage?: string,
    options?: ReviewWriteOptions,
  ) {
    const notifyMember = options?.notifyMember !== false;
    const finalize = options?.finalize !== false;
    const reviewerId = options?.reviewerId;
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: {
        nidDocuments: true,
        user: { select: { isActive: true } },
      },
    });

    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    if (
      subject === NidDocumentSubject.creator &&
      !isOnBehalfProfile(profile)
    ) {
      throw new BadRequestException('This profile does not have creator NID');
    }

    const verifiedAt =
      subject === NidDocumentSubject.creator
        ? profile.creatorNidVerifiedAt
        : profile.nidVerifiedAt;

    if (verifiedAt) {
      throw new BadRequestException('NID is already verified');
    }

    const nidReady = isNidReadyForReview(
      profile,
      profile.nidDocuments,
      subject,
    );
    const nidIncomplete = isNidIncompleteForReview(
      profile,
      profile.nidDocuments,
      subject,
    );
    if (decision === 'approved' && !nidReady) {
      throw new BadRequestException(
        profile.identityDocumentKind === 'passport'
          ? 'Passport copy must be uploaded before review'
          : 'Both NID front and back must be uploaded before review',
      );
    }
    if (decision === 'rejected' && !nidReady && !nidIncomplete) {
      throw new BadRequestException(
        profile.identityDocumentKind === 'passport'
          ? 'Passport copy must be uploaded before review'
          : 'Both NID front and back must be uploaded before review',
      );
    }

    if (decision === 'rejected') {
      this.requireRejectionMessage(officerMessage);
    }
    if (!hasSubmittedVerificationPackage(profile)) {
      throw new BadRequestException(
        'Member has not submitted the profile yet. Review NID after biodata is submitted.',
      );
    }

    const now = new Date();
    const status =
      decision === 'approved'
        ? MediaReviewStatus.approved
        : MediaReviewStatus.rejected;

    await this.prisma.$transaction([
      this.prisma.nidDocument.updateMany({
        where: { profileId, subject },
        data: { status, reviewedAt: now, reviewedById: reviewerId ?? null },
      }),
      this.prisma.profile.update({
        where: { id: profileId },
        data:
          decision === 'approved'
            ? subject === NidDocumentSubject.creator
              ? { creatorNidVerifiedAt: now }
              : { nidVerifiedAt: now }
            : subject === NidDocumentSubject.creator
              ? { creatorNidVerifiedAt: null }
              : { nidVerifiedAt: null },
      }),
    ]);

    await this.verificationAlerts.createAlert(
      profile.userId,
      decision === 'approved'
        ? VerificationAlertType.nid_approved
        : VerificationAlertType.nid_rejected,
      {
        officerMessage:
          decision === 'rejected' ? officerMessage?.trim() : undefined,
        contextKey: `${profileId}:${subject}`,
      },
    );
    if (notifyMember && decision === 'rejected') {
      void this.notifyVerificationActionRequired(
        profile.userId,
        subject === NidDocumentSubject.creator
          ? 'Your creator NID documents were rejected. Open Photos & Verification to upload clearer images.'
          : isOnBehalfProfile(profile)
            ? 'The member NID documents were rejected. Open Photos & Verification to upload clearer images.'
            : 'Your NID documents were rejected. Open Photos & Verification to upload clearer images.',
      );
    }
    if (finalize) {
      await this.finalizeReview(profileId, profile.userId, reviewerId);
    }

    return {
      profileId,
      subject,
      decision,
      nidVerifiedAt:
        subject === NidDocumentSubject.member && decision === 'approved'
          ? now.toISOString()
          : null,
      creatorNidVerifiedAt:
        subject === NidDocumentSubject.creator && decision === 'approved'
          ? now.toISOString()
          : null,
      isVerified: await this.getIsVerified(profileId),
      verifiedOnBehalf: await this.getVerifiedOnBehalf(profileId),
    };
  }

  async reviewBatch(
    profileId: string,
    input: {
      photos?: Array<{
        photoId: string;
        decision: 'approved' | 'rejected';
        officerMessage?: string;
      }>;
      biodata?: {
        decision: 'approved' | 'rejected';
        officerMessage?: string;
      };
      nid?: Array<{
        subject: 'member' | 'creator';
        decision: 'approved' | 'rejected';
        officerMessage?: string;
      }>;
      phone?: {
        decision: 'approved' | 'rejected';
        officerMessage?: string;
      };
    },
    reviewerId?: string,
  ) {
    const photos = input.photos ?? [];
    const nid = input.nid ?? [];
    if (
      photos.length === 0 &&
      !input.biodata &&
      nid.length === 0 &&
      !input.phone
    ) {
      throw new BadRequestException(
        'Approve or reject at least one item before finishing the review',
      );
    }

    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        userId: true,
        creationMode: true,
        identityDocumentKind: true,
        nidVerifiedAt: true,
        creatorNidVerifiedAt: true,
        profileBiodataReviewStatus: true,
        verificationSubmittedAt: true,
        user: {
          select: {
            isActive: true,
            phone: true,
            phoneReviewStatus: true,
          },
        },
        photos: { select: { id: true, status: true } },
        nidDocuments: {
          select: { side: true, status: true, subject: true },
        },
      },
    });
    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new ForbiddenException('This account is no longer active');
    }

    const photoIds = new Set<string>();
    for (const photo of photos) {
      if (photoIds.has(photo.photoId)) {
        throw new BadRequestException('Each photo can be reviewed only once');
      }
      photoIds.add(photo.photoId);
      if (!profile.photos.some((entry) => entry.id === photo.photoId)) {
        throw new BadRequestException('Photo does not belong to this profile');
      }
    }

    const nidSubjects = new Set<string>();
    for (const item of nid) {
      if (nidSubjects.has(item.subject)) {
        throw new BadRequestException('Each NID set can be reviewed only once');
      }
      nidSubjects.add(item.subject);
    }

    const decisionStatus = (decision: 'approved' | 'rejected') =>
      decision === 'approved'
        ? MediaReviewStatus.approved
        : MediaReviewStatus.rejected;

    if (input.phone) {
      if (input.phone.decision === 'rejected') {
        this.requireRejectionMessage(input.phone.officerMessage);
      }
      if (!profile.user.phone) {
        throw new BadRequestException('Member has not submitted a contact phone');
      }
      if (
        profile.user.phoneReviewStatus !== MediaReviewStatus.pending &&
        profile.user.phoneReviewStatus !== decisionStatus(input.phone.decision)
      ) {
        throw new BadRequestException('Contact phone is not pending review');
      }
    }

    for (const photo of photos) {
      const current = profile.photos.find((entry) => entry.id === photo.photoId);
      if (photo.decision === 'rejected') {
        this.requireRejectionMessage(photo.officerMessage);
      }
      if (
        current?.status !== MediaReviewStatus.pending &&
        current?.status !== decisionStatus(photo.decision)
      ) {
        throw new BadRequestException('Photo has already been reviewed');
      }
      if (
        photo.decision === 'approved' &&
        current?.status === MediaReviewStatus.pending &&
        !hasSubmittedVerificationPackage(profile)
      ) {
        throw new BadRequestException(
          'Member has not submitted the profile yet. Approve photos after biodata is submitted.',
        );
      }
    }

    if (input.biodata) {
      if (input.biodata.decision === 'rejected') {
        this.requireRejectionMessage(input.biodata.officerMessage);
      }
      if (
        profile.profileBiodataReviewStatus !== MediaReviewStatus.pending &&
        profile.profileBiodataReviewStatus !==
          decisionStatus(input.biodata.decision)
      ) {
        throw new BadRequestException(
          'Profile biodata is not pending review or has already been reviewed',
        );
      }
    }

    for (const item of nid) {
      const subject =
        item.subject === 'creator'
          ? NidDocumentSubject.creator
          : NidDocumentSubject.member;
      if (
        subject === NidDocumentSubject.creator &&
        !isOnBehalfProfile(profile)
      ) {
        throw new BadRequestException('This profile does not have creator NID');
      }
      if (item.decision === 'rejected') {
        this.requireRejectionMessage(item.officerMessage);
      }
      const wanted = decisionStatus(item.decision);
      const sides =
        profile.identityDocumentKind === 'passport'
          ? [NidDocumentSide.front]
          : [NidDocumentSide.front, NidDocumentSide.back];
      const alreadyApplied = sides.every((side) =>
        profile.nidDocuments.some(
          (doc) =>
            doc.subject === subject &&
            doc.side === side &&
            doc.status === wanted,
        ),
      );
      if (alreadyApplied) {
        continue;
      }
      if (!isNidReadyForReview(profile, profile.nidDocuments, subject)) {
        throw new BadRequestException(
          profile.identityDocumentKind === 'passport'
            ? 'Passport copy must be uploaded before review'
            : 'Both NID front and back must be uploaded before review',
        );
      }
      if (
        item.decision === 'approved' &&
        !hasSubmittedVerificationPackage(profile)
      ) {
        throw new BadRequestException(
          'Member has not submitted the profile yet. Approve NID after biodata is submitted.',
        );
      }
    }

    const silent = { notifyMember: false, finalize: false, reviewerId };
    let rejectedCount = 0;

    if (
      input.phone &&
      profile.user.phoneReviewStatus === MediaReviewStatus.pending
    ) {
      await this.reviewPhone(
        profile.userId,
        input.phone.decision,
        input.phone.officerMessage,
        silent,
      );
      if (input.phone.decision === 'rejected') rejectedCount += 1;
    }

    for (const photo of photos) {
      const current = profile.photos.find((entry) => entry.id === photo.photoId);
      if (current?.status !== MediaReviewStatus.pending) {
        continue;
      }
      await this.reviewPhoto(
        photo.photoId,
        photo.decision,
        photo.officerMessage,
        silent,
      );
      if (photo.decision === 'rejected') rejectedCount += 1;
    }

    if (
      input.biodata &&
      profile.profileBiodataReviewStatus === MediaReviewStatus.pending
    ) {
      await this.reviewProfileBiodata(
        profileId,
        input.biodata.decision,
        input.biodata.officerMessage,
        silent,
      );
      if (input.biodata.decision === 'rejected') rejectedCount += 1;
    }

    for (const item of nid) {
      const subject =
        item.subject === 'creator'
          ? NidDocumentSubject.creator
          : NidDocumentSubject.member;
      const nidReady = isNidReadyForReview(
        profile,
        profile.nidDocuments,
        subject,
      );
      const nidIncomplete = isNidIncompleteForReview(
        profile,
        profile.nidDocuments,
        subject,
      );
      if (!nidReady && !(item.decision === 'rejected' && nidIncomplete)) {
        continue;
      }
      await this.reviewNid(
        profileId,
        item.decision,
        subject,
        item.officerMessage,
        silent,
      );
      if (item.decision === 'rejected') rejectedCount += 1;
    }

    await this.finalizeReview(profileId, profile.userId, reviewerId);

    if (rejectedCount > 0) {
      void this.notifyVerificationActionRequired(
        profile.userId,
        rejectedCount === 1
          ? 'A verification officer rejected an item on your profile. Open Photos & Verification to review.'
          : 'A verification officer rejected more than one item on your profile. Open Photos & Verification to review.',
      );
    }

    return this.getSubmission(profileId);
  }

  async getPhotoFile(
    profileId: string,
    photoId: string,
    variant: PhotoVariant = 'original',
  ) {
    const photo = await this.prisma.profilePhoto.findFirst({
      where: { id: photoId, profileId },
      include: { profile: { select: { userId: true } } },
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
    profileId: string,
    side: NidDocumentSide,
    subject: NidDocumentSubject = NidDocumentSubject.member,
  ) {
    const document = await this.prisma.nidDocument.findUnique({
      where: {
        profileId_side_subject: { profileId, side, subject },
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

  private requireRejectionMessage(officerMessage?: string) {
    if (!officerMessage?.trim()) {
      throw new BadRequestException(
        'A rejection explanation is required for the member',
      );
    }
  }

  private photoAlertType(
    type: ProfilePhotoType,
    decision: 'approved' | 'rejected',
  ): VerificationAlertType {
    if (type === ProfilePhotoType.primary) {
      return decision === 'approved'
        ? VerificationAlertType.photo_approved_primary
        : VerificationAlertType.photo_rejected_primary;
    }
    return decision === 'approved'
      ? VerificationAlertType.photo_approved_gallery
      : VerificationAlertType.photo_rejected_gallery;
  }

  private async finalizeReview(
    profileId: string,
    userId: string,
    reviewerId?: string,
  ) {
    const before = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { isVerified: true },
    });
    await this.recomputeIsVerified(profileId, reviewerId);
    const after = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { isVerified: true },
    });
    if (!before?.isVerified && after?.isVerified) {
      await this.verificationAlerts.createAlert(
        userId,
        VerificationAlertType.profile_fully_verified,
      );
      void this.notifyProfileVerified(userId);
      void this.staffAssisted.sendInviteSmsIfNeeded(profileId);
    }

    if (before?.isVerified !== after?.isVerified) {
      this.authService.clearSessionCache(userId);
    }
    invalidateHomeBootstrapCache(userId);
    this.mediaService.clearMediaSummaryCacheForUser(userId);
  }

  private async notifyProfileVerified(userId: string) {
    try {
      await this.pushNotifications.sendToUser(userId, {
        title: 'Profile verified',
        body: 'Your profile is fully verified. You can now explore matches and upgrade membership.',
        data: { type: 'verification' },
        channelId: PUSH_CHANNEL_VERIFICATION,
        ...MEMBER_INCOMING_PUSH,
      });
    } catch {
      // Push delivery must not block verification flow.
    }
  }

  private async notifyVerificationActionRequired(userId: string, body: string) {
    try {
      await this.pushNotifications.sendToUser(userId, {
        title: 'Verification update',
        body,
        data: { type: 'verification' },
        channelId: PUSH_CHANNEL_VERIFICATION,
        ...MEMBER_INCOMING_PUSH,
      });
    } catch {
      // Push delivery must not block verification flow.
    }
  }

  private async recomputeIsVerified(profileId: string, reviewerId?: string) {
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
          verifiedById: isVerified ? (reviewerId ?? null) : null,
        },
      });
    }
  }

  private async getVerifiedOnBehalf(profileId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { verifiedOnBehalf: true },
    });
    return profile?.verifiedOnBehalf ?? false;
  }

  private async getIsVerified(profileId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { isVerified: true },
    });
    return profile?.isVerified ?? false;
  }
}
