import { rejectedPhotoBlocksVerificationSubmit } from "@easymatch/shared";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";
import type { VerificationSubmission } from "@/lib/verification";

export type AdminProfileKind = "member" | "staff";

export type AdminMemberLifecycleStatus =
  | "inactive"
  | "no_profile"
  | "in_progress"
  | "pending_review"
  | "needs_changes"
  | "verified"
  | "paused";

export type AdminNeedsChangeReason =
  | "biodata"
  | "photo"
  | "identity"
  | "contact_phone";

/** Derive rejected items from a verification submission (detail / deep-link). */
export function needsChangeReasonsFromSubmission(detail: {
  phoneReviewStatus?: "pending" | "approved" | "rejected" | null;
  profileBiodataReviewStatus?: "pending" | "approved" | "rejected" | null;
  photos?: { type?: "primary" | "gallery"; status: "pending" | "approved" | "rejected" }[];
  nidDocuments?: { status: "pending" | "approved" | "rejected" }[];
}): AdminNeedsChangeReason[] {
  const reasons: AdminNeedsChangeReason[] = [];
  if (detail.profileBiodataReviewStatus === "rejected") reasons.push("biodata");
  if (
    rejectedPhotoBlocksVerificationSubmit(
      (detail.photos ?? []).map((photo) => ({
        type: photo.type ?? "gallery",
        status: photo.status,
      })),
    )
  ) {
    reasons.push("photo");
  }
  if (detail.nidDocuments?.some((doc) => doc.status === "rejected")) {
    reasons.push("identity");
  }
  if (detail.phoneReviewStatus === "rejected") reasons.push("contact_phone");
  return reasons;
}

function isPackageCompleteForPendingReview(detail: {
  creationMode?: "self" | "on_behalf" | "staff_assisted" | null;
  identityDocumentKind?: "nid" | "passport" | null;
  phoneReviewStatus?: "pending" | "approved" | "rejected" | null;
  phone?: string | null;
  photos?: { type?: "primary" | "gallery"; status: "pending" | "approved" | "rejected" }[];
  nidDocuments?: {
    side?: "front" | "back";
    subject?: "member" | "creator";
    status: "pending" | "approved" | "rejected";
  }[];
}): boolean {
  const photos = detail.photos ?? [];
  const docs = detail.nidDocuments ?? [];
  if (!photos.some((photo) => photo.type === "primary")) return false;

  const onBehalf = detail.creationMode === "on_behalf";
  const requiredSubject = onBehalf ? "creator" : "member";
  const requiredDocs = docs.filter((doc) => doc.subject === requiredSubject);
  const needsBack = detail.identityDocumentKind !== "passport";
  if (!requiredDocs.some((doc) => doc.side === "front")) return false;
  if (needsBack && !requiredDocs.some((doc) => doc.side === "back")) return false;

  // Abroad/email accounts must have a contact phone before VO pending.
  // We only know phone presence from submission.phone when provided.
  if (detail.phone != null && detail.phoneReviewStatus === "rejected") {
    return false;
  }

  return true;
}

export function nidIncompleteForReview(detail: {
  creationMode?: "self" | "on_behalf" | "staff_assisted" | null;
  identityDocumentKind?: "nid" | "passport" | null;
  nidVerifiedAt?: string | null;
  creatorNidVerifiedAt?: string | null;
  nidDocuments?: {
    side?: "front" | "back";
    subject?: "member" | "creator";
    status: "pending" | "approved" | "rejected";
  }[];
}, subject: "member" | "creator"): boolean {
  const verifiedAt =
    subject === "creator" ? detail.creatorNidVerifiedAt : detail.nidVerifiedAt;
  if (verifiedAt) return false;

  const docs = (detail.nidDocuments ?? []).filter(
    (doc) => (doc.subject ?? "member") === subject,
  );
  const needsBack = detail.identityDocumentKind !== "passport";
  const hasFront = docs.some((doc) => doc.side === "front");
  const hasBack = docs.some((doc) => doc.side === "back");
  const ready =
    hasFront &&
    (!needsBack || hasBack) &&
    docs.some((doc) => doc.status === "pending");
  if (ready) return false;
  if (hasFront && (!needsBack || hasBack)) return false;
  return docs.some((doc) => doc.status !== "rejected");
}

export function pendingReviewReasonsFromSubmission(detail: {
  creationMode?: "self" | "on_behalf" | "staff_assisted" | null;
  identityDocumentKind?: "nid" | "passport" | null;
  phoneReviewStatus?: "pending" | "approved" | "rejected" | null;
  phone?: string | null;
  profileBiodataReviewStatus?: "pending" | "approved" | "rejected" | null;
  nidVerifiedAt?: string | null;
  creatorNidVerifiedAt?: string | null;
  photos?: { type?: "primary" | "gallery"; status: "pending" | "approved" | "rejected" }[];
  nidDocuments?: {
    side?: "front" | "back";
    subject?: "member" | "creator";
    status: "pending" | "approved" | "rejected";
  }[];
}): AdminNeedsChangeReason[] {
  const submitted =
    detail.profileBiodataReviewStatus === "pending" ||
    detail.profileBiodataReviewStatus === "approved" ||
    detail.profileBiodataReviewStatus === "rejected";
  if (!submitted) return [];
  if (
    nidIncompleteForReview(detail, "member") ||
    (detail.creationMode === "on_behalf" &&
      nidIncompleteForReview(detail, "creator"))
  ) {
    return ["identity"];
  }
  if (!isPackageCompleteForPendingReview(detail)) return [];
  // Must have clicked Submit at least once (biodata pending or already approved).
  if (
    detail.profileBiodataReviewStatus !== "pending" &&
    detail.profileBiodataReviewStatus !== "approved"
  ) {
    return [];
  }

  const reasons: AdminNeedsChangeReason[] = [];
  if (detail.profileBiodataReviewStatus === "pending") reasons.push("biodata");
  if (detail.photos?.some((photo) => photo.status === "pending")) {
    reasons.push("photo");
  }
  if (detail.nidDocuments?.some((doc) => doc.status === "pending")) {
    reasons.push("identity");
  }
  if (detail.phoneReviewStatus === "pending") reasons.push("contact_phone");
  return reasons;
}

export type AdminProfilesSummary = {
  noProfile: number;
  inProgress: number;
  pendingReview: number;
  needsChanges: number;
  verified: number;
  paused: number;
  inactive: number;
  staff: number;
};

export type AdminProfileListItem = {
  userId: string;
  kind: AdminProfileKind;
  role: string;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  profileId: string | null;
  profileCode: string | null;
  fullName: string | null;
  designation: string | null;
  officeDistrict: string | null;
  isVerified: boolean | null;
  isPaused?: boolean;
  memberStatus: AdminMemberLifecycleStatus | null;
  needsChangeReasons?: AdminNeedsChangeReason[];
  pendingReviewReasons?: AdminNeedsChangeReason[];
  phoneReviewStatus?: "pending" | "approved" | "rejected" | null;
  subscriptionPlan: string | null;
  isPaidMember: boolean;
  updatedAt: string;
};

export type AdminStaffProfileDetail = {
  userId: string;
  role: string;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  staffProfile: {
    id: string;
    fullName: string | null;
    email: string | null;
    employeeId: string | null;
    designation: string | null;
    officeDivision: string | null;
    officeDistrict: string | null;
    officeAddressLine: string | null;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function listAdminProfiles(
  token: string,
  params: {
    page?: number;
    limit?: number;
    q?: string;
    kind?: AdminProfileKind | "all";
    role?: string;
    includeInactive?: boolean;
    status?: AdminMemberLifecycleStatus | "all";
  } = {},
) {
  const search = new URLSearchParams();
  if (params.page) search.set("page", String(params.page));
  if (params.limit) search.set("limit", String(params.limit));
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.kind && params.kind !== "all") search.set("kind", params.kind);
  if (params.role) search.set("role", params.role);
  if (params.includeInactive) search.set("includeInactive", "true");
  if (params.status && params.status !== "all") {
    search.set("status", params.status);
  }

  const query = search.toString();
  const res = await apiFetch(
    `${getApiBaseUrl()}/admin/profiles${query ? `?${query}` : ""}`,
    { headers: authHeaders(token) },
  );

  return readJsonResponse<{
    items: AdminProfileListItem[];
    total: number;
    page: number;
    limit: number;
    summary: AdminProfilesSummary;
  }>(res);
}

export async function getAdminStaffProfile(token: string, userId: string) {
  const res = await apiFetch(
    `${getApiBaseUrl()}/admin/profiles/staff/${userId}`,
    { headers: authHeaders(token) },
  );
  return readJsonResponse<AdminStaffProfileDetail>(res);
}

export async function unpauseAdminMemberProfile(
  token: string,
  profileId: string,
  reason?: string,
) {
  const res = await apiFetch(
    `${getApiBaseUrl()}/admin/profiles/members/${profileId}/unpause`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ reason: reason?.trim() || undefined }),
    },
  );
  return readJsonResponse<{ isPaused: boolean; pausedAt: string | null }>(res);
}

export async function getAdminMemberProfile(token: string, profileId: string) {
  const res = await apiFetch(
    `${getApiBaseUrl()}/admin/profiles/members/${profileId}`,
    { headers: authHeaders(token) },
  );
  return readJsonResponse<VerificationSubmission>(res);
}

export type AdminBiodataSection = "personal" | "family" | "partner" | "marital";

async function putAdminMemberBiodataSection(
  token: string,
  profileId: string,
  section: AdminBiodataSection,
  data: Record<string, unknown>,
  reason?: string,
) {
  const search = new URLSearchParams();
  if (reason?.trim()) search.set("reason", reason.trim());
  const query = search.toString();
  const res = await apiFetch(
    `${getApiBaseUrl()}/admin/profiles/members/${profileId}/${section}${query ? `?${query}` : ""}`,
    {
      method: "PUT",
      headers: authHeaders(token),
      body: JSON.stringify(data),
    },
  );
  return readJsonResponse<VerificationSubmission>(res);
}

export function updateAdminMemberPersonal(
  token: string,
  profileId: string,
  data: Record<string, unknown>,
  reason?: string,
) {
  return putAdminMemberBiodataSection(token, profileId, "personal", data, reason);
}

export function updateAdminMemberFamily(
  token: string,
  profileId: string,
  data: Record<string, unknown>,
  reason?: string,
) {
  return putAdminMemberBiodataSection(token, profileId, "family", data, reason);
}

export function updateAdminMemberPartner(
  token: string,
  profileId: string,
  data: Record<string, unknown>,
  reason?: string,
) {
  return putAdminMemberBiodataSection(token, profileId, "partner", data, reason);
}

export function updateAdminMemberMarital(
  token: string,
  profileId: string,
  data: Record<string, unknown>,
  reason?: string,
) {
  return putAdminMemberBiodataSection(token, profileId, "marital", data, reason);
}
