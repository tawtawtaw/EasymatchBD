import { Injectable } from '@nestjs/common';
import {
  MediaReviewStatus,
  NidDocumentSide,
  NidDocumentSubject,
  ProfilePhotoType,
  VerificationAlertType,
  type NidDocument,
  type Profile,
  type ProfilePhoto,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  hasSubmittedVerificationPackage,
  isOnBehalfProfile,
  isProfileFullyVerified,
  packageAwaitingMemberResubmit,
  requiresAbroadPhoneReview,
  type AbroadPhoneUserFields,
} from './verification-status';

export type VerificationSummaryItem = {
  category: 'biodata' | 'nid' | 'photo' | 'phone';
  labelKey: string;
  status: 'not_submitted' | 'saved' | 'pending' | 'approved' | 'rejected';
  needsAction: boolean;
  photoId?: string;
  photoType?: 'primary' | 'gallery';
};

type FeedbackProfile = Pick<
  Profile,
  | 'profileBiodataReviewStatus'
  | 'nidVerifiedAt'
  | 'creatorNidVerifiedAt'
  | 'creationMode'
  | 'isVerified'
  | 'verificationSubmittedAt'
> & {
  identityDocumentKind?: Profile['identityDocumentKind'] | null;
  photos: Array<
    Pick<ProfilePhoto, 'id' | 'type' | 'status'> & {
      createdAt?: Date | string | null;
    }
  >;
  nidDocuments: Array<
    Pick<NidDocument, 'side' | 'status' | 'subject'> & {
      submittedAt?: Date | string | null;
      createdAt?: Date | string | null;
    }
  >;
  user?: AbroadPhoneUserFields | null;
};

@Injectable()
export class VerificationAlertsService {
  constructor(private readonly prisma: PrismaService) {}

  async createAlert(
    userId: string,
    alertType: VerificationAlertType,
    options?: { officerMessage?: string; contextKey?: string },
  ) {
    const officerMessage = options?.officerMessage?.trim();
    return this.prisma.verificationAlert.create({
      data: {
        userId,
        alertType,
        officerMessage: officerMessage || null,
        contextKey: options?.contextKey ?? null,
      },
    });
  }

  async getFeedback(userId: string) {
    const [profile, alerts] = await Promise.all([
      this.prisma.profile.findUnique({
        where: { userId },
        include: {
          photos: true,
          nidDocuments: true,
          user: {
            select: {
              emailVerifiedAt: true,
              phoneVerifiedAt: true,
              phoneReviewStatus: true,
              phone: true,
            },
          },
        },
      }),
      this.loadAlerts(userId),
    ]);

    return this.buildFeedbackResponse(profile, alerts);
  }

  async getFeedbackForProfile(
    profile: FeedbackProfile | null,
    userId: string,
  ) {
    const alerts = await this.loadAlerts(userId);
    return this.buildFeedbackResponse(profile, alerts);
  }

  private async loadAlerts(userId: string) {
    return this.prisma.verificationAlert.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        alertType: true,
        officerMessage: true,
        contextKey: true,
        readAt: true,
        createdAt: true,
      },
    });
  }

  private buildFeedbackResponse(
    profile: FeedbackProfile | null,
    alerts: Array<{
      id: string;
      alertType: VerificationAlertType;
      officerMessage: string | null;
      contextKey: string | null;
      readAt: Date | null;
      createdAt: Date;
    }>,
  ) {
    const unreadCount = alerts.filter((alert) => !alert.readAt).length;

    return {
      alerts: alerts.map((alert) => ({
        id: alert.id,
        alertType: alert.alertType,
        officerMessage: alert.officerMessage,
        contextKey: alert.contextKey,
        readAt: alert.readAt?.toISOString() ?? null,
        createdAt: alert.createdAt.toISOString(),
      })),
      unreadCount,
      summary: profile ? this.buildSummary(profile) : [],
      isFullyVerified: profile ? isProfileFullyVerified(profile) : false,
      creationMode: profile?.creationMode ?? null,
      awaitingResubmit: profile ? packageAwaitingMemberResubmit(profile) : false,
    };
  }

  async dismissAlerts(userId: string, alertIds?: string[]) {
    const where = {
      userId,
      readAt: null,
      ...(alertIds?.length ? { id: { in: alertIds } } : {}),
    };

    const result = await this.prisma.verificationAlert.updateMany({
      where,
      data: { readAt: new Date() },
    });

    return { dismissed: result.count };
  }

  buildSummary(profile: FeedbackProfile): VerificationSummaryItem[] {
    const items: VerificationSummaryItem[] = [];

    items.push({
      category: 'biodata',
      labelKey: 'biodata',
      status: this.mapBiodataStatus(profile.profileBiodataReviewStatus),
      needsAction: profile.profileBiodataReviewStatus === MediaReviewStatus.rejected,
    });

    if (isOnBehalfProfile(profile)) {
      const creatorStatus = this.memberFacingStatus(
        profile,
        this.mapNidStatus(profile, NidDocumentSubject.creator),
      );
      items.push({
        category: 'nid',
        labelKey: 'creatorNid',
        status: creatorStatus,
        needsAction: creatorStatus === 'rejected',
      });

      const memberDocs = profile.nidDocuments.filter(
        (doc) => doc.subject === NidDocumentSubject.member,
      );
      const memberStatus = this.memberFacingStatus(
        profile,
        this.mapNidStatus(profile, NidDocumentSubject.member),
      );
      if (
        memberDocs.length > 0 ||
        profile.nidVerifiedAt ||
        memberStatus === 'rejected'
      ) {
        items.push({
          category: 'nid',
          labelKey: 'memberNid',
          status: memberStatus,
          needsAction: memberStatus === 'rejected',
        });
      }
    } else {
      const nidStatus = this.memberFacingStatus(
        profile,
        this.mapNidStatus(profile, NidDocumentSubject.member),
      );
      items.push({
        category: 'nid',
        labelKey: 'nid',
        status: nidStatus,
        needsAction: nidStatus === 'rejected',
      });
    }

    if (requiresAbroadPhoneReview(profile.user)) {
      const phoneStatus = this.memberFacingStatus(
        profile,
        this.mapPhoneStatus(profile.user),
      );
      items.push({
        category: 'phone',
        labelKey: 'foreignPhone',
        status: phoneStatus,
        needsAction: phoneStatus === 'rejected' || phoneStatus === 'not_submitted',
      });
    }

    const pendingPrimary = profile.photos.find(
      (photo) =>
        photo.type === ProfilePhotoType.primary &&
        photo.status === MediaReviewStatus.pending,
    );
    const approvedPrimary = profile.photos.find(
      (photo) =>
        photo.type === ProfilePhotoType.primary &&
        photo.status === MediaReviewStatus.approved,
    );
    const primary =
      pendingPrimary ??
      approvedPrimary ??
      profile.photos.find((photo) => photo.type === ProfilePhotoType.primary);
    items.push({
      category: 'photo',
      labelKey: 'photoPrimary',
      status: primary
        ? this.memberFacingStatus(profile, this.mapMediaStatus(primary.status))
        : 'not_submitted',
      needsAction: primary?.status === MediaReviewStatus.rejected,
      photoId: primary?.id,
      photoType: 'primary',
    });

    const seenGalleryPhotoIds = new Set<string>();
    for (const photo of profile.photos.filter(
      (entry) => entry.type === ProfilePhotoType.gallery,
    )) {
      if (photo.id === primary?.id || seenGalleryPhotoIds.has(photo.id)) {
        continue;
      }
      seenGalleryPhotoIds.add(photo.id);
      items.push({
        category: 'photo',
        labelKey: 'photoGallery',
        status: this.memberFacingStatus(
          profile,
          this.mapMediaStatus(photo.status),
        ),
        needsAction: photo.status === MediaReviewStatus.rejected,
        photoId: photo.id,
        photoType: 'gallery',
      });
    }

    return items;
  }

  /** Uploaded files stay saved until the member submits the package. */
  private memberFacingStatus(
    profile: FeedbackProfile,
    status: VerificationSummaryItem['status'],
  ): VerificationSummaryItem['status'] {
    if (status === 'pending' && !hasSubmittedVerificationPackage(profile)) {
      return 'saved';
    }
    return status;
  }

  private mapPhoneStatus(
    user: AbroadPhoneUserFields | null | undefined,
  ): VerificationSummaryItem['status'] {
    if (!user?.phone) return 'not_submitted';
    if (user.phoneReviewStatus === MediaReviewStatus.approved) return 'approved';
    if (user.phoneReviewStatus === MediaReviewStatus.rejected) return 'rejected';
    return 'pending';
  }

  private mapBiodataStatus(
    status: MediaReviewStatus | null,
  ): VerificationSummaryItem['status'] {
    if (!status) return 'not_submitted';
    if (status === MediaReviewStatus.approved) return 'approved';
    if (status === MediaReviewStatus.rejected) return 'rejected';
    return 'pending';
  }

  private mapMediaStatus(
    status: MediaReviewStatus,
  ): VerificationSummaryItem['status'] {
    if (status === MediaReviewStatus.approved) return 'approved';
    if (status === MediaReviewStatus.rejected) return 'rejected';
    return 'pending';
  }

  private mapNidStatus(
    profile: Pick<
      Profile,
      'nidVerifiedAt' | 'creatorNidVerifiedAt' | 'creationMode'
    > & {
      identityDocumentKind?: Profile['identityDocumentKind'] | null;
      nidDocuments: Pick<NidDocument, 'side' | 'status' | 'subject'>[];
    },
    subject: NidDocumentSubject,
  ): VerificationSummaryItem['status'] {
    const verifiedAt =
      subject === NidDocumentSubject.creator
        ? profile.creatorNidVerifiedAt
        : profile.nidVerifiedAt;
    const scoped = profile.nidDocuments.filter((doc) => doc.subject === subject);
    const needsBack = profile.identityDocumentKind !== 'passport';

    if (verifiedAt) return 'approved';
    if (scoped.length === 0) return 'not_submitted';
    if (scoped.some((doc) => doc.status === MediaReviewStatus.rejected)) {
      return 'rejected';
    }

    const front = scoped.find((doc) => doc.side === NidDocumentSide.front);
    const back = scoped.find((doc) => doc.side === NidDocumentSide.back);
    if (!front || (needsBack && !back)) return 'not_submitted';

    if (
      front.status === MediaReviewStatus.approved &&
      (!needsBack || back?.status === MediaReviewStatus.approved)
    ) {
      return 'approved';
    }

    if (
      front.status === MediaReviewStatus.pending ||
      (needsBack && back?.status === MediaReviewStatus.pending)
    ) {
      return 'pending';
    }

    return 'not_submitted';
  }
}
