import AsyncStorage from "@react-native-async-storage/async-storage";

export const PROFILE_AMENDMENT_DIRTY_KEY_PREFIX =
  "easymatch_profile_amendment_dirty:";

function storageKey(profileId: string) {
  return `${PROFILE_AMENDMENT_DIRTY_KEY_PREFIX}${profileId}`;
}

function amendmentIds(
  profileId: string | null | undefined,
  userId?: string | null,
) {
  return [...new Set([profileId, userId].filter((id): id is string => Boolean(id)))];
}

export async function readProfileAmendmentDirty(
  profileId: string | null | undefined,
  userId?: string | null,
): Promise<boolean> {
  const ids = amendmentIds(profileId, userId);
  if (ids.length === 0) return false;
  const flags = await Promise.all(
    ids.map(async (id) => (await AsyncStorage.getItem(storageKey(id))) === "1"),
  );
  return flags.some(Boolean);
}

export async function markProfileAmendmentDirty(
  profileId: string | null | undefined,
  userId?: string | null,
): Promise<void> {
  const ids = amendmentIds(profileId, userId);
  await Promise.all(ids.map((id) => AsyncStorage.setItem(storageKey(id), "1")));
}

export async function clearProfileAmendmentDirty(
  profileId: string | null | undefined,
  userId?: string | null,
): Promise<void> {
  const ids = amendmentIds(profileId, userId);
  await Promise.all(ids.map((id) => AsyncStorage.removeItem(storageKey(id))));
}
