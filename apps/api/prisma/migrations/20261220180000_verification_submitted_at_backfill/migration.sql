-- Keep every profile that has already been submitted visible to officers.
-- NOW() is intentional: items already uploaded must stay in the current queue.
-- The next Submit or Resubmit writes a fresh timestamp, and a later replacement
-- then waits for that Resubmit.
UPDATE "Profile"
SET "verificationSubmittedAt" = NOW()
WHERE "profileBiodataReviewStatus" IN ('pending', 'approved', 'rejected');
