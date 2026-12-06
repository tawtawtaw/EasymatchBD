-- CreateEnum
CREATE TYPE "IdentityDocumentKind" AS ENUM ('nid', 'passport');

-- AlterTable
ALTER TABLE "User" ADD COLUMN "phoneReviewStatus" "MediaReviewStatus";

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN "identityDocumentKind" "IdentityDocumentKind" NOT NULL DEFAULT 'nid';
