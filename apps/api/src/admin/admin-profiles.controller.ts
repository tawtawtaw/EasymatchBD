import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '@easymatch/shared';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { StaffAuditService } from '../audit/staff-audit.service';
import { parseDiscoveryFilters } from '../discovery/discovery-filters';
import { UpdateFamilyDto } from '../profiles/dto/update-family.dto';
import { UpdateMaritalDto } from '../profiles/dto/update-marital.dto';
import { UpdatePartnerDto } from '../profiles/dto/update-partner.dto';
import { UpdatePersonalDto } from '../profiles/dto/update-personal.dto';
import { AdminBiodataCsvExportService } from './admin-biodata-csv-export.service';
import { parseBiodataExportLifecycleStatus } from './admin-biodata-export-lifecycle';
import {
  AdminProfilesService,
  type AdminMemberLifecycleStatus,
  type AdminProfileKind,
} from './admin-profiles.service';

const MEMBER_STATUS_FILTERS: Array<AdminMemberLifecycleStatus | 'all'> = [
  'all',
  'verified',
  'pending_review',
  'needs_changes',
  'in_progress',
  'no_profile',
  'paused',
  'inactive',
];

const ADMIN_PROFILE_VIEW_ROLES = [
  UserRole.SUPER_ADMIN,
  UserRole.VERIFICATION_OFFICER,
] as const;

@Controller('admin/profiles')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_PROFILE_VIEW_ROLES)
export class AdminProfilesController {
  constructor(
    private readonly adminProfiles: AdminProfilesService,
    private readonly biodataCsvExport: AdminBiodataCsvExportService,
    private readonly staffAudit: StaffAuditService,
  ) {}

  @Get('export.csv')
  @Roles(UserRole.SUPER_ADMIN)
  async exportBiodataCsv(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const filters = parseDiscoveryFilters(query);
    const locale = query.locale?.trim() === 'bn' ? 'bn' : 'en';
    const lifecycleStatus = parseBiodataExportLifecycleStatus(query.status);
    const { csv, rowCount, truncated } = await this.biodataCsvExport.exportCsv(
      filters,
      locale,
      lifecycleStatus,
    );
    await this.staffAudit.logBiodataCsvExport(
      user,
      filters,
      rowCount,
      truncated,
      lifecycleStatus,
    );
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `easymatch-biodata-${filters.gender}-${lifecycleStatus}-${stamp}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Export-Row-Count', String(rowCount));
    res.setHeader('X-Export-Truncated', truncated ? 'true' : 'false');
    res.send(csv);
  }

  @Get('members/:profileId')
  getMemberProfile(@Param('profileId') profileId: string) {
    return this.adminProfiles.getMemberProfile(profileId);
  }

  @Post('members/:profileId/unpause')
  unpauseMember(
    @CurrentUser() user: AuthUser,
    @Param('profileId') profileId: string,
    @Body() body?: { reason?: string },
  ) {
    return this.adminProfiles.unpauseMember(user, profileId, body?.reason);
  }

  @Put('members/:profileId/personal')
  @Roles(UserRole.SUPER_ADMIN)
  updateMemberPersonal(
    @CurrentUser() user: AuthUser,
    @Param('profileId') profileId: string,
    @Body() dto: UpdatePersonalDto,
    @Query('reason') reason?: string,
  ) {
    return this.adminProfiles.updateMemberPersonal(user, profileId, dto, reason);
  }

  @Put('members/:profileId/family')
  @Roles(UserRole.SUPER_ADMIN)
  updateMemberFamily(
    @CurrentUser() user: AuthUser,
    @Param('profileId') profileId: string,
    @Body() dto: UpdateFamilyDto,
    @Query('reason') reason?: string,
  ) {
    return this.adminProfiles.updateMemberFamily(user, profileId, dto, reason);
  }

  @Put('members/:profileId/partner')
  @Roles(UserRole.SUPER_ADMIN)
  updateMemberPartner(
    @CurrentUser() user: AuthUser,
    @Param('profileId') profileId: string,
    @Body() dto: UpdatePartnerDto,
    @Query('reason') reason?: string,
  ) {
    return this.adminProfiles.updateMemberPartner(user, profileId, dto, reason);
  }

  @Put('members/:profileId/marital')
  @Roles(UserRole.SUPER_ADMIN)
  updateMemberMarital(
    @CurrentUser() user: AuthUser,
    @Param('profileId') profileId: string,
    @Body() dto: UpdateMaritalDto,
    @Query('reason') reason?: string,
  ) {
    return this.adminProfiles.updateMemberMarital(user, profileId, dto, reason);
  }

  @Get('staff/:userId')
  getStaffProfile(@Param('userId') userId: string) {
    return this.adminProfiles.getStaffProfile(userId);
  }

  @Get()
  listProfiles(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('kind') kind?: AdminProfileKind | 'all',
    @Query('role') role?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('status') status?: string,
  ) {
    const normalizedStatus = (status ?? 'all').trim().toLowerCase();
    return this.adminProfiles.listProfiles({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      q,
      kind: kind === 'member' || kind === 'staff' || kind === 'all' ? kind : 'all',
      role,
      includeInactive: includeInactive === 'true' || includeInactive === '1',
      status: MEMBER_STATUS_FILTERS.includes(
        normalizedStatus as AdminMemberLifecycleStatus | 'all',
      )
        ? (normalizedStatus as AdminMemberLifecycleStatus | 'all')
        : 'all',
    });
  }
}
