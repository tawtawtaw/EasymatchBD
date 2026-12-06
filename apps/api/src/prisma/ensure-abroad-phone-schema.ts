import { Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Idempotent DDL for abroad phone review + passport identity kind.
 * Prisma migrate deploy can fail on the pooler (CREATE TYPE / ALTER TYPE),
 * leaving auth/me and verification queries 500ing for every signed-in user.
 */
const STATEMENTS = [
  `DO $ensure$ BEGIN
     CREATE TYPE "IdentityDocumentKind" AS ENUM ('nid', 'passport');
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phoneReviewStatus" "MediaReviewStatus"`,
  `ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "identityDocumentKind" "IdentityDocumentKind" NOT NULL DEFAULT 'nid'`,
  `ALTER TYPE "VerificationAlertType" ADD VALUE IF NOT EXISTS 'phone_approved'`,
  `ALTER TYPE "VerificationAlertType" ADD VALUE IF NOT EXISTS 'phone_rejected'`,
] as const;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function applyStatements(
  client: PrismaClient,
  label: string,
  logger: Logger,
) {
  for (const sql of STATEMENTS) {
    await client.$executeRawUnsafe(sql);
  }
  logger.log(`Abroad phone/passport schema is in place (${label})`);
}

export async function ensureAbroadPhoneSchema(
  client: PrismaClient,
  logger: Logger,
): Promise<void> {
  try {
    await applyStatements(client, 'DATABASE_URL', logger);
    return;
  } catch (error) {
    logger.warn(
      `Abroad phone schema ensure via DATABASE_URL failed: ${errorMessage(error)}`,
    );
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const directUrl = process.env.DIRECT_URL?.trim();
  if (!directUrl || directUrl === databaseUrl) {
    logger.error(
      'Abroad phone/passport columns are missing and could not be added. Run prisma migrate deploy against DIRECT_URL.',
    );
    return;
  }

  const admin = new PrismaClient({
    datasources: { db: { url: directUrl } },
  });
  try {
    await admin.$connect();
    await applyStatements(admin, 'DIRECT_URL', logger);
  } catch (error) {
    logger.error(
      `Abroad phone schema ensure via DIRECT_URL failed: ${errorMessage(error)}`,
    );
  } finally {
    await admin.$disconnect();
  }
}
