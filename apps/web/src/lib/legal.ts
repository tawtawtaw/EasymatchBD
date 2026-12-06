import {
  getFallbackTerms,
  type PublishedTerms,
} from "@/content/terms-content";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

export async function fetchPublishedTerms(
  locale: string,
): Promise<PublishedTerms> {
  try {
    // Keep raw fetch so Next can apply `revalidate` on the server.
    const res = await fetch(
      `${apiUrl()}/legal/terms?locale=${encodeURIComponent(locale)}`,
      { next: { revalidate: 60 } },
    );
    return await readJsonResponse<PublishedTerms>(res);
  } catch {
    return getFallbackTerms(locale);
  }
}

export async function fetchPublishedTermsClient(
  locale: string,
): Promise<PublishedTerms> {
  try {
    const res = await apiFetch(
      `${apiUrl()}/legal/terms?locale=${encodeURIComponent(locale)}`,
    );
    return await readJsonResponse<PublishedTerms>(res);
  } catch {
    return getFallbackTerms(locale);
  }
}
