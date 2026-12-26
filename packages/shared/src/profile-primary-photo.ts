export type PrimaryPhotoLike = {
  id?: string;
  type: string;
  status: string;
  createdAt?: string | Date | null;
};

function createdAtMs(photo: PrimaryPhotoLike) {
  if (!photo.createdAt) return 0;
  return new Date(photo.createdAt).getTime();
}

function newestPhoto<T extends PrimaryPhotoLike>(photos: T[]) {
  return [...photos].sort((a, b) => createdAtMs(b) - createdAtMs(a))[0];
}

/** Last approved passport photo, kept on the profile until a replacement is approved. */
export function approvedPrimaryPhoto<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): T | undefined {
  return photos?.find(
    (photo) => photo.type === "primary" && photo.status === "approved",
  );
}

/** Earlier passport photo and the pending replacement waiting beside it. */
export function passportPhotoComparePair<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): { current: T; next: T } | null {
  const next = photos?.find(
    (photo) => photo.type === "primary" && photo.status === "pending",
  );
  if (!next) return null;
  const earlier = (photos ?? []).filter(
    (photo) =>
      photo.type === "primary" &&
      photo.status !== "pending" &&
      (!photo.id || !next.id || photo.id !== next.id),
  );
  const current =
    approvedPrimaryPhoto(earlier) ??
    (earlier.length > 0 ? newestPhoto(earlier) : undefined);
  if (!current) return null;
  if (current.id && next.id && current.id === next.id) return null;
  return { current, next };
}

/** Pending or rejected passport-photo replacement, if the member uploaded one. */
export function primaryPhotoReplacement<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): T | undefined {
  const replacements =
    photos?.filter(
      (photo) => photo.type === "primary" && photo.status !== "approved",
    ) ?? [];
  return newestPhoto(replacements);
}

/** Photo shown on the profile: the approved passport photo whenever one still exists. */
export function displayPrimaryPhoto<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): T | undefined {
  return (
    approvedPrimaryPhoto(photos) ??
    primaryPhotoReplacement(photos) ??
    photos?.find((photo) => photo.type === "primary")
  );
}

/** Photo the member and officer should review for the passport-photo slot. */
export function reviewPrimaryPhoto<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): T | undefined {
  const pendingReplacement = photos?.find(
    (photo) => photo.type === "primary" && photo.status === "pending",
  );
  if (pendingReplacement) return pendingReplacement;
  // After a replacement is rejected, keep showing the previously approved photo.
  return displayPrimaryPhoto(photos);
}

/**
 * Optional gallery photos can be declined without blocking verification.
 * A rejected passport photo blocks submit only when no approved or pending
 * passport photo remains.
 */
export function rejectedPhotoBlocksVerificationSubmit(
  photos: Array<{ type: string; status: string }> | null | undefined,
): boolean {
  const list = photos ?? [];
  const hasUsablePrimary = list.some(
    (photo) =>
      photo.type === "primary" &&
      (photo.status === "approved" || photo.status === "pending"),
  );
  if (hasUsablePrimary) return false;
  return list.some(
    (photo) => photo.type === "primary" && photo.status === "rejected",
  );
}

/**
 * Member photo list after review. A declined passport replacement is omitted
 * when the earlier approved photo is still on the profile.
 */
export function photosVisibleToMember<T extends PrimaryPhotoLike>(
  photos: T[] | null | undefined,
): T[] {
  const list = photos ?? [];
  if (!approvedPrimaryPhoto(list)) return list;
  return list.filter(
    (photo) => !(photo.type === "primary" && photo.status === "rejected"),
  );
}
