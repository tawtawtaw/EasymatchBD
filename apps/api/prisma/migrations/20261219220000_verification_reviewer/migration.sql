-- AlterTable
ALTER TABLE "User" ADD COLUMN "phoneReviewedAt" TIMESTAMP(3),
ADD COLUMN "phoneReviewedById" TEXT;

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN "profileBiodataReviewedById" TEXT,
ADD COLUMN "verifiedAt" TIMESTAMP(3),
ADD COLUMN "verifiedById" TEXT;

-- AlterTable
ALTER TABLE "ProfilePhoto" ADD COLUMN "reviewedAt" TIMESTAMP(3),
ADD COLUMN "reviewedById" TEXT;

-- AlterTable
ALTER TABLE "NidDocument" ADD COLUMN "reviewedById" TEXT;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_phoneReviewedById_fkey" FOREIGN KEY ("phoneReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_profileBiodataReviewedById_fkey" FOREIGN KEY ("profileBiodataReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfilePhoto" ADD CONSTRAINT "ProfilePhoto_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NidDocument" ADD CONSTRAINT "NidDocument_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill photo review time from the last status change when the photo is no longer pending.
UPDATE "ProfilePhoto"
SET "reviewedAt" = "updatedAt"
WHERE status <> 'pending' AND "reviewedAt" IS NULL;

-- Backfill reviewers from staff audit logs when those logs still exist.
WITH photo_events AS (
  SELECT
    "entityId" AS photo_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/verification/photos/%/review'
    AND "entityId" IS NOT NULL
  UNION ALL
  SELECT
    jsonb_array_elements(COALESCE(metadata->'body'->'photos', '[]'::jsonb))->>'photoId' AS photo_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/review-batch'
),
latest_photo AS (
  SELECT DISTINCT ON (photo_id)
    photo_id,
    actor_id,
    created_at
  FROM photo_events
  WHERE photo_id IS NOT NULL
  ORDER BY photo_id, created_at DESC
)
UPDATE "ProfilePhoto" ph
SET "reviewedById" = latest_photo.actor_id,
    "reviewedAt" = COALESCE(ph."reviewedAt", latest_photo.created_at)
FROM latest_photo
WHERE ph.id = latest_photo.photo_id
  AND ph.status <> 'pending';

WITH nid_individual AS (
  SELECT
    "entityId" AS profile_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/nid/review'
    AND "entityId" IS NOT NULL
),
latest_nid_individual AS (
  SELECT DISTINCT ON (profile_id)
    profile_id,
    actor_id,
    created_at
  FROM nid_individual
  ORDER BY profile_id, created_at DESC
)
UPDATE "NidDocument" n
SET "reviewedById" = latest_nid_individual.actor_id
FROM latest_nid_individual
WHERE n."profileId" = latest_nid_individual.profile_id
  AND n.status <> 'pending'
  AND n."reviewedById" IS NULL;

WITH biodata_events AS (
  SELECT
    "entityId" AS profile_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/biodata/review'
    AND "entityId" IS NOT NULL
  UNION ALL
  SELECT
    "entityId" AS profile_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/review-batch'
    AND "entityId" IS NOT NULL
    AND COALESCE(metadata->'body'->'biodata'->>'decision', '') <> ''
),
latest_biodata AS (
  SELECT DISTINCT ON (profile_id)
    profile_id,
    actor_id,
    created_at
  FROM biodata_events
  ORDER BY profile_id, created_at DESC
)
UPDATE "Profile" p
SET "profileBiodataReviewedById" = latest_biodata.actor_id
FROM latest_biodata
WHERE p.id = latest_biodata.profile_id
  AND p."profileBiodataReviewStatus" IN ('approved', 'rejected');

WITH phone_events AS (
  SELECT
    COALESCE(
      NULLIF("entityId", ''),
      metadata->'params'->>'userId',
      substring(path from '/verification/users/([^/]+)/phone/review')
    ) AS user_id,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/verification/users/%/phone/review'
  UNION ALL
  SELECT
    p."userId" AS user_id,
    l."actorId" AS actor_id,
    l."createdAt" AS created_at
  FROM "StaffActivityLog" l
  JOIN "Profile" p ON p.id = l."entityId"
  WHERE l.path LIKE '%/review-batch'
    AND COALESCE(l.metadata->'body'->'phone'->>'decision', '') <> ''
),
latest_phone AS (
  SELECT DISTINCT ON (user_id)
    user_id,
    actor_id,
    created_at
  FROM phone_events
  WHERE user_id IS NOT NULL
  ORDER BY user_id, created_at DESC
)
UPDATE "User" u
SET "phoneReviewedById" = latest_phone.actor_id,
    "phoneReviewedAt" = COALESCE(u."phoneReviewedAt", latest_phone.created_at)
FROM latest_phone
WHERE u.id = latest_phone.user_id
  AND u."phoneReviewStatus" IN ('approved', 'rejected');

WITH nid_batch AS (
  SELECT
    "entityId" AS profile_id,
    jsonb_array_elements(COALESCE(metadata->'body'->'nid', '[]'::jsonb))->>'subject' AS subject,
    "actorId" AS actor_id,
    "createdAt" AS created_at
  FROM "StaffActivityLog"
  WHERE path LIKE '%/review-batch'
    AND "entityId" IS NOT NULL
),
latest_nid_batch AS (
  SELECT DISTINCT ON (profile_id, subject)
    profile_id,
    subject,
    actor_id,
    created_at
  FROM nid_batch
  WHERE subject IS NOT NULL
  ORDER BY profile_id, subject, created_at DESC
)
UPDATE "NidDocument" n
SET "reviewedById" = latest_nid_batch.actor_id
FROM latest_nid_batch
WHERE n."profileId" = latest_nid_batch.profile_id
  AND n.subject::text = latest_nid_batch.subject
  AND n.status <> 'pending'
  AND (
    n."reviewedById" IS NULL
    OR n."reviewedAt" IS NULL
    OR n."reviewedAt" <= latest_nid_batch.created_at
  );

UPDATE "Profile" p
SET "verifiedAt" = COALESCE(p."verifiedAt", p."nidVerifiedAt", p."profileBiodataReviewedAt", p."updatedAt"),
    "verifiedById" = COALESCE(
      p."verifiedById",
      p."profileBiodataReviewedById",
      (
        SELECT n."reviewedById"
        FROM "NidDocument" n
        WHERE n."profileId" = p.id AND n."reviewedById" IS NOT NULL
        ORDER BY n."reviewedAt" DESC NULLS LAST
        LIMIT 1
      )
    )
WHERE p."isVerified" = true;
