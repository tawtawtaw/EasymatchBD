"use client";

import { useTranslations } from "next-intl";

export function VerificationFinishReviewBar({
  stagedCount,
  submitting,
  onFinish,
  onDiscard,
}: {
  stagedCount: number;
  submitting: boolean;
  onFinish: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("verification");

  return (
    <div className="sticky bottom-3 z-20 rounded-xl border border-rose-200 bg-rose-50/95 p-4 shadow-lg backdrop-blur">
      <p className="text-sm font-semibold text-rose-950">{t("batchReview.hint")}</p>
      <p className="mt-1 text-sm text-rose-900">
        {stagedCount > 0
          ? t("batchReview.count", { count: stagedCount })
          : t("batchReview.needDecision")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={submitting || stagedCount === 0}
          onClick={onFinish}
          className="rounded-lg bg-rose-800 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-900 disabled:opacity-50"
        >
          {submitting ? t("batchReview.finishing") : t("batchReview.finish")}
        </button>
        {stagedCount > 0 ? (
          <button
            type="button"
            disabled={submitting}
            onClick={onDiscard}
            className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50"
          >
            {t("batchReview.discard")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function VerificationStagedDecision({
  decision,
  officerMessage,
  disabled,
  onUndo,
}: {
  decision: "approved" | "rejected";
  officerMessage?: string;
  disabled?: boolean;
  onUndo: () => void;
}) {
  const t = useTranslations("verification");

  return (
    <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2">
      <p className="text-sm font-semibold text-sky-950">
        {decision === "approved"
          ? t("batchReview.stagedApproved")
          : t("batchReview.stagedRejected")}
      </p>
      {decision === "rejected" && officerMessage ? (
        <p className="mt-1 text-sm text-sky-900">{officerMessage}</p>
      ) : null}
      <button
        type="button"
        disabled={disabled}
        onClick={onUndo}
        className="mt-2 text-xs font-semibold text-rose-700 hover:underline disabled:opacity-50"
      >
        {t("batchReview.undo")}
      </button>
    </div>
  );
}
