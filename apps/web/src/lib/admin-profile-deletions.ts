import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

export type ProfileDeletionRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled";

export type ProfileDeletionRequestItem = {
  id: string;
  status: ProfileDeletionRequestStatus;
  targetKind: "member" | "staff";
  profileId: string | null;
  reason: string | null;
  reviewNote: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  target: {
    userId: string;
    role: string;
    phone: string | null;
    email: string | null;
    isActive: boolean;
    profileCode: string | null;
    fullName: string | null;
  };
  requestedBy: {
    id: string;
    phone: string | null;
    email: string | null;
    fullName: string | null;
  };
  reviewedBy: {
    id: string;
    phone: string | null;
    email: string | null;
    fullName: string | null;
  } | null;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function listProfileDeletionRequests(
  token: string,
  status?: ProfileDeletionRequestStatus,
) {
  const query = status ? `?status=${status}` : "";
  const res = await apiFetch(`${apiUrl()}/admin/profile-deletions${query}`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<ProfileDeletionRequestItem[]>(res);
}

export async function createProfileDeletionRequest(
  token: string,
  userId: string,
  reason?: string,
) {
  const res = await apiFetch(`${apiUrl()}/admin/profile-deletions`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ userId, reason }),
  });
  return readJsonResponse<ProfileDeletionRequestItem>(res);
}

export async function approveProfileDeletionRequest(
  token: string,
  requestId: string,
) {
  const res = await apiFetch(
    `${apiUrl()}/admin/profile-deletions/${requestId}/approve`,
    { method: "POST", headers: authHeaders(token) },
  );
  return readJsonResponse<{ approved: boolean }>(res);
}

export async function rejectProfileDeletionRequest(
  token: string,
  requestId: string,
  reviewNote?: string,
) {
  const res = await apiFetch(
    `${apiUrl()}/admin/profile-deletions/${requestId}/reject`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({ reviewNote }),
    },
  );
  return readJsonResponse<{ rejected: boolean }>(res);
}

export async function cancelProfileDeletionRequest(
  token: string,
  requestId: string,
) {
  const res = await apiFetch(`${apiUrl()}/admin/profile-deletions/${requestId}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
  return readJsonResponse<{ cancelled: boolean }>(res);
}
