import { EASYMATCH_API_PORT } from "@easymatch/shared";

type ApiErrorBody = {
  message?: string | string[];
  statusCode?: number;
};

function isLocalDevHostname(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1"
  ) {
    return true;
  }
  if (hostname.endsWith(".local")) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return true;
  }
  return false;
}

function isLocalDevBrowser(): boolean {
  return (
    typeof window !== "undefined" &&
    isLocalDevHostname(window.location.hostname)
  );
}

const LOCAL_DEV_REACH_HINT = `Cannot reach the API server. Make sure both apps are running (npm run dev). On phones/LAN, open the Next.js site so requests use same-origin /api/v1 (leave NEXT_PUBLIC_API_URL unset); the API listens on http://localhost:${EASYMATCH_API_PORT}`;

export async function apiFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, {
      cache: "no-store",
      ...init,
    });
  } catch {
    throw new Error(
      isLocalDevBrowser()
        ? LOCAL_DEV_REACH_HINT
        : "Cannot reach the API server. The API may be restarting — try again in a minute.",
    );
  }
}

export async function readJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) {
    if (!res.ok) {
      throw new Error(
        `Request failed (${res.status}${res.statusText ? ` ${res.statusText}` : ""})`,
      );
    }
    throw new Error(
      "Empty response from the API. Restart the dev servers (npm run dev) and try again.",
    );
  }

  let data: T & ApiErrorBody;
  try {
    data = JSON.parse(text) as T & ApiErrorBody;
  } catch {
    const preview = text.trim().slice(0, 120).replace(/\s+/g, " ");
    if (preview.startsWith("Internal") && isLocalDevBrowser()) {
      throw new Error(LOCAL_DEV_REACH_HINT);
    }
    throw new Error(
      preview.startsWith("Internal")
        ? "The server encountered an error. Please try again in a moment."
        : `Invalid response from the API (${res.status}). The server may be unavailable or still restarting.`,
    );
  }

  if (!res.ok) {
    const message = Array.isArray(data.message)
      ? data.message.join(", ")
      : data.message || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data;
}
