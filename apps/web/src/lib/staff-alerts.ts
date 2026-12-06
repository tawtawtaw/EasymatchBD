import { dedupeRequest } from "@/lib/api";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export type StaffAlertsSummary = {
  verificationPending: number;
  complaintsUnassigned: number;
  consultantCasesQueued: number;
  deletionRequestsPending: number;
  unreadNotifications: number;
};

export type StaffNotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  linkPath: string;
  entityId: string | null;
  createdAt: string;
  read: boolean;
};

export async function getStaffAlertsSummary(token: string) {
  return dedupeRequest(
    "staff-alerts-summary",
    async () => {
      const res = await apiFetch(`${apiUrl()}/staff/alerts-summary`, {
        headers: authHeaders(token),
      });
      return readJsonResponse<StaffAlertsSummary>(res);
    },
    5_000,
  );
}

export async function listStaffNotifications(token: string, limit = 20) {
  const res = await apiFetch(`${apiUrl()}/staff/notifications?limit=${limit}`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<StaffNotificationItem[]>(res);
}

export async function markStaffNotificationsRead(token: string, ids: string[]) {
  const res = await apiFetch(`${apiUrl()}/staff/notifications/read`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ ids }),
  });
  return readJsonResponse<{ ok: boolean; marked: number }>(res);
}

export async function markAllStaffNotificationsRead(token: string) {
  const res = await apiFetch(`${apiUrl()}/staff/notifications/read-all`, {
    method: "POST",
    headers: authHeaders(token),
  });
  return readJsonResponse<{ ok: boolean; marked: number }>(res);
}
