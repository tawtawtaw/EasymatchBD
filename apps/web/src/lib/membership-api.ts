import type { MembershipSnapshot } from "@easymatch/shared";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

export type MembershipPlan = "free" | "gold" | "platinum";

export type SetMembershipResult = {
  subscription: MembershipSnapshot;
  isPaidMember: boolean;
};

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function setMyMembershipPlan(token: string, plan: MembershipPlan) {
  return readJsonResponse<SetMembershipResult>(
    await apiFetch(`${apiUrl()}/dev/membership`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({ plan }),
    }),
  );
}

export async function setAdminMemberPlan(
  token: string,
  userId: string,
  plan: MembershipPlan,
) {
  return readJsonResponse<SetMembershipResult>(
    await apiFetch(`${apiUrl()}/admin/membership/${userId}`, {
      method: "PATCH",
      headers: authHeaders(token),
      body: JSON.stringify({ plan }),
    }),
  );
}
