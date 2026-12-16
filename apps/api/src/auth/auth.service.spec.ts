import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { EmailService } from '../staff/email.service';
import { AuthService } from './auth.service';
import { RoleAssignmentService } from './role-assignment.service';
import { SMS_PROVIDER } from './sms/sms.provider';

describe('AuthService', () => {
  let service: AuthService;

  const prisma = {
    user: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  const redis = {
    get: jest.fn(),
    getDel: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    incr: jest.fn(),
    expire: jest.fn(),
  };

  const jwt = {
    signAsync: jest.fn().mockResolvedValue('test-token'),
  };

  const sms = {
    sendOtp: jest.fn().mockResolvedValue(undefined),
  };

  const emailService = {
    sendOrThrow: jest.fn().mockResolvedValue({ mode: 'console' }),
  };

  const roleAssignment = {
    resolveRoleForPhone: jest.fn().mockReturnValue(undefined),
    resolveRoleForEmail: jest.fn().mockReturnValue(undefined),
    isAllowlistedStaffPhone: jest.fn().mockReturnValue(false),
    isAllowlistedStaffEmail: jest.fn().mockReturnValue(false),
    syncUserRole: jest.fn().mockResolvedValue('individual'),
    syncRoleForLoadedUser: jest.fn().mockResolvedValue('individual'),
  };

  const profiles = {
    getCompletionSummary: jest.fn().mockResolvedValue({
      completionPercent: 0,
      completionMissing: [],
    }),
  };

  const legalService = {
    getCurrentVersion: jest.fn().mockResolvedValue('1.0'),
  };

  const config = {
    get: jest.fn((key: string, defaultValue?: unknown) => {
      const values: Record<string, unknown> = {
        OTP_TTL_SECONDS: 300,
        OTP_RATE_LIMIT: 3,
        OTP_RATE_WINDOW_SECONDS: 900,
        TRUSTED_DEVICE_DAYS: 30,
        NODE_ENV: 'development',
        SMS_PROVIDER: 'console',
      };
      return values[key] ?? defaultValue;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    redis.incr.mockResolvedValue(1);
    roleAssignment.isAllowlistedStaffEmail.mockReturnValue(false);
    roleAssignment.isAllowlistedStaffPhone.mockReturnValue(false);
    roleAssignment.resolveRoleForEmail.mockReturnValue(undefined);
    roleAssignment.resolveRoleForPhone.mockReturnValue(undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [AuthService],
    })
      .useMocker((token) => {
        if (token === PrismaService) return prisma;
        if (token === RedisService) return redis;
        if (token === JwtService) return jwt;
        if (token === ConfigService) return config;
        if (token === RoleAssignmentService) return roleAssignment;
        if (token === SMS_PROVIDER) return sms;
        if (token === EmailService) return emailService;
        if (typeof token === 'function' && token.name === 'ProfilesService') {
          return profiles;
        }
        if (typeof token === 'function' && token.name === 'LegalService') {
          return legalService;
        }
        if (
          typeof token === 'function' &&
          token.name === 'SubscriptionAccessService'
        ) {
          return { primePaidMember: jest.fn() };
        }
        if (
          typeof token === 'function' &&
          token.name === 'AuthUserCacheService'
        ) {
          return { set: jest.fn(), get: jest.fn(), invalidate: jest.fn() };
        }
        if (
          typeof token === 'function' &&
          token.name === 'MemberCacheWarmupService'
        ) {
          return { warm: jest.fn() };
        }
        return {};
      })
      .compile();

    service = module.get(AuthService);
  });

  it('rejects invalid phone numbers', async () => {
    await expect(service.sendOtp('12345')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('sends OTP for valid phone numbers', async () => {
    const result = await service.sendOtp('01712345678');

    expect(result.phone).toBe('+8801712345678');
    expect(redis.set).toHaveBeenCalled();
    expect(sms.sendOtp).toHaveBeenCalled();
    expect(result.devOtp).toHaveLength(6);
  });

  it('sends email OTP for international members', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const request = {
      headers: { 'cf-ipcountry': 'AE' },
    } as never;

    const result = await service.sendEmailOtp('nrb@example.com', {
      purpose: 'member',
      outsideBangladeshConfirmed: true,
      request,
    });

    expect(result.email).toBe('nrb@example.com');
    expect(emailService.sendOrThrow).toHaveBeenCalled();
    expect(result.devOtp).toHaveLength(6);
  });

  it('rejects new email OTP without outside-Bangladesh confirmation', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      service.sendEmailOtp('nrb@example.com', {
        purpose: 'member',
        outsideBangladeshConfirmed: false,
        request: { headers: { 'cf-ipcountry': 'AE' } } as never,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks new email OTP from Bangladesh request country', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const request = {
      headers: { 'cf-ipcountry': 'BD' },
    } as never;

    await expect(
      service.sendEmailOtp('local@example.com', {
        purpose: 'member',
        outsideBangladeshConfirmed: true,
        request,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows new email OTP when request country is unknown after abroad attestation', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const result = await service.sendEmailOtp('nrb@example.com', {
      purpose: 'member',
      outsideBangladeshConfirmed: true,
      request: { headers: {} } as never,
    });

    expect(result.email).toBe('nrb@example.com');
    expect(emailService.sendOrThrow).toHaveBeenCalled();
  });

  it('allows existing email members to request OTP from Bangladesh without attestation', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-email-1',
      isActive: true,
      role: 'individual',
    });
    const request = {
      headers: { 'cf-ipcountry': 'BD' },
    } as never;

    const result = await service.sendEmailOtp('nrb@example.com', {
      purpose: 'member',
      outsideBangladeshConfirmed: false,
      request,
    });

    expect(result.email).toBe('nrb@example.com');
    expect(result.devOtp).toHaveLength(6);
  });

  it('sends staff email OTP only for allowlisted emails', async () => {
    roleAssignment.isAllowlistedStaffEmail.mockReturnValue(true);

    const result = await service.sendEmailOtp('admin@example.com', {
      purpose: 'staff',
      outsideBangladeshConfirmed: false,
    });

    expect(result.email).toBe('admin@example.com');
    expect(emailService.sendOrThrow).toHaveBeenCalled();
  });

  it('rejects staff email OTP for non-allowlisted emails', async () => {
    roleAssignment.isAllowlistedStaffEmail.mockReturnValue(false);

    await expect(
      service.sendEmailOtp('random@example.com', {
        purpose: 'staff',
        outsideBangladeshConfirmed: false,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects invalid OTP codes', async () => {
    redis.getDel.mockResolvedValue('123456');

    await expect(
      service.verifyOtp('01712345678', '000000'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('creates a user on first successful verification', async () => {
    redis.getDel.mockResolvedValue('123456');
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockResolvedValue({
      id: 'user-1',
      phone: '+8801712345678',
      email: null,
      role: 'individual',
      isActive: true,
      phoneVerifiedAt: new Date(),
      subscription: { plan: 'free', isActive: true },
      profile: null,
    });

    const result = await service.verifyOtp('01712345678', '123456');

    expect(result.isNewUser).toBe(true);
    expect(result.accessToken).toBe('test-token');
    expect(prisma.user.upsert).toHaveBeenCalled();
  });
});
