import type { TermsSection } from "@easymatch/shared";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

export type AdminTermsSchedule = {
  scheduledPublishAt: string;
  scheduledBy: {
    id: string;
    email: string | null;
    phone: string | null;
  } | null;
} | null;

export type AdminTermsState = {
  published: {
    version: string;
    effectiveDateEn: string;
    effectiveDateBn: string;
    sectionsEn: TermsSection[];
    sectionsBn: TermsSection[];
    publishedAt: string;
  };
  draft: {
    version: string;
    effectiveDateEn: string;
    effectiveDateBn: string;
    sectionsEn: TermsSection[];
    sectionsBn: TermsSection[];
  };
  hasDraftChanges: boolean;
  schedule: AdminTermsSchedule;
};

export type TermsAuditEntry = {
  id: string;
  action: "published" | "scheduled" | "schedule_cancelled";
  version: string;
  effectiveDateEn: string | null;
  effectiveDateBn: string | null;
  scheduledFor: string | null;
  performedAt: string;
  performedBy: {
    id: string;
    email: string | null;
    phone: string | null;
  } | null;
};

export type TermsPreview = {
  version: string;
  effectiveDate: string;
  sections: TermsSection[];
  publishedAt: string;
  isDraftPreview?: boolean;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function getAdminTermsState(token: string) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<AdminTermsState>(res);
}

export async function getAdminTermsPreview(token: string, locale: string) {
  const res = await apiFetch(
    `${apiUrl()}/admin/legal/terms/preview?locale=${encodeURIComponent(locale)}`,
    { headers: authHeaders(token) },
  );
  return readJsonResponse<TermsPreview>(res);
}

export async function getAdminTermsAuditLog(token: string) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms/audit-log`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<TermsAuditEntry[]>(res);
}

export async function saveAdminTermsDraft(
  token: string,
  data: AdminTermsState["draft"],
) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms`, {
    method: "PUT",
    headers: authHeaders(token),
    body: JSON.stringify(data),
  });
  return readJsonResponse<AdminTermsState>(res);
}

export async function publishAdminTerms(token: string, version?: string) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms/publish`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(version ? { version } : {}),
  });
  return readJsonResponse<{
    published: boolean;
    version: string;
    publishedAt: string;
  }>(res);
}

export async function scheduleAdminTermsPublish(
  token: string,
  scheduledPublishAt: string,
) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms/schedule`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ scheduledPublishAt }),
  });
  return readJsonResponse<AdminTermsState>(res);
}

export async function cancelAdminTermsSchedule(token: string) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms/cancel-schedule`, {
    method: "POST",
    headers: authHeaders(token),
  });
  return readJsonResponse<AdminTermsState>(res);
}

export async function discardAdminTermsDraft(token: string) {
  const res = await apiFetch(`${apiUrl()}/admin/legal/terms/discard-draft`, {
    method: "POST",
    headers: authHeaders(token),
  });
  return readJsonResponse<AdminTermsState>(res);
}

export function formatAdminActor(
  actor: { email: string | null; phone: string | null } | null,
) {
  if (!actor) return "—";
  return actor.email ?? actor.phone ?? "—";
}
