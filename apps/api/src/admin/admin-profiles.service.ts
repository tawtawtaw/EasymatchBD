import { Injectable, NotFoundException } from '@nestjs/common';
import {
  MediaReviewStatus,
  NidDocumentSubject,
  Prisma,
  ProfilePhotoType,
  StaffActivityCategory,
  UserRole as PrismaUserRole,
} from '@prisma/client';
import {
  isPaidMember,
  isStaffRole,
  isValidProfileCode,
  normalizeProfileCode,
  rejectedPhotoBlocksVerificationSubmit,
  UserRole,
} from '@easymatch/shared';
import { StaffAuditService } from '../audit/staff-audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateFamilyDto } from '../profiles/dto/update-family.dto';
import { UpdateMaritalDto } from '../profiles/dto/update-marital.dto';
import { UpdatePartnerDto } from '../profiles/dto/update-partner.dto';
import { UpdatePersonalDto } from '../profiles/dto/update-personal.dto';
import { ProfilePauseService } from '../profiles/profile-pause.service';
import { ProfilesService } from '../profiles/profiles.service';
import { buildVerificationBiodataSnapshotFromProfile } from '../verification/verification-biodata-snapshot';
import {
  hasSubmittedVerificationPackage,
  isNidIncompleteForReview,
  isVerificationPackageComplete,
  packageAwaitingMemberResubmit,
} from '../verification/verification-status';
import { VerificationService } from '../verification/verification.service';

export type AdminBiodataSection = 'personal' | 'family' | 'partner' | 'marital';

type AdminActor = { id: string; role: string };

const MEMBER_ROLES: PrismaUserRole[] = [
  PrismaUserRole.individual,
  PrismaUserRole.parent_guardian,
  PrismaUserRole.premium_member,
];

const STAFF_ROLES: PrismaUserRole[] = [
  PrismaUserRole.marriage_consultant,
  PrismaUserRole.verification_officer,
  PrismaUserRole.super_admin,
  PrismaUserRole.support_agent,
];

export type AdminProfileKind = 'member' | 'staff';

/** Primary row status for Admin/VO Profiles directory. */
export type AdminMemberLifecycleStatus =
  | 'inactive'
  | 'no_profile'
  | 'in_progress'
  | 'pending_review'
  | 'needs_changes'
  | 'verified'
  | 'paused';

export type AdminNeedsChangeReason =
  | 'biodata'
  | 'photo'
  | 'identity'
  | 'contact_phone';

export type AdminPendingReviewReason = AdminNeedsChangeReason;

export type AdminProfilesQuery = {
  page?: number;
  limit?: number;
  q?: string;
  kind?: AdminProfileKind | 'all';
  role?: string;
  includeInactive?: boolean;
  status?: AdminMemberLifecycleStatus | 'all';
};

const MEMBER_LIST_PROFILE_SELECT = {
  id: true,
  profileCode: true,
  fullName: true,
  isVerified: true,
  isPaused: true,
  creationMode: true,
  identityDocumentKind: true,
  nidVerifiedAt: true,
  creatorNidVerifiedAt: true,
  profileBiodataReviewStatus: true,
  verificationSubmittedAt: true,
  updatedAt: true,
  photos: { select: { type: true, status: true, createdAt: true } },
  nidDocuments: {
    select: { side: true, subject: true, status: true, submittedAt: true },
  },
} satisfies Prisma.ProfileSelect;

type MemberListProfile = Prisma.ProfileGetPayload<{
  select: typeof MEMBER_LIST_PROFILE_SELECT;
}>;

@Injectable()
export class AdminProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verification: VerificationService,
    private readonly profiles: ProfilesService,
    private readonly profilePause: ProfilePauseService,
    private readonly staffAudit: StaffAuditService,
  ) {}

  async getMemberProfile(profileId: string) {
    return this.verification.getSubmission(profileId);
  }

  async unpauseMember(actor: AdminActor, profileId: string, reason?: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: {
        id: true,
        userId: true,
        profileCode: true,
        isPaused: true,
        user: { select: { isActive: true } },
      },
    });
    if (!profile) {
      throw new NotFoundException('Profile not found');
    }
    if (!profile.user.isActive) {
      throw new NotFoundException('This account is no longer active');
    }

    const result = await this.profilePause.reactivateProfile(profile.userId);
    const reasonText = reason?.trim() || null;
    await this.staffAudit.log({
      actorId: actor.id,
      actorRole: actor.role,
      category: StaffActivityCategory.admin,
      action: 'profile.unpause',
      summary: `Unpaused profile ${profile.profileCode ?? profileId}${reasonText ? ` — ${reasonText}` : ''}`.slice(
        0,
        500,
      ),
      httpMethod: 'POST',
      path: `/admin/profiles/members/${profileId}/unpause`,
      entityType: 'profile',
      entityId: profileId,
      metadata: {
        profileCode: profile.profileCode,
        reason: reasonText,
        wasPaused: profile.isPaused,
      },
    });
    return result;
  }

  async updateMemberPersonal(
    actor: AdminActor,
    profileId: string,
    dto: UpdatePersonalDto,
    reason?: string,
  ) {
    return this.updateMemberSection(actor, profileId, 'personal', reason, async (userId) => {
      await this.profiles.updatePersonal(userId, dto, {
        bypassNidNameLock: true,
      });
    });
  }

  async updateMemberFamily(
    actor: AdminActor,
    profileId: string,
    dto: UpdateFamilyDto,
    reason?: string,
  ) {
    return this.updateMemberSection(actor, profileId, 'family', reason, async (userId) => {
      await this.profiles.updateFamily(userId, dto);
    });
  }

  async updateMemberPartner(
    actor: AdminActor,
    profileId: string,
    dto: UpdatePartnerDto,
    reason?: string,
  ) {
    return this.updateMemberSection(actor, profileId, 'partner', reason, async (userId) => {
      await this.profiles.updatePartner(userId, dto);
    });
  }

  async updateMemberMarital(
    actor: AdminActor,
    profileId: string,
    dto: UpdateMaritalDto,
    reason?: string,
  ) {
    return this.updateMemberSection(actor, profileId, 'marital', reason, async (userId) => {
      await this.profiles.updateMarital(userId, dto);
    });
  }

  private async updateMemberSection(
    actor: AdminActor,
    profileId: string,
    section: AdminBiodataSection,
    reason: string | undefined,
    apply: (userId: string) => Promise<void>,
  ) {
    const beforeSubmission = (await this.verification.getSubmission(
      profileId,
    )) as Record<string, unknown>;
    const userId = String(beforeSubmission.userId);
    const beforeSlice = this.sectionSlice(beforeSubmission, section);

    await apply(userId);

    // Keep verification status; refresh approved snapshot so VO change highlights stay accurate.
    await this.refreshApprovedBiodataSnapshotIfNeeded(profileId);

    const afterSubmission = (await this.verification.getSubmission(
      profileId,
    )) as Record<string, unknown>;
    const afterSlice = this.sectionSlice(afterSubmission, section);
    const changes = diffJson(beforeSlice, afterSlice);

    const profileCode =
      typeof afterSubmission.profileCode === 'string'
        ? afterSubmission.profileCode
        : profileId;
    const reasonText = reason?.trim() || null;
    const changeCount = changes.length;
    const summary = `Admin updated ${section} biodata for profile ${profileCode} (${changeCount} field${changeCount === 1 ? '' : 's'})${reasonText ? ` — ${reasonText}` : ''}`;

    await this.staffAudit.log({
      actorId: actor.id,
      actorRole: actor.role,
      category: StaffActivityCategory.admin,
      action: `biodata.admin_edit.${section}`,
      summary: summary.slice(0, 500),
      httpMethod: 'PUT',
      path: `/admin/profiles/members/${profileId}/${section}`,
      entityType: 'profile',
      entityId: profileId,
      metadata: {
        section,
        profileCode,
        reason: reasonText,
        changeCount,
        changes: changes.slice(0, 100),
        verificationKept: true,
      },
    });

    return afterSubmission;
  }

  private sectionSlice(
    submission: Record<string, unknown>,
    section: AdminBiodataSection,
  ): unknown {
    switch (section) {
      case 'personal':
        return submission.personal ?? null;
      case 'marital':
        return submission.marital ?? null;
      case 'partner':
        return submission.partnerPreference ?? null;
      case 'family':
        return {
          familyInfo: submission.familyInfo ?? null,
          siblings: submission.siblings ?? [],
          paternalRelatives: submission.paternalRelatives ?? [],
          maternalRelatives: submission.maternalRelatives ?? [],
        };
      default:
        return null;
    }
  }

  private async refreshApprovedBiodataSnapshotIfNeeded(profileId: string) {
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
    if (!profile) return;
    if (profile.profileBiodataReviewStatus !== MediaReviewStatus.approved) {
      return;
    }
    const snapshot = buildVerificationBiodataSnapshotFromProfile(profile);
    await this.prisma.profile.update({
      where: { id: profileId },
      data: {
        profileBiodataApprovedSnapshot: snapshot as Prisma.InputJsonValue,
      },
    });
  }

  async listProfiles(query: AdminProfilesQuery = {}) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 25));
    const skip = (page - 1) * limit;
    const kind = query.kind ?? 'all';
    const status = query.status ?? 'all';
    const includeInactive =
      query.includeInactive === true || status === 'inactive';

    const summaryWhere = this.buildUserWhere(
      query.q,
      kind,
      query.role,
      includeInactive,
      'all',
    );

    const listInclude = {
      profile: { select: MEMBER_LIST_PROFILE_SELECT },
      staffProfile: {
        select: {
          id: true,
          fullName: true,
          email: true,
          designation: true,
          officeDistrict: true,
          updatedAt: true,
        },
      },
      subscription: {
        select: { plan: true, isActive: true, endsAt: true },
      },
    } satisfies Prisma.UserInclude;

    // Package-complete pending vs draft uploads, and paused-with-draft-media,
    // cannot be expressed fully in SQL. These chips paginate after derive().
    if (
      status === 'pending_review' ||
      status === 'in_progress' ||
      status === 'paused'
    ) {
      const candidateWhere = this.buildUserWhere(
        query.q,
        kind,
        query.role,
        includeInactive,
        'all',
      );
      candidateWhere.isActive = true;
      candidateWhere.role = { in: MEMBER_ROLES };
      candidateWhere.profile = {
        is:
          status === 'in_progress'
            ? { isVerified: false, isPaused: false }
            : status === 'paused'
              ? { isPaused: true }
              : {},
      };
      candidateWhere.AND = [
        ...(Array.isArray(candidateWhere.AND)
          ? candidateWhere.AND
          : candidateWhere.AND
            ? [candidateWhere.AND]
            : []),
        this.withoutRejectionWhere(),
        ...(status === 'pending_review'
          ? [this.pendingReviewWhere(), this.packageSubmittedApproxWhere()]
          : []),
      ];

      const [candidates, summary] = await Promise.all([
        this.prisma.user.findMany({
          where: candidateWhere,
          include: listInclude,
          orderBy: { updatedAt: 'desc' },
        }),
        this.buildLifecycleSummary(summaryWhere, includeInactive),
      ]);

      const filtered = candidates.filter(
        (user) => this.toListItem(user).memberStatus === status,
      );

      return {
        items: filtered
          .slice(skip, skip + limit)
          .map((user) => this.toListItem(user)),
        total: filtered.length,
        page,
        limit,
        summary,
      };
    }

    const where = this.buildUserWhere(
      query.q,
      kind,
      query.role,
      includeInactive,
      status,
    );

    const [users, total, summary] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: listInclude,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
      this.buildLifecycleSummary(summaryWhere, includeInactive),
    ]);

    return {
      items: users.map((user) => this.toListItem(user)),
      total,
      page,
      limit,
      summary,
    };
  }

  async getStaffProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { staffProfile: true },
    });

    if (!user || !isStaffRole(user.role)) {
      throw new NotFoundException('Staff profile not found');
    }

    const staffProfile = user.staffProfile;

    return {
      userId: user.id,
      role: user.role,
      phone: user.phone,
      email: user.email,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
      staffProfile: staffProfile
        ? {
            id: staffProfile.id,
            fullName: staffProfile.fullName,
            email: staffProfile.email,
            employeeId: staffProfile.employeeId,
            designation: staffProfile.designation,
            officeDivision: staffProfile.officeDivision,
            officeDistrict: staffProfile.officeDistrict,
            officeAddressLine: staffProfile.officeAddressLine,
            notes: staffProfile.notes,
            createdAt: staffProfile.createdAt.toISOString(),
            updatedAt: staffProfile.updatedAt.toISOString(),
          }
        : null,
    };
  }

  private buildUserWhere(
    q: string | undefined,
    kind: AdminProfileKind | 'all',
    role: string | undefined,
    includeInactive = false,
    status: AdminMemberLifecycleStatus | 'all' = 'all',
  ): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};

    if (!includeInactive) {
      where.isActive = true;
    }

    // Lifecycle status filters apply to members only.
    const statusNeedsMembers =
      status !== 'all' && status !== 'inactive';
    if (statusNeedsMembers) {
      where.role = { in: MEMBER_ROLES };
    } else if (kind === 'member') {
      where.role = { in: MEMBER_ROLES };
    } else if (kind === 'staff') {
      where.role = { in: STAFF_ROLES };
    }

    if (role && Object.values(UserRole).includes(role as UserRole)) {
      where.role = role as PrismaUserRole;
    }

    this.applyLifecycleStatusFilter(where, status);

    const term = q?.trim();
    if (term) {
      const or: Prisma.UserWhereInput[] = [
        { phone: { contains: term } },
        { email: { contains: term, mode: 'insensitive' } },
        {
          profile: {
            fullName: { contains: term, mode: 'insensitive' },
          },
        },
        {
          staffProfile: {
            fullName: { contains: term, mode: 'insensitive' },
          },
        },
        {
          staffProfile: {
            email: { contains: term, mode: 'insensitive' },
          },
        },
      ];

      if (isValidProfileCode(term)) {
        or.push({
          profile: { profileCode: normalizeProfileCode(term) },
        });
      }

      where.OR = or;
    }

    return where;
  }

  private rejectionWhere(): Prisma.UserWhereInput {
    return {
      OR: [
        { phoneReviewStatus: MediaReviewStatus.rejected },
        {
          profile: {
            is: {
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
                            in: [
                              MediaReviewStatus.approved,
                              MediaReviewStatus.pending,
                            ],
                          },
                        },
                      },
                    },
                  ],
                },
                {
                  nidDocuments: {
                    some: { status: MediaReviewStatus.rejected },
                  },
                },
              ],
            },
          },
        },
      ],
    };
  }

  /**
   * Prefer this over `NOT: rejectionWhere()`.
   * SQL `NOT (nullable = rejected)` excludes NULL phoneReviewStatus rows.
   */
  private withoutRejectionWhere(): Prisma.UserWhereInput {
    return {
      AND: [
        {
          OR: [
            { phoneReviewStatus: null },
            { phoneReviewStatus: { not: MediaReviewStatus.rejected } },
          ],
        },
        {
          profile: {
            is: {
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
                            in: [
                              MediaReviewStatus.approved,
                              MediaReviewStatus.pending,
                            ],
                          },
                        },
                      },
                    },
                  ],
                },
                {
                  nidDocuments: {
                    none: { status: MediaReviewStatus.rejected },
                  },
                },
              ],
            },
          },
        },
      ],
    };
  }

  private pendingReviewWhere(): Prisma.UserWhereInput {
    return {
      OR: [
        { phoneReviewStatus: MediaReviewStatus.pending },
        {
          profile: {
            is: {
              OR: [
                { profileBiodataReviewStatus: MediaReviewStatus.pending },
                { photos: { some: { status: MediaReviewStatus.pending } } },
                {
                  nidDocuments: {
                    some: { status: MediaReviewStatus.pending },
                  },
                },
              ],
            },
          },
        },
      ],
    };
  }

  /** SQL approx of submit bar; exact package checks happen in collectPendingReviewReasons. */
  private packageSubmittedApproxWhere(): Prisma.UserWhereInput {
    return {
      profile: {
        is: {
          AND: [
            { photos: { some: { type: ProfilePhotoType.primary } } },
            { nidDocuments: { some: {} } },
            {
              profileBiodataReviewStatus: {
                in: [MediaReviewStatus.pending, MediaReviewStatus.approved],
              },
            },
          ],
        },
      },
    };
  }

  private withoutPendingReviewWhere(): Prisma.UserWhereInput {
    return {
      AND: [
        {
          OR: [
            { phoneReviewStatus: null },
            { phoneReviewStatus: { not: MediaReviewStatus.pending } },
          ],
        },
        {
          profile: {
            is: {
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
                {
                  nidDocuments: {
                    none: { status: MediaReviewStatus.pending },
                  },
                },
              ],
            },
          },
        },
      ],
    };
  }

  private applyLifecycleStatusFilter(
    where: Prisma.UserWhereInput,
    status: AdminMemberLifecycleStatus | 'all',
  ) {
    if (status === 'all') return;

    switch (status) {
      case 'inactive':
        where.isActive = false;
        return;
      case 'no_profile':
        where.isActive = true;
        where.profile = { is: null };
        return;
      case 'paused':
        where.isActive = true;
        where.profile = { is: { isPaused: true } };
        where.AND = [
          ...(Array.isArray(where.AND)
            ? where.AND
            : where.AND
              ? [where.AND]
              : []),
          this.withoutRejectionWhere(),
          this.withoutPendingReviewWhere(),
        ];
        return;
      case 'verified':
        where.isActive = true;
        where.profile = { is: { isVerified: true, isPaused: false } };
        where.AND = [
          ...(Array.isArray(where.AND)
            ? where.AND
            : where.AND
              ? [where.AND]
              : []),
          this.withoutRejectionWhere(),
          this.withoutPendingReviewWhere(),
        ];
        return;
      case 'needs_changes':
        where.isActive = true;
        where.profile = { is: {} };
        where.AND = [
          ...(Array.isArray(where.AND)
            ? where.AND
            : where.AND
              ? [where.AND]
              : []),
          this.rejectionWhere(),
        ];
        return;
      case 'pending_review':
        where.isActive = true;
        where.profile = { is: {} };
        where.AND = [
          ...(Array.isArray(where.AND)
            ? where.AND
            : where.AND
              ? [where.AND]
              : []),
          this.pendingReviewWhere(),
          this.withoutRejectionWhere(),
          this.packageSubmittedApproxWhere(),
        ];
        return;
      case 'in_progress':
        where.isActive = true;
        where.profile = {
          is: { isVerified: false, isPaused: false },
        };
        where.AND = [
          ...(Array.isArray(where.AND)
            ? where.AND
            : where.AND
              ? [where.AND]
              : []),
          this.withoutRejectionWhere(),
          this.withoutPendingReviewWhere(),
        ];
        return;
      default:
        return;
    }
  }

  private async buildLifecycleSummary(
    baseWhere: Prisma.UserWhereInput,
    includeInactive: boolean,
  ) {
    const memberBase: Prisma.UserWhereInput = {
      AND: [baseWhere, { role: { in: MEMBER_ROLES } }],
    };

    const [noProfile, inactive, staff, membersWithProfile] = await Promise.all([
      this.prisma.user.count({
        where: {
          AND: [memberBase, { isActive: true, profile: { is: null } }],
        },
      }),
      includeInactive
        ? this.prisma.user.count({
            where: { AND: [baseWhere, { isActive: false }] },
          })
        : Promise.resolve(0),
      this.prisma.user.count({
        where: {
          AND: [
            baseWhere,
            { role: { in: STAFF_ROLES } },
            ...(includeInactive ? [] : [{ isActive: true }]),
          ],
        },
      }),
      this.prisma.user.findMany({
        where: {
          AND: [memberBase, { isActive: true, profile: { isNot: null } }],
        },
        select: {
          isActive: true,
          phone: true,
          phoneReviewStatus: true,
          phoneVerifiedAt: true,
          emailVerifiedAt: true,
          profile: { select: MEMBER_LIST_PROFILE_SELECT },
        },
      }),
    ]);

    let inProgress = 0;
    let pendingReview = 0;
    let needsChanges = 0;
    let verified = 0;
    let paused = 0;

    for (const user of membersWithProfile) {
      const status = this.deriveMemberLifecycleStatus(
        {
          isActive: user.isActive,
          phoneReviewStatus: user.phoneReviewStatus,
          phone: user.phone,
          phoneVerifiedAt: user.phoneVerifiedAt,
          emailVerifiedAt: user.emailVerifiedAt,
        },
        user.profile,
      );
      switch (status) {
        case 'in_progress':
          inProgress += 1;
          break;
        case 'pending_review':
          pendingReview += 1;
          break;
        case 'needs_changes':
          needsChanges += 1;
          break;
        case 'verified':
          verified += 1;
          break;
        case 'paused':
          paused += 1;
          break;
        default:
          break;
      }
    }

    return {
      noProfile,
      inProgress,
      pendingReview,
      needsChanges,
      verified,
      paused,
      inactive,
      staff,
    };
  }

  private collectNeedsChangeReasons(
    user: { phoneReviewStatus: MediaReviewStatus | null },
    profile: MemberListProfile | null,
  ): AdminNeedsChangeReason[] {
    if (!profile) return [];
    const reasons: AdminNeedsChangeReason[] = [];
    if (profile.profileBiodataReviewStatus === MediaReviewStatus.rejected) {
      reasons.push('biodata');
    }
    if (rejectedPhotoBlocksVerificationSubmit(profile.photos)) {
      reasons.push('photo');
    }
    if (
      profile.nidDocuments.some((d) => d.status === MediaReviewStatus.rejected)
    ) {
      reasons.push('identity');
    }
    if (user.phoneReviewStatus === MediaReviewStatus.rejected) {
      reasons.push('contact_phone');
    }
    return reasons;
  }

  private collectPendingReviewReasons(
    user: {
      phoneReviewStatus: MediaReviewStatus | null;
      phone?: string | null;
      phoneVerifiedAt?: Date | string | null;
      emailVerifiedAt?: Date | string | null;
    },
    profile: MemberListProfile | null,
  ): AdminPendingReviewReason[] {
    if (!profile) return [];

    // Draft uploads can sit as "pending" before Submit. Only count VO-ready packages.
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
        phone: user.phone,
        phoneReviewStatus: user.phoneReviewStatus,
        phoneVerifiedAt: user.phoneVerifiedAt,
        emailVerifiedAt: user.emailVerifiedAt,
      },
    };
    if (
      !hasSubmittedVerificationPackage(packageProfile) ||
      packageAwaitingMemberResubmit(packageProfile)
    ) {
      return [];
    }
    if (
      isNidIncompleteForReview(
        packageProfile,
        profile.nidDocuments,
        NidDocumentSubject.member,
      ) ||
      (profile.creationMode === 'on_behalf' &&
        isNidIncompleteForReview(
          packageProfile,
          profile.nidDocuments,
          NidDocumentSubject.creator,
        ))
    ) {
      return ['identity'];
    }
    if (!isVerificationPackageComplete(packageProfile)) {
      return [];
    }

    const reasons: AdminPendingReviewReason[] = [];
    if (profile.profileBiodataReviewStatus === MediaReviewStatus.pending) {
      reasons.push('biodata');
    }
    if (profile.photos.some((p) => p.status === MediaReviewStatus.pending)) {
      reasons.push('photo');
    }
    if (
      profile.nidDocuments.some((d) => d.status === MediaReviewStatus.pending)
    ) {
      reasons.push('identity');
    }
    if (user.phoneReviewStatus === MediaReviewStatus.pending) {
      reasons.push('contact_phone');
    }
    return reasons;
  }

  private deriveMemberLifecycleStatus(
    user: {
      isActive: boolean;
      phoneReviewStatus: MediaReviewStatus | null;
      phone?: string | null;
      phoneVerifiedAt?: Date | string | null;
      emailVerifiedAt?: Date | string | null;
    },
    profile: MemberListProfile | null,
  ): AdminMemberLifecycleStatus | null {
    if (!user.isActive) return 'inactive';
    if (!profile) return 'no_profile';

    const rejected = this.collectNeedsChangeReasons(user, profile);
    if (rejected.length > 0) return 'needs_changes';

    const pending = this.collectPendingReviewReasons(user, profile);
    if (pending.length > 0) return 'pending_review';

    // Pause only after pending/rejected work is cleared, so VO can still find cases.
    if (profile.isPaused) return 'paused';
    if (profile.isVerified) return 'verified';
    return 'in_progress';
  }

  private toListItem(
    user: Prisma.UserGetPayload<{
      include: {
        profile: { select: typeof MEMBER_LIST_PROFILE_SELECT };
        staffProfile: {
          select: {
            id: true;
            fullName: true;
            email: true;
            designation: true;
            officeDistrict: true;
            updatedAt: true;
          };
        };
        subscription: {
          select: { plan: true; isActive: true; endsAt: true };
        };
      };
    }>,
  ) {
    const isStaff = isStaffRole(user.role);
    const phoneReviewStatus = user.phoneReviewStatus ?? null;
    const reviewUser = {
      isActive: user.isActive,
      phoneReviewStatus,
      phone: user.phone,
      phoneVerifiedAt: user.phoneVerifiedAt,
      emailVerifiedAt: user.emailVerifiedAt,
    };
    const needsChangeReasons = isStaff
      ? []
      : this.collectNeedsChangeReasons(reviewUser, user.profile);
    const pendingReviewReasons = isStaff
      ? []
      : this.collectPendingReviewReasons(reviewUser, user.profile);
    const memberStatus = isStaff
      ? null
      : this.deriveMemberLifecycleStatus(reviewUser, user.profile);

    return {
      userId: user.id,
      kind: isStaff ? ('staff' as const) : ('member' as const),
      role: user.role,
      phone: user.phone,
      email: user.email ?? user.staffProfile?.email ?? null,
      isActive: user.isActive,
      profileId: user.profile?.id ?? null,
      profileCode: user.profile?.profileCode ?? null,
      fullName: isStaff
        ? user.staffProfile?.fullName
        : user.profile?.fullName,
      designation: user.staffProfile?.designation ?? null,
      officeDistrict: user.staffProfile?.officeDistrict ?? null,
      isVerified: user.profile?.isVerified ?? null,
      isPaused: user.profile?.isPaused ?? false,
      memberStatus,
      needsChangeReasons,
      pendingReviewReasons,
      phoneReviewStatus: isStaff ? null : phoneReviewStatus,
      subscriptionPlan: user.subscription?.plan ?? 'free',
      isPaidMember: isPaidMember(user.subscription),
      updatedAt: (
        isStaff
          ? user.staffProfile?.updatedAt
          : user.profile?.updatedAt
      )?.toISOString() ?? user.updatedAt.toISOString(),
    };
  }
}

function stableSerialize(value: unknown): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(obj[key])}`).join(',')}}`;
}

function diffJson(
  before: unknown,
  after: unknown,
  path = '',
): Array<{ field: string; from: unknown; to: unknown }> {
  if (stableSerialize(before) === stableSerialize(after)) {
    return [];
  }

  const beforeIsObj =
    before !== null && typeof before === 'object' && !Array.isArray(before);
  const afterIsObj =
    after !== null && typeof after === 'object' && !Array.isArray(after);

  if (beforeIsObj || afterIsObj) {
    const beforeObj = (beforeIsObj ? before : {}) as Record<string, unknown>;
    const afterObj = (afterIsObj ? after : {}) as Record<string, unknown>;
    const keys = new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)]);
    const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
    for (const key of keys) {
      const nextPath = path ? `${path}.${key}` : key;
      changes.push(...diffJson(beforeObj[key], afterObj[key], nextPath));
    }
    return changes;
  }

  if (Array.isArray(before) || Array.isArray(after)) {
    return [
      {
        field: path || '(root)',
        from: before ?? null,
        to: after ?? null,
      },
    ];
  }

  return [
    {
      field: path || '(root)',
      from: before ?? null,
      to: after ?? null,
    },
  ];
}
