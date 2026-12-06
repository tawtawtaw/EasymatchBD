-- AlterEnum
ALTER TYPE "VerificationAlertType" ADD VALUE IF NOT EXISTS 'phone_approved';
ALTER TYPE "VerificationAlertType" ADD VALUE IF NOT EXISTS 'phone_rejected';
