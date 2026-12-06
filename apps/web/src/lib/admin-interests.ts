import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

export type AdminInterestFilter =
  | "all"
  | "pending"
  | "connected"
  | "declined"
  | "ended"
  | "level0"
  | "level1"
  | "level2"
  | "level3"
  | "pending_upgrade";

export type AdminInterestLeg = {
  id: string;
  status: "pending" | "accepted" | "declined" | "ended";
  createdAt: string;
  respondedAt: string | null;
};

export type AdminMemberSummary = {
  userId: string;
  profileId: string | null;
  profileCode: string | null;
  fullName: string | null;
  gender: string | null;
  currentDistrict: string | null;
  phone: string | null;
  isVerified: boolean;
  isActive: boolean;
};

export type AdminConnectionSummary = {
  id: string;
  privacyLevel: number;
  pendingUpgradeLevel: number | null;
  pendingUpgradeByUserId: string | null;
  pendingUpgradeByName: string | null;
  endedAt: string | null;
  updatedAt: string;
};

export type AdminInterestSummary = {
  level0: number;
  level1: number;
  level2: number;
  level3: number;
  pending: number;
  declined: number;
  pendingUpgrade: number;
  ended: number;
};

export type AdminRelationshipRow = {
  memberA: AdminMemberSummary;
  memberB: AdminMemberSummary;
  hasInactiveMember: boolean;
  interestAtoB: AdminInterestLeg | null;
  interestBtoA: AdminInterestLeg | null;
  connection: AdminConnectionSummary | null;
  relationshipLevel: number;
  lastActivityAt: string;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function listAdminInterests(
  token: string,
  params: {
    page?: number;
    limit?: number;
    q?: string;
    filter?: AdminInterestFilter;
    includeInactive?: boolean;
  } = {},
) {
  const search = new URLSearchParams();
  if (params.page) search.set("page", String(params.page));
  if (params.limit) search.set("limit", String(params.limit));
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.filter && params.filter !== "all") {
    search.set("filter", params.filter);
  }
  if (params.includeInactive) {
    search.set("includeInactive", "1");
  }

  const query = search.toString();
  const res = await apiFetch(
    `${apiUrl()}/admin/interests${query ? `?${query}` : ""}`,
    { headers: authHeaders(token) },
  );

  return readJsonResponse<{
    items: AdminRelationshipRow[];
    total: number;
    page: number;
    limit: number;
    summary: AdminInterestSummary;
    includeInactive: boolean;
  }>(res);
}
