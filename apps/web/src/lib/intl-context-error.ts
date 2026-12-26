export const INTL_CONTEXT_RELOAD_KEY = "easymatch-intl-reload-at";
const RELOAD_COOLDOWN_MS = 15_000;

export function isIntlContextError(reason: unknown): boolean {
  if (reason == null) return false;
  const message =
    reason instanceof Error
      ? `${reason.name} ${reason.message}`
      : String(reason);
  return (
    message.includes("NextIntlClientProvider") ||
    message.includes("No intl context found") ||
    message.includes("Failed to call `useTranslations`") ||
    message.includes("Failed to call `useFormatter`")
  );
}

export function reloadOnceForIntlContextError(reason: unknown): boolean {
  if (!isIntlContextError(reason)) return false;
  if (typeof window === "undefined") return false;
  const lastReloadAt = Number(sessionStorage.getItem(INTL_CONTEXT_RELOAD_KEY) || 0);
  if (lastReloadAt && Date.now() - lastReloadAt < RELOAD_COOLDOWN_MS) {
    return false;
  }
  sessionStorage.setItem(INTL_CONTEXT_RELOAD_KEY, String(Date.now()));
  window.location.reload();
  return true;
}
