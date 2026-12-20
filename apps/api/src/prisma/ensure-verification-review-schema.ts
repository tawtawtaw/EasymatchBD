import { Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Idempotent DDL for verification reviewer fields and the submit stamp.
 * Prisma migrate deploy can fail on the pooler, and Profile findMany then
 * 500s while count(*) still works.
 */
const STATEMENTS = [
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phoneReviewedAt" TIMESTAMP(3)`,
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phoneReviewedById" TEXT`,
  `ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "profileBiodataReviewedById" TEXT`,
  `ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "verificationSubmittedAt" TIMESTAMP(3)`,
  `ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3)`,
  `ALTER TABLE "Profile" ADD COLUMN IF NOT EXISTS "verifiedById" TEXT`,
  `ALTER TABLE "ProfilePhoto" ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3)`,
  `ALTER TABLE "ProfilePhoto" ADD COLUMN IF NOT EXISTS "reviewedById" TEXT`,
  `ALTER TABLE "NidDocument" ADD COLUMN IF NOT EXISTS "reviewedById" TEXT`,
  `DO $ensure$ BEGIN
     ALTER TABLE "User"
       ADD CONSTRAINT "User_phoneReviewedById_fkey"
       FOREIGN KEY ("phoneReviewedById") REFERENCES "User"("id")
       ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  `DO $ensure$ BEGIN
     ALTER TABLE "Profile"
       ADD CONSTRAINT "Profile_profileBiodataReviewedById_fkey"
       FOREIGN KEY ("profileBiodataReviewedById") REFERENCES "User"("id")
       ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  `DO $ensure$ BEGIN
     ALTER TABLE "Profile"
       ADD CONSTRAINT "Profile_verifiedById_fkey"
       FOREIGN KEY ("verifiedById") REFERENCES "User"("id")
       ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  `DO $ensure$ BEGIN
     ALTER TABLE "ProfilePhoto"
       ADD CONSTRAINT "ProfilePhoto_reviewedById_fkey"
       FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
       ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  `DO $ensure$ BEGIN
     ALTER TABLE "NidDocument"
       ADD CONSTRAINT "NidDocument_reviewedById_fkey"
       FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
       ON DELETE SET NULL ON UPDATE CASCADE;
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $ensure$`,
  // Only stamp profiles that never received the column backfill.
  `UPDATE "Profile"
     SET "verificationSubmittedAt" = NOW()
     WHERE "verificationSubmittedAt" IS NULL
       AND "profileBiodataReviewStatus" IN ('pending', 'approved', 'rejected')`,
  `UPDATE "ProfilePhoto"
     SET "reviewedAt" = "updatedAt"
     WHERE status <> 'pending' AND "reviewedAt" IS NULL`,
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
  logger.log(`Verification review schema is in place (${label})`);
}

export async function ensureVerificationReviewSchema(
  client: PrismaClient,
  logger: Logger,
): Promise<void> {
  try {
    await applyStatements(client, 'DATABASE_URL', logger);
    return;
  } catch (error) {
    logger.warn(
      `Verification review schema ensure via DATABASE_URL failed: ${errorMessage(error)}`,
    );
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  const directUrl = process.env.DIRECT_URL?.trim();
  if (!directUrl || directUrl === databaseUrl) {
    logger.error(
      'Verification review columns are missing and could not be added. Run prisma migrate deploy against DIRECT_URL.',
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
      `Verification review schema ensure via DIRECT_URL failed: ${errorMessage(error)}`,
    );
  } finally {
    await admin.$disconnect();
  }
}
