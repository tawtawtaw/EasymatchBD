"use client";

import { useTranslations, useLocale } from "next-intl";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AdminBiodataEditForm } from "@/components/AdminBiodataEditForm";
import { AuthenticatedBlobImage } from "@/components/AuthenticatedBlobImage";
import { OfficerPhotoPreview } from "@/components/OfficerPhotoPreview";
import {
  OfficerInlineRejectionNote,
  OfficerSubmissionContext,
  officerReviewLabel,
} from "@/components/OfficerSubmissionContext";
import { VerificationProfileDetails } from "@/components/VerificationProfileDetails";
import { VerificationRejectDialog } from "@/components/VerificationRejectDialog";
import { VerificationAuditBiodataPdfButton } from "@/components/VerificationAuditBiodataPdfButton";
import {
  VerificationFinishReviewBar,
  VerificationStagedDecision,
} from "@/components/VerificationFinishReviewBar";
import { Link, useRouter } from "@/i18n/routing";
import { AUTH_TOKEN_KEY, DropdownMap, getDropdowns, getMe } from "@/lib/api";
import { useAuthToken } from "@/hooks/use-auth-token";
import { useMounted } from "@/hooks/use-mounted";
import { isOtherGalleryPhoto, isSuperAdminRole, passportPhotoComparePair } from "@easymatch/shared";
import {
  rejectionMessageForCategory,
  rejectionMessageForPhoto,
} from "@/lib/verification-feedback";
import {
  fetchVerificationBlob,
  getPhoneQueue,
  getVerificationQueue,
  getVerificationSubmission,
  isOfficerRole,
  officerNidUrl,
  officerPhotoUrl,
  removeOtherPhoto,
  reviewPhone,
  reviewVerificationBatch,
  type PhoneQueueItem,
  type VerificationQueueFilters,
  VerificationQueueItem,
  VerificationSubmission,
} from "@/lib/verification";
import {
  draftHasDecisions,
  draftToBatchPayload,
  emptyVerificationReviewDraft,
  stagedDecisionCount,
  type StagedReviewDecision,
  type VerificationReviewDraft,
} from "@/lib/verification-review-draft";

function statusClass(status: string) {
  switch (status) {
    case "approved":
      return "bg-emerald-100 text-emerald-800";
    case "rejected":
      return "bg-red-100 text-red-800";
    default:
      return "bg-amber-100 text-amber-900";
  }
}

type RejectTarget =
  | {
      kind: "photo";
      photoId: string;
      photoType: "primary" | "gallery";
      gallerySortOrder?: number;
    }
  | { kind: "biodata" }
  | { kind: "nid"; subject: "member" | "creator" }
  | { kind: "phone"; userId: string; immediate?: boolean };

export default function VerificationPage() {
  const router = useRouter();
  const locale = useLocale();
  const t = useTranslations("verification");
  const tOfficer = useTranslations("verification.officerContext");
  const tc = useTranslations("common");
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [queue, setQueue] = useState<VerificationQueueItem[]>([]);
  const [phoneQueue, setPhoneQueue] = useState<PhoneQueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [submission, setSubmission] = useState<VerificationSubmission | null>(null);
  const [dropdowns, setDropdowns] = useState<DropdownMap>({});
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<RejectTarget | null>(null);
  const [reviewDraft, setReviewDraft] = useState<VerificationReviewDraft>(
    emptyVerificationReviewDraft,
  );
  const [finishingReview, setFinishingReview] = useState(false);
  const [editingBiodata, setEditingBiodata] = useState(false);
  const [queueQ, setQueueQ] = useState("");
  const [queueCreationMode, setQueueCreationMode] = useState("");
  const [queueGender, setQueueGender] = useState("");
  const [appliedQueueFilters, setAppliedQueueFilters] =
    useState<VerificationQueueFilters>({});
  const appliedQueueFiltersRef = useRef(appliedQueueFilters);
  appliedQueueFiltersRef.current = appliedQueueFilters;
  const [queueSearching, setQueueSearching] = useState(false);
  const mounted = useMounted();
  const authToken = useAuthToken();
  /** Staff-assisted biodata/NID: Super Admin only. Photos: VO or Admin. */
  const canApproveBiodataNid =
    isSuperAdmin || submission?.creationMode !== "staff_assisted";

  const loadQueue = useCallback(async (filters?: VerificationQueueFilters) => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const [items, phones] = await Promise.all([
      getVerificationQueue(token, filters ?? appliedQueueFiltersRef.current),
      getPhoneQueue(token).catch(() => [] as PhoneQueueItem[]),
    ]);
    setQueue(items);
    setPhoneQueue(phones);
    setSelectedId((current) => {
      if (items.length === 0) return null;
      if (current && items.some((item) => item.profileId === current)) {
        return current;
      }
      return items[0].profileId;
    });
  }, []);

  async function handleQueueSearch(event?: FormEvent) {
    event?.preventDefault();
    const next: VerificationQueueFilters = {
      q: queueQ.trim() || undefined,
      creationMode: queueCreationMode || undefined,
      gender: queueGender || undefined,
    };
    setAppliedQueueFilters(next);
    setQueueSearching(true);
    setError(null);
    try {
      await loadQueue(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("searchFailed"));
    } finally {
      setQueueSearching(false);
    }
  }

  async function handleQueueClear() {
    setQueueQ("");
    setQueueCreationMode("");
    setQueueGender("");
    const next: VerificationQueueFilters = {};
    setAppliedQueueFilters(next);
    setQueueSearching(true);
    setError(null);
    try {
      await loadQueue(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("searchFailed"));
    } finally {
      setQueueSearching(false);
    }
  }

  const loadSubmission = useCallback(async (profileId: string) => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const data = await getVerificationSubmission(token, profileId);
    setSubmission(data);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) {
      router.replace("/auth");
      return;
    }

    getMe(token)
      .then((user) => {
        if (!isOfficerRole(user.role)) {
          setAuthorized(false);
          return;
        }
        setAuthorized(true);
        setIsSuperAdmin(isSuperAdminRole(user.role));
        return loadQueue();
      })
      .catch(() => router.replace("/auth"))
      .finally(() => setLoading(false));
  }, [router, loadQueue]);

  useEffect(() => {
    if (!selectedId || !authorized) return;
    setReviewDraft(emptyVerificationReviewDraft());
    loadSubmission(selectedId).catch((err) =>
      setError(err instanceof Error ? err.message : "Failed to load"),
    );
  }, [selectedId, authorized, loadSubmission]);

  useEffect(() => {
    void getDropdowns(locale).then(setDropdowns).catch(() => undefined);
  }, [locale]);

  async function refresh() {
    await loadQueue();
    if (selectedId) {
      await loadSubmission(selectedId);
    }
  }

  function confirmDiscardDraft() {
    if (!draftHasDecisions(reviewDraft)) return true;
    return window.confirm(t("batchReview.discardConfirm"));
  }

  function selectProfile(profileId: string) {
    if (profileId === selectedId) return;
    if (!confirmDiscardDraft()) return;
    setSelectedId(profileId);
    setEditingBiodata(false);
    setMessage(null);
    setError(null);
    setReviewDraft(emptyVerificationReviewDraft());
  }

  function stagePhoto(photoId: string, staged: StagedReviewDecision) {
    setReviewDraft((current) => ({
      ...current,
      photos: { ...current.photos, [photoId]: staged },
    }));
    setMessage(null);
    setError(null);
  }

  function stageBiodata(staged: StagedReviewDecision) {
    setReviewDraft((current) => ({ ...current, biodata: staged }));
    setMessage(null);
    setError(null);
  }

  function stageNid(subject: "member" | "creator", staged: StagedReviewDecision) {
    setReviewDraft((current) => ({
      ...current,
      nid: { ...current.nid, [subject]: staged },
    }));
    setMessage(null);
    setError(null);
  }

  function stagePhone(staged: StagedReviewDecision) {
    setReviewDraft((current) => ({ ...current, phone: staged }));
    setMessage(null);
    setError(null);
  }

  async function handlePhotoReview(
    photoId: string,
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    stagePhoto(photoId, { decision, officerMessage });
  }

  async function handleRemoveOtherPhoto(
    photoId: string,
    kind: "other" | "family" = "other",
  ) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    if (
      !window.confirm(
        t(kind === "family" ? "removeFamilyPhotoConfirm" : "removeOtherPhotoConfirm"),
      )
    ) {
      return;
    }
    setActing(`remove-${photoId}`);
    setError(null);
    try {
      await removeOtherPhoto(token, photoId);
      setReviewDraft((current) => {
        const nextPhotos = { ...current.photos };
        delete nextPhotos[photoId];
        return { ...current, photos: nextPhotos };
      });
      setMessage(t("photoRemoved"));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Remove failed");
    } finally {
      setActing(null);
    }
  }

  async function handleBiodataReview(
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    stageBiodata({ decision, officerMessage });
  }

  async function handleNidReview(
    decision: "approved" | "rejected",
    subject: "member" | "creator" = "member",
    officerMessage?: string,
  ) {
    stageNid(subject, { decision, officerMessage });
  }

  async function handlePhoneReview(
    userId: string,
    decision: "approved" | "rejected",
    officerMessage?: string,
    immediate = false,
  ) {
    if (!immediate) {
      stagePhone({ decision, officerMessage });
      return;
    }
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setActing(`phone-${decision}`);
    setError(null);
    try {
      await reviewPhone(token, userId, decision, officerMessage);
      setMessage(
        t(decision === "approved" ? "phoneApproved" : "phoneRejected"),
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setActing(null);
    }
  }

  async function handleFinishReview() {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token || !submission) return;
    if (!draftHasDecisions(reviewDraft)) {
      setError(t("batchReview.needDecision"));
      return;
    }
    setFinishingReview(true);
    setError(null);
    try {
      await reviewVerificationBatch(
        token,
        submission.profileId,
        draftToBatchPayload(reviewDraft),
      );
      setReviewDraft(emptyVerificationReviewDraft());
      setMessage(t("batchReview.finished"));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setFinishingReview(false);
    }
  }

  async function confirmReject(officerMessage: string) {
    if (!rejectTarget) return;
    const target = rejectTarget;
    setRejectTarget(null);
    if (target.kind === "photo") {
      await handlePhotoReview(target.photoId, "rejected", officerMessage);
      return;
    }
    if (target.kind === "biodata") {
      await handleBiodataReview("rejected", officerMessage);
      return;
    }
    if (target.kind === "phone") {
      await handlePhoneReview(
        target.userId,
        "rejected",
        officerMessage,
        Boolean(target.immediate),
      );
      return;
    }
    await handleNidReview("rejected", target.subject, officerMessage);
  }

  function rejectDialogCopy(target: RejectTarget) {
    if (target.kind === "photo") {
      const titleKey =
        target.photoType === "primary"
          ? "rejectDialog.photoPrimaryTitle"
          : isOtherGalleryPhoto({ id: "", sortOrder: target.gallerySortOrder ?? 0 })
            ? "rejectDialog.otherPhotoTitle"
            : "rejectDialog.familyPhotoTitle";
      const hintKey =
        target.photoType === "primary"
          ? "rejectDialog.photoPrimaryHint"
          : isOtherGalleryPhoto({ id: "", sortOrder: target.gallerySortOrder ?? 0 })
            ? "rejectDialog.otherPhotoHint"
            : "rejectDialog.familyPhotoHint";
      return {
        title: t(titleKey),
        hint: t(hintKey),
      };
    }
    if (target.kind === "biodata") {
      return {
        title: t("rejectDialog.biodataTitle"),
        hint: t("rejectDialog.biodataHint"),
      };
    }
    if (target.kind === "phone") {
      return {
        title: t("rejectDialog.phoneTitle"),
        hint: t("rejectDialog.phoneHint"),
      };
    }
    return {
      title: t(
        target.subject === "creator"
          ? "rejectDialog.creatorNidTitle"
          : "rejectDialog.nidTitle",
      ),
      hint: t(
        target.subject === "creator"
          ? "rejectDialog.creatorNidHint"
          : "rejectDialog.nidHint",
      ),
    };
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-zinc-700">
        {tc("loading")}
      </div>
    );
  }

  if (authorized === false) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-lg font-semibold text-zinc-900">{t("accessDenied")}</p>
        <p className="max-w-md text-sm text-zinc-600">{t("accessDeniedHint")}</p>
        <Link href="/" className="text-sm font-medium text-rose-700 hover:underline">
          {tc("home")}
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-gradient-to-b from-rose-50 to-white px-4 py-10">
      <div className="mx-auto min-w-0 max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link href="/verification/home" className="text-sm font-medium text-rose-700 hover:underline">
              {tc("home")}
            </Link>
            <h1 className="mt-1 text-2xl font-bold text-zinc-900">{t("title")}</h1>
            <p className="text-sm text-zinc-600">{t("subtitle")}</p>
          </div>
          <p className="rounded-full bg-rose-100 px-3 py-1 text-sm font-semibold text-rose-900">
            {t("queueCount", { count: queue.length })}
          </p>
        </div>

        {message && (
          <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</p>
        )}
        {error && (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
        )}

        <div className="rounded-xl border border-sky-200 bg-sky-50/60 px-4 py-3 text-sm text-sky-950">
          <p className="font-semibold">{t("staffAssisted.pageTitle")}</p>
          <p className="mt-1 text-sky-900/80">{t("staffAssisted.pageSubtitle")}</p>
          <Link
            href="/verification/intake"
            className="mt-2 inline-flex font-semibold text-sky-900 underline-offset-2 hover:underline"
          >
            {t("staffAssisted.create")} →
          </Link>
        </div>

        <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
          <aside className="min-w-0 rounded-2xl border border-zinc-300 bg-white p-4 shadow-md">
            <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-zinc-500">
              {t("pendingQueue")}
            </h2>

            <form
              onSubmit={(event) => void handleQueueSearch(event)}
              className="mb-4 space-y-2 border-b border-zinc-200 pb-4"
            >
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-zinc-600">
                  {t("queueSearchLabel")}
                </span>
                <input
                  value={queueQ}
                  onChange={(e) => setQueueQ(e.target.value)}
                  placeholder={t("queueSearchPlaceholder")}
                  className="field-input bg-white text-zinc-950"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-zinc-600">
                  {t("queueCreationMode")}
                </span>
                <select
                  value={queueCreationMode}
                  onChange={(e) => setQueueCreationMode(e.target.value)}
                  className="field-input bg-white text-zinc-950"
                >
                  <option value="" className="bg-white text-zinc-950">
                    {t("queueFilterAll")}
                  </option>
                  <option value="self" className="bg-white text-zinc-950">
                    {t("queueCreationModes.self")}
                  </option>
                  <option value="on_behalf" className="bg-white text-zinc-950">
                    {t("queueCreationModes.on_behalf")}
                  </option>
                  <option
                    value="staff_assisted"
                    className="bg-white text-zinc-950"
                  >
                    {t("queueCreationModes.staff_assisted")}
                  </option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-zinc-600">
                  {t("queueGender")}
                </span>
                <select
                  value={queueGender}
                  onChange={(e) => setQueueGender(e.target.value)}
                  className="field-input bg-white text-zinc-950"
                >
                  <option value="" className="bg-white text-zinc-950">
                    {t("queueFilterAll")}
                  </option>
                  {(dropdowns.gender ?? []).map((option) => (
                    <option
                      key={option.value}
                      value={option.value}
                      className="bg-white text-zinc-950"
                    >
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="submit"
                  disabled={queueSearching}
                  className="rounded-lg bg-rose-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {queueSearching ? tc("loading") : t("queueSearch")}
                </button>
                <button
                  type="button"
                  disabled={queueSearching}
                  onClick={() => void handleQueueClear()}
                  className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 disabled:opacity-60"
                >
                  {t("queueClear")}
                </button>
              </div>
            </form>

            {queue.length === 0 ? (
              <p className="text-sm text-zinc-600">{t("emptyQueue")}</p>
            ) : (
              <ul className="space-y-2">
                {queue.map((item) => (
                  <li key={item.profileId}>
                    <button
                      type="button"
                      onClick={() => selectProfile(item.profileId)}
                      className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${
                        selectedId === item.profileId
                          ? "border-rose-400 bg-rose-50"
                          : "border-zinc-200 hover:border-zinc-300"
                      }`}
                    >
                      <p className="font-semibold text-zinc-900">
                        {item.fullName || t("unnamed")}
                      </p>
                      <p className="text-xs font-mono text-zinc-600">
                        {item.profileCode}
                      </p>
                      <p className="text-xs text-zinc-600">{item.phone}</p>
                      {item.email ? (
                        <p className="text-xs text-zinc-600">{item.email}</p>
                      ) : null}
                      <p className="mt-1 text-xs text-zinc-500">
                        {item.phonePendingReview && t("phonePending")}
                        {item.phonePendingReview &&
                          (item.pendingPhotoCount > 0 ||
                            item.nidReadyForReview ||
                            item.nidIncomplete ||
                            item.biodataPending) &&
                          " · "}
                        {item.pendingPhotoCount > 0 &&
                          t("pendingPhotos", { count: item.pendingPhotoCount })}
                        {item.pendingPhotoCount > 0 &&
                          (item.nidReadyForReview ||
                            item.nidIncomplete ||
                            item.biodataPending) &&
                          " · "}
                        {item.nidReadyForReview && t("nidPending")}
                        {item.nidIncomplete && t("nidIncomplete")}
                        {(item.nidReadyForReview || item.nidIncomplete) &&
                          (item.creatorNidReadyForReview || item.creatorNidIncomplete) &&
                          " · "}
                        {item.creatorNidReadyForReview && t("creatorNidPending")}
                        {item.creatorNidIncomplete && t("nidIncomplete")}
                        {(item.nidReadyForReview ||
                          item.nidIncomplete ||
                          item.creatorNidReadyForReview ||
                          item.creatorNidIncomplete) &&
                          item.biodataPending &&
                          " · "}
                        {item.biodataPending && t("biodataPending")}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {phoneQueue.length > 0 ? (
              <div className="mt-6 space-y-2 border-t border-zinc-200 pt-4">
                <h3 className="text-sm font-bold text-zinc-900">
                  {t("phoneQueueTitle")}
                </h3>
                <p className="text-xs text-zinc-600">{t("phoneQueueHint")}</p>
                <ul className="space-y-2">
                  {phoneQueue.map((item) => (
                    <li
                      key={item.userId}
                      className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm"
                    >
                      <p className="font-semibold text-zinc-900">
                        {item.fullName || item.email || t("unnamed")}
                      </p>
                      <p className="font-mono text-xs text-zinc-700">{item.phone}</p>
                      {item.email ? (
                        <p className="text-xs text-zinc-600">{item.email}</p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {item.profileId ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (item.profileId) selectProfile(item.profileId);
                            }}
                            className="text-xs font-medium text-rose-700 hover:underline"
                          >
                            {t("openProfile")}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={acting?.startsWith("phone-") ?? false}
                          onClick={() =>
                            void handlePhoneReview(item.userId, "approved", undefined, true)
                          }
                          className="rounded bg-emerald-700 px-2 py-1 text-xs font-semibold text-white disabled:opacity-60"
                        >
                          {t("approvePhone")}
                        </button>
                        <button
                          type="button"
                          disabled={acting?.startsWith("phone-") ?? false}
                          onClick={() =>
                            setRejectTarget({
                              kind: "phone",
                              userId: item.userId,
                              immediate: true,
                            })
                          }
                          className="rounded bg-red-700 px-2 py-1 text-xs font-semibold text-white disabled:opacity-60"
                        >
                          {t("rejectPhone")}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>

          <main className="min-w-0 overflow-x-hidden rounded-2xl border border-zinc-300 bg-white p-4 shadow-md sm:p-6">
            {!submission ? (
              <p className="text-sm text-zinc-600">{t("selectSubmission")}</p>
            ) : (
              <div className="space-y-8">
                <section className="rounded-xl border border-zinc-200 bg-white p-4">
                  <h2 className="text-lg font-bold text-zinc-900">{t("applicant")}</h2>
                  <dl className="mt-3 grid min-w-0 grid-cols-1 gap-2 text-sm md:grid-cols-2 [&>*]:min-w-0">
                    <div>
                      <dt className="text-zinc-500">{t("fullName")}</dt>
                      <dd className="font-semibold text-zinc-900">
                        {submission.personal.fullName || t("unnamed")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">{t("email")}</dt>
                      <dd className="font-semibold text-zinc-900">
                        {submission.email || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">{t("phone")}</dt>
                      <dd className="font-semibold text-zinc-900">
                        {submission.phone || "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-500">{t("phoneVerified")}</dt>
                      <dd className="font-semibold text-zinc-900">
                        {submission.phoneReviewStatus === "pending"
                          ? t("phonePending")
                          : submission.phoneVerifiedAt
                            ? t("phoneVerifiedYes")
                            : t("phoneVerifiedNo")}
                      </dd>
                      {submission.phoneReviewedAt || submission.phoneReviewedBy ? (
                        <p className="mt-1 text-xs font-medium text-zinc-600">
                          {officerReviewLabel(
                            locale,
                            submission.phoneReviewedAt ??
                              submission.phoneVerifiedAt,
                            submission.phoneReviewedBy,
                            tOfficer,
                          )}
                        </p>
                      ) : null}
                      {submission.phoneReviewStatus === "rejected" ? (
                        <OfficerInlineRejectionNote
                          message={rejectionMessageForCategory(
                            submission.verificationFeedback,
                            "foreignPhone",
                          )}
                        />
                      ) : null}
                    </div>
                    {submission.identityDocumentKind ? (
                      <div>
                        <dt className="text-zinc-500">{t("identityDocument")}</dt>
                        <dd className="font-semibold text-zinc-900">
                          {submission.identityDocumentKind === "passport"
                            ? t("identityPassport")
                            : t("identityNid")}
                        </dd>
                      </div>
                    ) : null}
                    {submission.phoneReviewStatus === "pending" &&
                    submission.phone ? (
                      reviewDraft.phone ? (
                        <div className="md:col-span-2">
                          <VerificationStagedDecision
                            decision={reviewDraft.phone.decision}
                            officerMessage={reviewDraft.phone.officerMessage}
                            disabled={finishingReview}
                            onUndo={() =>
                              setReviewDraft((current) => ({
                                ...current,
                                phone: null,
                              }))
                            }
                          />
                        </div>
                      ) : (
                      <div className="md:col-span-2 flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={finishingReview}
                          onClick={() =>
                            void handlePhoneReview(submission.userId, "approved")
                          }
                          className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                        >
                          {t("approvePhone")}
                        </button>
                        <button
                          type="button"
                          disabled={finishingReview}
                          onClick={() =>
                            setRejectTarget({
                              kind: "phone",
                              userId: submission.userId,
                            })
                          }
                          className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                        >
                          {t("rejectPhone")}
                        </button>
                      </div>
                      )
                    ) : null}
                    <div>
                      <dt className="text-zinc-500">{t("fullyVerified")}</dt>
                      <dd className="font-semibold text-zinc-900">
                        {submission.isVerified
                          ? submission.verifiedOnBehalf
                            ? submission.nidVerifiedAt
                              ? t("fullyVerifiedOnBehalfDualYes")
                              : t("fullyVerifiedOnBehalfYes")
                            : t("fullyVerifiedYes")
                          : t("fullyVerifiedNo")}
                      </dd>
                    </div>
                    {submission.creationMode === "on_behalf" ? (
                      <div className="md:col-span-2">
                        <dt className="text-zinc-500">{t("creationMode")}</dt>
                        <dd className="break-words font-semibold text-zinc-900">
                          {t("onBehalfProfile", {
                            relation: submission.onBehalfRelation
                              ? t(`onBehalfRelations.${submission.onBehalfRelation}`)
                              : t("onBehalfRelations.someone_else"),
                          })}
                        </dd>
                      </div>
                    ) : null}
                    {submission.creationMode === "staff_assisted" ? (
                      <div className="md:col-span-2">
                        <dt className="text-zinc-500">{t("creationMode")}</dt>
                        <dd className="break-words font-semibold text-sky-900">
                          {t("staffAssisted.badge")}
                          {submission.consentNote
                            ? ` — ${submission.consentNote}`
                            : ""}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {authToken && submission.profileCode ? (
                    <div className="mt-4 border-t border-zinc-100 pt-4">
                      <VerificationAuditBiodataPdfButton
                        profileId={submission.profileId}
                        profileCode={submission.profileCode}
                        authToken={authToken}
                        dropdowns={dropdowns}
                      />
                    </div>
                  ) : null}
                </section>

                <OfficerSubmissionContext
                  createdAt={submission.createdAt}
                  updatedAt={submission.updatedAt}
                  profileBiodataReviewedAt={submission.profileBiodataReviewedAt}
                  profileBiodataReviewedBy={submission.profileBiodataReviewedBy}
                  verifiedAt={submission.verifiedAt}
                  verifiedBy={submission.verifiedBy}
                  isVerified={submission.isVerified}
                  consentedAt={submission.consentedAt}
                  verificationFeedback={submission.verificationFeedback}
                />

                {isSuperAdmin && authToken ? (
                  editingBiodata ? (
                    <AdminBiodataEditForm
                      key={submission.profileId}
                      token={authToken}
                      submission={submission}
                      dropdowns={dropdowns}
                      onCancel={() => setEditingBiodata(false)}
                      onError={setError}
                      onSaved={(next) => {
                        setSubmission(next);
                        setEditingBiodata(false);
                        setMessage(t("adminEditBiodata.saved"));
                      }}
                    />
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/50 px-4 py-3">
                      <p className="text-sm text-rose-950">
                        {t("adminEditBiodata.hint")}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setMessage(null);
                          setEditingBiodata(true);
                        }}
                        className="rounded-lg bg-rose-800 px-3 py-1.5 text-sm font-semibold text-white"
                      >
                        {t("adminEditBiodata.open")}
                      </button>
                    </div>
                  )
                ) : null}

                {!editingBiodata ? (
                  <VerificationProfileDetails
                    submission={submission}
                    acting={acting}
                    onBiodataReview={handleBiodataReview}
                    onRequestBiodataReject={() => setRejectTarget({ kind: "biodata" })}
                    canApprove={canApproveBiodataNid}
                    dropdowns={dropdowns}
                    stagedBiodata={reviewDraft.biodata}
                    onUndoBiodataStage={() =>
                      setReviewDraft((current) => ({ ...current, biodata: null }))
                    }
                  />
                ) : null}

                {submission.profileBiodataReviewStatus !== "pending" &&
                submission.profileBiodataReviewStatus !== "approved" &&
                (submission.photos.some((photo) => photo.status === "pending") ||
                  submission.nidReadyForReview ||
                  submission.creatorNidReadyForReview) ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                    {t("approveAfterSubmit")}
                  </p>
                ) : null}

                <section className="border-t border-zinc-200 pt-8">
                  <h2 className="text-lg font-bold text-zinc-900">{t("photosSection")}</h2>
                  {submission.photos.length === 0 ? (
                    <p className="mt-2 text-sm text-zinc-600">{t("noPhotos")}</p>
                  ) : (
                    (() => {
                      const passportCompare = passportPhotoComparePair(
                        submission.photos,
                      );
                      const renderPhotoCard = (
                        photo: (typeof submission.photos)[number],
                        photoLabelOverride?: string,
                      ) => {
                        const isGalleryPhoto = photo.type === "gallery";
                        const isOtherPhoto =
                          isGalleryPhoto && isOtherGalleryPhoto(photo);
                        const photoLabel =
                          photoLabelOverride ??
                          (photo.type === "primary"
                            ? t("primaryPhoto")
                            : isOtherPhoto
                              ? t("otherPhoto")
                              : t("familyPhoto"));
                        const busy =
                          acting === photo.id ||
                          acting === `remove-${photo.id}`;

                        return (
                        <div
                          key={photo.id}
                          className="rounded-xl border border-zinc-200 bg-white p-3"
                        >
                          {mounted && authToken && photo.mimeType.startsWith("image/") && (
                            <OfficerPhotoPreview
                              token={authToken}
                              path={officerPhotoUrl(
                                submission.profileId,
                                photo.id,
                                "display",
                              )}
                              alt={photoLabel}
                              fetchBlob={fetchVerificationBlob}
                            />
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold uppercase text-zinc-500">
                              {photoLabel}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(photo.status)}`}
                            >
                              {t(`status.${photo.status}`)}
                            </span>
                          </div>
                          {photo.createdAt ? (
                            <p className="mt-1 text-xs text-zinc-500">
                              {t("officerContext.uploadedAt", {
                                date: new Date(photo.createdAt).toLocaleString(),
                              })}
                            </p>
                          ) : null}
                          {photo.status !== "pending" &&
                          (photo.reviewedAt || photo.reviewedBy) ? (
                            <p className="text-xs text-zinc-500">
                              {officerReviewLabel(
                                locale,
                                photo.reviewedAt,
                                photo.reviewedBy,
                                tOfficer,
                              )}
                            </p>
                          ) : null}
                          {photo.status === "rejected" ? (
                            <OfficerInlineRejectionNote
                              message={rejectionMessageForPhoto(
                                submission.verificationFeedback,
                                photo.id,
                                photo.type,
                              )}
                            />
                          ) : null}
                          {photo.status === "pending" && reviewDraft.photos[photo.id] ? (
                            <VerificationStagedDecision
                              decision={reviewDraft.photos[photo.id].decision}
                              officerMessage={
                                reviewDraft.photos[photo.id].officerMessage
                              }
                              disabled={finishingReview}
                              onUndo={() =>
                                setReviewDraft((current) => {
                                  const nextPhotos = { ...current.photos };
                                  delete nextPhotos[photo.id];
                                  return { ...current, photos: nextPhotos };
                                })
                              }
                            />
                          ) : null}
                          {(photo.status === "pending" || isGalleryPhoto) &&
                          !reviewDraft.photos[photo.id] ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {photo.status === "pending" ? (
                                <>
                                  {submission.profileBiodataReviewStatus ===
                                    "pending" ||
                                  submission.profileBiodataReviewStatus ===
                                    "approved" ? (
                                    <button
                                      type="button"
                                      disabled={busy || finishingReview}
                                      onClick={() =>
                                        handlePhotoReview(photo.id, "approved")
                                      }
                                      className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                                    >
                                      {t("approve")}
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    disabled={busy || finishingReview}
                                    onClick={() =>
                                      setRejectTarget({
                                        kind: "photo",
                                        photoId: photo.id,
                                        photoType: photo.type,
                                        gallerySortOrder:
                                          photo.type === "gallery"
                                            ? photo.sortOrder
                                            : undefined,
                                      })
                                    }
                                    className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                                  >
                                    {t("reject")}
                                  </button>
                                </>
                              ) : null}
                              {isGalleryPhoto ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void handleRemoveOtherPhoto(
                                      photo.id,
                                      isOtherPhoto ? "other" : "family",
                                    )
                                  }
                                  className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                                >
                                  {t("remove")}
                                </button>
                              ) : null}
                            </div>
                          ) : isGalleryPhoto && reviewDraft.photos[photo.id] ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleRemoveOtherPhoto(
                                    photo.id,
                                    isOtherPhoto ? "other" : "family",
                                  )
                                }
                                className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                              >
                                {t("remove")}
                              </button>
                            </div>
                          ) : null}
                        </div>
                        );
                      };
                      const otherPhotos = passportCompare
                        ? submission.photos.filter(
                            (photo) =>
                              photo.id !== passportCompare.current.id &&
                              photo.id !== passportCompare.next.id,
                          )
                        : submission.photos;
                      return (
                        <>
                          {passportCompare ? (
                            <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                              <h3 className="text-sm font-bold text-zinc-900">
                                {t("passportCompareTitle")}
                              </h3>
                              <p className="mt-1 text-sm text-zinc-600">
                                {t("passportCompareHint")}
                              </p>
                              <div className="mt-3 grid grid-cols-2 gap-3">
                                {renderPhotoCard(
                                  passportCompare.current,
                                  t("currentApprovedPhoto"),
                                )}
                                {renderPhotoCard(
                                  passportCompare.next,
                                  t("newPassportPhoto"),
                                )}
                              </div>
                            </div>
                          ) : null}
                          {otherPhotos.length > 0 || !passportCompare ? (
                            <div className="mt-4 grid gap-4 sm:grid-cols-2">
                              {(passportCompare
                                ? otherPhotos
                                : submission.photos
                              ).map((photo) => renderPhotoCard(photo))}
                            </div>
                          ) : null}
                        </>
                      );
                    })()
                  )}
                </section>

                {(["creator", "member"] as const)
                  .filter((subject) =>
                    subject === "creator"
                      ? submission.creationMode === "on_behalf"
                      : true,
                  )
                  .map((subject) => {
                    const docs = submission.nidDocuments.filter(
                      (doc) => doc.subject === subject,
                    );
                    const verifiedAt =
                      subject === "creator"
                        ? submission.creatorNidVerifiedAt
                        : submission.nidVerifiedAt;
                    const readyForReview =
                      subject === "creator"
                        ? submission.creatorNidReadyForReview
                        : submission.nidReadyForReview;
                    const incompleteForReview =
                      subject === "creator"
                        ? Boolean(submission.creatorNidIncomplete)
                        : Boolean(submission.nidIncomplete);
                    const sectionTitle =
                      subject === "creator" ? t("creatorNidSection") : t("nidSection");
                    const optional =
                      subject === "member" && submission.creationMode === "on_behalf";

                    return (
                      <section key={subject} className="border-t border-zinc-200 pt-6">
                        <div className="flex flex-wrap items-center gap-3">
                          <h2 className="text-lg font-bold text-zinc-900">
                            {sectionTitle}
                            {optional ? (
                              <span className="ml-2 text-sm font-normal text-zinc-500">
                                ({t("optional")})
                              </span>
                            ) : null}
                          </h2>
                          {verifiedAt ? (
                            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                              {t("nidVerified")}
                            </span>
                          ) : readyForReview || incompleteForReview ? (
                            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                              {t("status.pending")}
                            </span>
                          ) : null}
                        </div>

                        {docs.length === 0 ? (
                          <p className="mt-2 text-sm text-zinc-600">{t("noNid")}</p>
                        ) : (
                          <>
                            <div className="mt-4 grid gap-4 sm:grid-cols-2">
                              {docs.map((doc) => (
                                <div
                                  key={doc.id}
                                  className="rounded-xl border border-zinc-200 p-3"
                                >
                                  <p className="mb-2 text-sm font-semibold text-zinc-900">
                                    {doc.side === "front" ? t("nidFront") : t("nidBack")}
                                  </p>
                                  {mounted && authToken && doc.mimeType.startsWith("image/") ? (
                                    <AuthenticatedBlobImage
                                      token={authToken}
                                      path={officerNidUrl(
                                        submission.profileId,
                                        doc.side,
                                        subject,
                                      )}
                                      alt={doc.side}
                                      fetchBlob={fetchVerificationBlob}
                                      className="mb-2 h-40 w-full rounded-lg border border-zinc-200 bg-white object-contain"
                                    />
                                  ) : mounted && authToken ? (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const blob = await fetchVerificationBlob(
                                          authToken,
                                          officerNidUrl(
                                            submission.profileId,
                                            doc.side,
                                            subject,
                                          ),
                                        );
                                        const url = URL.createObjectURL(blob);
                                        window.open(url, "_blank");
                                        setTimeout(() => URL.revokeObjectURL(url), 60_000);
                                      }}
                                      className="text-sm font-medium text-rose-700 hover:underline"
                                    >
                                      {t("viewPdf")}
                                    </button>
                                  ) : null}
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(doc.status)}`}
                                  >
                                    {t(`status.${doc.status}`)}
                                  </span>
                                  <p className="mt-1 text-xs text-zinc-500">
                                    {t("officerContext.submittedAt", {
                                      date: new Date(
                                        doc.submittedAt,
                                      ).toLocaleString(),
                                    })}
                                  </p>
                                  {doc.reviewedAt || doc.reviewedBy ? (
                                    <p className="text-xs text-zinc-500">
                                      {officerReviewLabel(
                                        locale,
                                        doc.reviewedAt,
                                        doc.reviewedBy,
                                        tOfficer,
                                      )}
                                    </p>
                                  ) : null}
                                </div>
                              ))}
                            </div>

                            {docs.some((doc) => doc.status === "rejected") ? (
                              <OfficerInlineRejectionNote
                                message={rejectionMessageForCategory(
                                  submission.verificationFeedback,
                                  "nid",
                                  { nidSubject: subject },
                                )}
                              />
                            ) : null}

                            {incompleteForReview && !verifiedAt ? (
                              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                                {t("nidIncompleteHint")}
                              </p>
                            ) : null}

                            {(readyForReview || incompleteForReview) && !verifiedAt ? (
                              reviewDraft.nid[subject] ? (
                                <VerificationStagedDecision
                                  decision={reviewDraft.nid[subject]!.decision}
                                  officerMessage={
                                    reviewDraft.nid[subject]!.officerMessage
                                  }
                                  disabled={finishingReview}
                                  onUndo={() =>
                                    setReviewDraft((current) => {
                                      const nextNid = { ...current.nid };
                                      delete nextNid[subject];
                                      return { ...current, nid: nextNid };
                                    })
                                  }
                                />
                              ) : (
                              <div className="mt-4 flex flex-wrap gap-2">
                                {!readyForReview ? null : submission.profileBiodataReviewStatus !==
                                  "pending" &&
                                submission.profileBiodataReviewStatus !==
                                  "approved" ? null : canApproveBiodataNid ? (
                                  <button
                                    type="button"
                                    disabled={finishingReview}
                                    onClick={() => handleNidReview("approved", subject)}
                                    className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    {t("approveNidOnly")}
                                  </button>
                                ) : (
                                  <p className="w-full text-sm font-medium text-amber-900">
                                    {t("staffAssisted.adminApproveOnly")}
                                  </p>
                                )}
                                <button
                                  type="button"
                                  disabled={finishingReview}
                                  onClick={() =>
                                    setRejectTarget({ kind: "nid", subject })
                                  }
                                  className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                                >
                                  {t("rejectNid")}
                                </button>
                              </div>
                              )
                            ) : null}
                          </>
                        )}
                      </section>
                    );
                  })}

                {!editingBiodata ? (
                  <VerificationFinishReviewBar
                    stagedCount={stagedDecisionCount(reviewDraft)}
                    submitting={finishingReview}
                    onFinish={() => void handleFinishReview()}
                    onDiscard={() =>
                      setReviewDraft(emptyVerificationReviewDraft())
                    }
                  />
                ) : null}
              </div>
            )}
          </main>
        </div>
      </div>

      {rejectTarget ? (
        <VerificationRejectDialog
          {...rejectDialogCopy(rejectTarget)}
          submitting={Boolean(acting)}
          onCancel={() => setRejectTarget(null)}
          onConfirm={(officerMessage) => void confirmReject(officerMessage)}
        />
      ) : null}
    </div>
  );
}
