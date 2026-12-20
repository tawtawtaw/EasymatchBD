-- AlterTable
ALTER TABLE "Profile" ADD COLUMN "verificationSubmittedAt" TIMESTAMP(3);

-- Profiles already in review, or previously submitted, stay queued until a replacement upload.
UPDATE "Profile"
SET "verificationSubmittedAt" = COALESCE("profileBiodataReviewedAt", "updatedAt", NOW())
WHERE "profileBiodataReviewStatus" IN ('pending', 'approved');
