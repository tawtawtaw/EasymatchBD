"use client";

import { useLocale, useTranslations } from "next-intl";
import type { VerificationFeedback } from "@/lib/media";
import { officerNotesFromFeedback } from "@/lib/verification-feedback";

type OfficerSubmissionContextProps = {
  createdAt?: string | null;
  updatedAt?: string | null;
  profileBiodataReviewedAt?: string | null;
  consentedAt?: string | null;
  verificationFeedback?: VerificationFeedback | null;
};

function formatDateTime(locale: string, iso: string | null | undefined) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function OfficerSubmissionContext({
  createdAt,
  updatedAt,
  profileBiodataReviewedAt,
  consentedAt,
  verificationFeedback,
}: OfficerSubmissionContextProps) {
  const t = useTranslations("verification.officerContext");
  const tAlerts = useTranslations("profile.media.alerts");
  const locale = useLocale();
  const notes = officerNotesFromFeedback(verificationFeedback);

  const rows = [
    { key: "createdAt", value: formatDateTime(locale, createdAt) },
    { key: "updatedAt", value: formatDateTime(locale, updatedAt) },
    {
      key: "biodataReviewedAt",
      value: formatDateTime(locale, profileBiodataReviewedAt),
    },
    { key: "consentedAt", value: formatDateTime(locale, consentedAt) },
  ].filter((row) => row.value);

  if (rows.length === 0 && notes.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4">
      {rows.length > 0 ? (
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wide text-zinc-600">
            {t("activityTitle")}
          </h3>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            {rows.map((row) => (
              <div key={row.key}>
                <dt className="text-zinc-500">
                  {t(row.key as "createdAt")}
                </dt>
                <dd className="font-semibold text-zinc-900">{row.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {notes.length > 0 ? (
        <div>
          <h3 className="text-sm font-bold uppercase tracking-wide text-zinc-600">
            {t("rejectionNotesTitle")}
          </h3>
          <p className="mt-1 text-sm text-zinc-600">{t("rejectionNotesHint")}</p>
          <ul className="mt-3 space-y-2">
            {notes.map((alert) => (
              <li
                key={alert.id}
                className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-red-950">
                    {tAlerts(alert.alertType)}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {formatDateTime(locale, alert.createdAt)}
                  </p>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-red-950">
                  {alert.officerMessage?.trim()}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function OfficerInlineRejectionNote({
  message,
}: {
  message: string | null | undefined;
}) {
  const t = useTranslations("verification.officerContext");
  if (!message?.trim()) return null;
  return (
    <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-950">
      <p className="font-semibold uppercase tracking-wide text-red-900/80">
        {t("inlineRejectionLabel")}
      </p>
      <p className="mt-1 whitespace-pre-wrap text-sm">{message.trim()}</p>
    </div>
  );
}
