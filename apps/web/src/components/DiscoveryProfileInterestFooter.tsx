"use client";

import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/routing";
import { PaidMembershipRequired } from "@/components/PaidMembershipRequired";
import { EndConnectionButton } from "@/components/EndConnectionButton";
import type { DiscoveryRelationship } from "@/lib/discovery";

type DiscoveryProfileInterestFooterProps = {
  isSelf: boolean;
  isPaid: boolean;
  sessionReady: boolean;
  rel: DiscoveryRelationship;
  acting: boolean;
  onSendInterest: () => void;
  onAcceptInterest: () => void;
  onDeclineInterest: () => void;
  onEnded?: () => void | Promise<void>;
};

function formatReconnectDate(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function DiscoveryProfileInterestFooter({
  isSelf,
  isPaid,
  sessionReady,
  rel,
  acting,
  onSendInterest,
  onAcceptInterest,
  onDeclineInterest,
  onEnded,
}: DiscoveryProfileInterestFooterProps) {
  const t = useTranslations("discovery");
  const locale = useLocale();
  const coolingDown = Boolean(rel.reconnectAvailableAt);

  if (isSelf) {
    return null;
  }

  if (
    rel.status !== "none" &&
    rel.status !== "interest_sent" &&
    rel.status !== "interest_received" &&
    rel.status !== "connected"
  ) {
    return null;
  }

  if (rel.status === "interest_received" && !rel.receivedInterestId) {
    return null;
  }

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      {rel.status === "interest_received" ? (
        <div className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">
              {t("interestReceived")}
            </h2>
            <p className="mt-1 text-sm text-zinc-700">
              {t("incomingInterestPrompt")}
            </p>
          </div>
          {!isPaid && sessionReady ? (
            <PaidMembershipRequired feature="interest" compact />
          ) : null}
          {isPaid ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={acting}
                onClick={onAcceptInterest}
                className="rounded-lg bg-rose-800 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-60"
              >
                {t("acceptInterest")}
              </button>
              <button
                type="button"
                disabled={acting}
                onClick={onDeclineInterest}
                className="rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-60"
              >
                {t("declineInterest")}
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!isPaid && sessionReady && rel.status === "none" && !coolingDown ? (
            <PaidMembershipRequired feature="interest" compact />
          ) : null}
          {isPaid && rel.status === "none" && !coolingDown ? (
            <button
              type="button"
              disabled={acting}
              onClick={onSendInterest}
              className="rounded-lg bg-rose-800 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-60"
            >
              {t("expressInterest")}
            </button>
          ) : null}
          {rel.status === "none" && rel.reconnectAvailableAt ? (
            <span className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">
              {t("reconnectCooldown", {
                date: formatReconnectDate(rel.reconnectAvailableAt, locale),
              })}
            </span>
          ) : null}
          {rel.status === "interest_sent" ? (
            <span className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">
              {t("interestSent")}
            </span>
          ) : null}
          {isPaid && rel.status === "connected" ? (
            <>
              <span className="rounded-lg bg-emerald-100 px-3 py-2 text-sm text-emerald-900">
                {t("connected")}
              </span>
              {rel.connectionId ? (
                <Link
                  href={`/messages/${rel.connectionId}`}
                  className="rounded-lg bg-rose-800 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-900"
                >
                  {t("message")}
                </Link>
              ) : null}
              {rel.connectionId ? (
                <EndConnectionButton
                  connectionId={rel.connectionId}
                  privacyLevel={
                    rel.connectionPrivacyLevel ?? rel.viewerPrivacyLevel
                  }
                  disabled={acting}
                  onEnded={onEnded}
                />
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
