"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { isOtherGalleryPhoto, isStaffAssistedProfile, passportPhotoComparePair } from "@easymatch/shared";
import { AuthenticatedBlobImage } from "@/components/AuthenticatedBlobImage";
import { OfficerPhotoPreview } from "@/components/OfficerPhotoPreview";
import { AdminBiodataEditForm } from "@/components/AdminBiodataEditForm";
import { VerificationProfileDetails } from "@/components/VerificationProfileDetails";
import { VerificationAuditBiodataPdfButton } from "@/components/VerificationAuditBiodataPdfButton";
import { AUTH_TOKEN_KEY, DropdownMap, getDropdowns } from "@/lib/api";
import {
  getAdminMemberProfile,
  getAdminStaffProfile,
  listAdminProfiles,
  unpauseAdminMemberProfile,
  needsChangeReasonsFromSubmission,
  nidIncompleteForReview,
  pendingReviewReasonsFromSubmission,
  type AdminMemberLifecycleStatus,
  type AdminNeedsChangeReason,
  type AdminProfileKind,
  type AdminProfileListItem,
  type AdminProfilesSummary,
  type AdminStaffProfileDetail,
} from "@/lib/admin-profiles";
import { createProfileDeletionRequest, listProfileDeletionRequests } from "@/lib/admin-profile-deletions";
import { AdminMemberMembershipControls } from "@/components/AdminMemberMembershipControls";
import {
  OfficerInlineRejectionNote,
  OfficerSubmissionContext,
  officerReviewLabel,
} from "@/components/OfficerSubmissionContext";
import {
  fetchVerificationBlob,
  officerNidUrl,
  officerPhotoUrl,
  removeOtherPhoto,
  reviewVerificationBatch,
  type VerificationSubmission,
} from "@/lib/verification";
import {
  draftHasDecisions,
  draftToBatchPayload,
  emptyVerificationReviewDraft,
  stagedDecisionCount,
  type StagedReviewDecision,
  type VerificationReviewDraft,
} from "@/lib/verification-review-draft";
import {
  rejectionMessageForCategory,
  rejectionMessageForPhoto,
} from "@/lib/verification-feedback";
import { VerificationRejectDialog } from "@/components/VerificationRejectDialog";
import {
  VerificationFinishReviewBar,
  VerificationStagedDecision,
} from "@/components/VerificationFinishReviewBar";

type MediaRejectTarget =
  | {
      kind: "photo";
      photoId: string;
      photoType: string;
      gallerySortOrder?: number;
    }
  | {
      kind: "nid";
      subject: "member" | "creator";
    }
  | {
      kind: "biodata";
    }
  | {
      kind: "phone";
    };

type AdminProfilesPanelProps = {
  onError: (message: string | null) => void;
  onMessage?: (message: string | null) => void;
  onGoToDeletions?: () => void;
  canRequestDeletion?: boolean;
  canManageMembership?: boolean;
  canEditBiodata?: boolean;
  /** VO / Super Admin can approve pending photos and NID from Profiles. */
  canReviewMedia?: boolean;
  currentUserId?: string | null;
  /** Deep-link from Interests (etc.) — open this member with full admin biodata. */
  initialProfileId?: string | null;
};

function display(value: string | null | undefined) {
  return value?.trim() ? value : "—";
}

function statusClass(status: string) {
  switch (status) {
    case "approved":
      return "bg-emerald-100 text-emerald-800";
    case "rejected":
      return "bg-red-100 text-red-800";
    case "pending":
      return "bg-amber-100 text-amber-900";
    default:
      return "bg-zinc-100 text-zinc-700";
  }
}

function memberStatusClass(status: AdminMemberLifecycleStatus) {
  switch (status) {
    case "verified":
      return "bg-emerald-100 text-emerald-900";
    case "pending_review":
      return "bg-amber-100 text-amber-950";
    case "needs_changes":
      return "bg-red-100 text-red-900";
    case "in_progress":
      return "bg-sky-100 text-sky-900";
    case "no_profile":
      return "bg-zinc-100 text-zinc-700";
    case "paused":
      return "bg-violet-100 text-violet-900";
    case "inactive":
      return "bg-zinc-800 text-white";
    default:
      return "bg-zinc-100 text-zinc-700";
  }
}

const EMPTY_SUMMARY: AdminProfilesSummary = {
  noProfile: 0,
  inProgress: 0,
  pendingReview: 0,
  needsChanges: 0,
  verified: 0,
  paused: 0,
  inactive: 0,
  staff: 0,
};

export function AdminProfilesPanel({
  onError,
  onMessage,
  onGoToDeletions,
  canRequestDeletion = false,
  canManageMembership = false,
  canEditBiodata = false,
  canReviewMedia = true,
  currentUserId = null,
  initialProfileId = null,
}: AdminProfilesPanelProps) {
  const t = useTranslations("admin.profiles");
  const ts = useTranslations("staffProfile.fields");
  const tv = useTranslations("verification");
  const tOfficer = useTranslations("verification.officerContext");
  const tc = useTranslations("common");
  const locale = useLocale();

  const [dropdowns, setDropdowns] = useState<DropdownMap>({});

  const [items, setItems] = useState<AdminProfileListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<AdminProfilesSummary>(EMPTY_SUMMARY);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<AdminProfileKind | "all">("member");
  const [statusFilter, setStatusFilter] = useState<
    AdminMemberLifecycleStatus | "all"
  >("all");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [selected, setSelected] = useState<AdminProfileListItem | null>(null);
  const [memberDetail, setMemberDetail] = useState<VerificationSubmission | null>(null);
  const [staffDetail, setStaffDetail] = useState<AdminStaffProfileDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirming, setDeleteConfirming] = useState(false);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deletionFeedback, setDeletionFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [pendingDeletionUserIds, setPendingDeletionUserIds] = useState<
    Set<string>
  >(new Set());
  const [showDeleted, setShowDeleted] = useState(false);
  const [editingBiodata, setEditingBiodata] = useState(false);
  const [removingPhotoId, setRemovingPhotoId] = useState<string | null>(null);
  const [actingPhotoId, setActingPhotoId] = useState<string | null>(null);
  const [actingNidKey, setActingNidKey] = useState<string | null>(null);
  const [actingBiodataKey, setActingBiodataKey] = useState<string | null>(null);
  const [mediaRejectTarget, setMediaRejectTarget] =
    useState<MediaRejectTarget | null>(null);
  const [reviewDraft, setReviewDraft] = useState<VerificationReviewDraft>(
    emptyVerificationReviewDraft,
  );
  const [finishingReview, setFinishingReview] = useState(false);
  const [unpauseConfirming, setUnpauseConfirming] = useState(false);
  const [unpauseReason, setUnpauseReason] = useState("");
  const [unpauseBusy, setUnpauseBusy] = useState(false);

  async function refreshMemberDetail(profileId: string) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const refreshed = await getAdminMemberProfile(token, profileId);
    setMemberDetail(refreshed);
    const rejected = needsChangeReasonsFromSubmission(refreshed);
    const pending = pendingReviewReasonsFromSubmission(refreshed);
    setSelected((prev) =>
      prev && prev.profileId === profileId
        ? {
            ...prev,
            needsChangeReasons: rejected,
            pendingReviewReasons: pending,
            phoneReviewStatus: refreshed.phoneReviewStatus ?? null,
            isVerified: refreshed.isVerified,
            isPaused: refreshed.isPaused ?? false,
            memberStatus:
              rejected.length > 0
                ? "needs_changes"
                : pending.length > 0
                  ? "pending_review"
                  : refreshed.isPaused
                    ? "paused"
                    : refreshed.isVerified
                      ? "verified"
                      : "in_progress",
          }
        : prev,
    );
    setItems((prev) =>
      prev.map((item) =>
        item.profileId === profileId
          ? {
              ...item,
              needsChangeReasons: rejected,
              pendingReviewReasons: pending,
              phoneReviewStatus: refreshed.phoneReviewStatus ?? null,
              isVerified: refreshed.isVerified,
              isPaused: refreshed.isPaused ?? false,
              memberStatus:
                rejected.length > 0
                  ? "needs_changes"
                  : pending.length > 0
                    ? "pending_review"
                    : refreshed.isPaused
                      ? "paused"
                      : refreshed.isVerified
                        ? "verified"
                        : "in_progress",
            }
          : item,
      ),
    );
  }

  function confirmDiscardDraft() {
    if (!draftHasDecisions(reviewDraft)) return true;
    return window.confirm(tv("batchReview.discardConfirm"));
  }

  function stagePhoto(photoId: string, staged: StagedReviewDecision) {
    setReviewDraft((current) => ({
      ...current,
      photos: { ...current.photos, [photoId]: staged },
    }));
    onError(null);
    onMessage?.(null);
  }

  async function handlePhotoReview(
    photoId: string,
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    if (!memberDetail || !canReviewMedia) return;
    stagePhoto(photoId, { decision, officerMessage });
  }

  async function handleNidReview(
    subject: "member" | "creator",
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    if (!memberDetail || !canReviewMedia) return;
    const staffAssisted = isStaffAssistedProfile(memberDetail);
    if (decision === "approved" && staffAssisted && !canEditBiodata) return;
    setReviewDraft((current) => ({
      ...current,
      nid: { ...current.nid, [subject]: { decision, officerMessage } },
    }));
    onError(null);
    onMessage?.(null);
  }

  function handlePhoneReview(
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    if (!memberDetail || !canReviewMedia) return;
    setReviewDraft((current) => ({
      ...current,
      phone: { decision, officerMessage },
    }));
    onError(null);
    onMessage?.(null);
  }

  async function handleBiodataReview(
    decision: "approved" | "rejected",
    officerMessage?: string,
  ) {
    if (!memberDetail || !canReviewMedia) return;
    const staffAssisted = isStaffAssistedProfile(memberDetail);
    if (decision === "approved" && staffAssisted && !canEditBiodata) return;
    setReviewDraft((current) => ({
      ...current,
      biodata: { decision, officerMessage },
    }));
    onError(null);
    onMessage?.(null);
  }

  async function handleFinishReview() {
    if (!memberDetail || !canReviewMedia) return;
    if (!draftHasDecisions(reviewDraft)) {
      onError(tv("batchReview.needDecision"));
      return;
    }
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setFinishingReview(true);
    onError(null);
    try {
      await reviewVerificationBatch(
        token,
        memberDetail.profileId,
        draftToBatchPayload(reviewDraft),
      );
      setReviewDraft(emptyVerificationReviewDraft());
      await refreshMemberDetail(memberDetail.profileId);
      onMessage?.(tv("batchReview.finished"));
      void loadList();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setFinishingReview(false);
    }
  }

  async function handleUnpause() {
    if (!memberDetail) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setUnpauseBusy(true);
    onError(null);
    try {
      await unpauseAdminMemberProfile(token, memberDetail.profileId, unpauseReason);
      setUnpauseConfirming(false);
      setUnpauseReason("");
      await refreshMemberDetail(memberDetail.profileId);
      onMessage?.(t("unpause.done"));
      void loadList();
    } catch (err) {
      onError(err instanceof Error ? err.message : t("unpause.failed"));
    } finally {
      setUnpauseBusy(false);
    }
  }

  async function handleRemoveOtherPhoto(
    photoId: string,
    kind: "other" | "family" = "other",
  ) {
    if (!memberDetail || !canReviewMedia) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    if (
      !window.confirm(
        tv(
          kind === "family"
            ? "removeFamilyPhotoConfirm"
            : "removeOtherPhotoConfirm",
        ),
      )
    ) {
      return;
    }

    setRemovingPhotoId(photoId);
    onError(null);
    try {
      await removeOtherPhoto(token, photoId);
      setReviewDraft((current) => {
        const nextPhotos = { ...current.photos };
        delete nextPhotos[photoId];
        return { ...current, photos: nextPhotos };
      });
      await refreshMemberDetail(memberDetail.profileId);
      onMessage?.(tv("photoRemoved"));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Remove failed");
    } finally {
      setRemovingPhotoId(null);
    }
  }

  function updateSelectedMembership(userId: string, plan: string, isPaid: boolean) {
    setItems((prev) =>
      prev.map((item) =>
        item.userId === userId
          ? { ...item, subscriptionPlan: plan, isPaidMember: isPaid }
          : item,
      ),
    );
    setSelected((prev) =>
      prev?.userId === userId
        ? { ...prev, subscriptionPlan: plan, isPaidMember: isPaid }
        : prev,
    );
  }

  const loadPendingDeletions = useCallback(async () => {
    if (!canRequestDeletion) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    try {
      const pending = await listProfileDeletionRequests(token, "pending");
      setPendingDeletionUserIds(
        new Set(
          pending
            .filter((request) => request.target.isActive)
            .map((request) => request.target.userId),
        ),
      );
    } catch {
      // Non-blocking; form still works if this fails.
    }
  }, [canRequestDeletion]);

  useEffect(() => {
    void loadPendingDeletions();
  }, [loadPendingDeletions]);

  useEffect(() => {
    void getDropdowns(locale).then(setDropdowns).catch(() => undefined);
  }, [locale]);

  const loadList = useCallback(async () => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    setLoading(true);
    onError(null);
    try {
      const data = await listAdminProfiles(token, {
        page,
        limit: 25,
        q: appliedSearch || undefined,
        kind: statusFilter === "all" ? kind : "member",
        includeInactive:
          (canRequestDeletion && showDeleted) || statusFilter === "inactive",
        status: statusFilter,
      });
      setItems(data.items);
      setTotal(data.total);
      setSummary(data.summary ?? EMPTY_SUMMARY);
      setSelected((current) => {
        if (!current) return null;
        const stillVisible = data.items.some(
          (item) => item.userId === current.userId,
        );
        if (stillVisible) return current;
        // Keep deep-linked member open even if not on the current list page.
        if (
          initialProfileId &&
          current.profileId &&
          current.profileId === initialProfileId
        ) {
          return current;
        }
        setMemberDetail(null);
        setStaffDetail(null);
        return null;
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load profiles");
    } finally {
      setLoading(false);
    }
  }, [
    appliedSearch,
    canRequestDeletion,
    initialProfileId,
    kind,
    onError,
    page,
    showDeleted,
    statusFilter,
  ]);

  function applyStatusFilter(next: AdminMemberLifecycleStatus | "all") {
    if (!confirmDiscardDraft()) return;
    setStatusFilter((current) => (current === next ? "all" : next));
    setPage(1);
    setSelected(null);
    setMemberDetail(null);
    setStaffDetail(null);
    setReviewDraft(emptyVerificationReviewDraft());
    if (next !== "all" && next !== "inactive") {
      setKind("member");
    }
  }

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(
    async (item: AdminProfileListItem) => {
      const token = localStorage.getItem(AUTH_TOKEN_KEY);
      if (!token) return;

      setSelected(item);
      setMemberDetail(null);
      setStaffDetail(null);
      setReviewDraft(emptyVerificationReviewDraft());
      setDetailLoading(true);
      setDeletionFeedback(null);
      setDeleteConfirming(false);
      setDeleteReason("");
      setEditingBiodata(false);
      setUnpauseConfirming(false);
      setUnpauseReason("");
      onError(null);

      try {
        if (item.kind === "member" && item.profileId) {
          const detail = await getAdminMemberProfile(token, item.profileId);
          setMemberDetail(detail);
          const rejected = needsChangeReasonsFromSubmission(detail);
          const pending = pendingReviewReasonsFromSubmission(detail);
          setSelected({
            ...item,
            needsChangeReasons: rejected,
            pendingReviewReasons: pending,
            phoneReviewStatus: detail.phoneReviewStatus ?? null,
            memberStatus:
              rejected.length > 0
                ? "needs_changes"
                : pending.length > 0
                  ? "pending_review"
                  : item.memberStatus,
          });
        } else if (item.kind === "staff") {
          setStaffDetail(await getAdminStaffProfile(token, item.userId));
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to load profile");
        setSelected(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [onError],
  );

  useEffect(() => {
    const profileId = initialProfileId?.trim();
    if (!profileId) return;

    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    let cancelled = false;
    setDetailLoading(true);
    onError(null);

    void getAdminMemberProfile(token, profileId)
      .then((detail) => {
        if (cancelled) return;
        const rejected = needsChangeReasonsFromSubmission(detail);
        const pending = pendingReviewReasonsFromSubmission(detail);
        const listItem: AdminProfileListItem = {
          userId: detail.userId,
          kind: "member",
          role: "member",
          phone: detail.phone,
          email: detail.email ?? null,
          isActive: true,
          profileId: detail.profileId,
          profileCode: detail.profileCode ?? null,
          fullName: detail.personal.fullName,
          designation: null,
          officeDistrict: null,
          isVerified: detail.isVerified,
          memberStatus:
            rejected.length > 0
              ? "needs_changes"
              : pending.length > 0
                ? "pending_review"
                : detail.isVerified
                  ? "verified"
                  : "in_progress",
          needsChangeReasons: rejected,
          pendingReviewReasons: pending,
          phoneReviewStatus: detail.phoneReviewStatus ?? null,
          subscriptionPlan: null,
          isPaidMember: false,
          updatedAt: new Date().toISOString(),
        };
        setSelected(listItem);
        setMemberDetail(detail);
        setStaffDetail(null);
        setEditingBiodata(false);
        if (detail.profileCode) {
          setSearch(detail.profileCode);
          setAppliedSearch(detail.profileCode);
          setKind("member");
          setPage(1);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        onError(err instanceof Error ? err.message : "Failed to load profile");
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialProfileId, onError]);

  const totalPages = Math.max(1, Math.ceil(total / 25));

  const canDeleteSelected =
    canRequestDeletion &&
    selected?.isActive &&
    currentUserId !== null &&
    selected.userId !== currentUserId;

  const hasPendingDeletion =
    selected != null && pendingDeletionUserIds.has(selected.userId);

  async function handleRequestDeletion() {
    if (!selected) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    setDeleteSubmitting(true);
    setDeletionFeedback(null);
    onError(null);
    onMessage?.(null);
    try {
      await createProfileDeletionRequest(
        token,
        selected.userId,
        deleteReason.trim() || undefined,
      );
      setDeleteConfirming(false);
      setDeleteReason("");
      setPendingDeletionUserIds((current) => {
        const next = new Set(current);
        next.add(selected.userId);
        return next;
      });
      const successText = t("deletionRequested");
      setDeletionFeedback({ type: "success", text: successText });
      onMessage?.(successText);
    } catch (err) {
      const errorText =
        err instanceof Error ? err.message : t("deletionRequestFailed");
      setDeletionFeedback({ type: "error", text: errorText });
      onError(errorText);
    } finally {
      setDeleteSubmitting(false);
    }
  }

  function renderDeletionRequest() {
    if (!canRequestDeletion || !selected?.isActive) return null;

    if (currentUserId !== null && selected.userId === currentUserId) {
      return (
        <section className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
          <p className="text-sm text-zinc-600">{t("cannotDeleteSelf")}</p>
        </section>
      );
    }

    if (hasPendingDeletion) {
      return (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-900">
            {t("deletionPending")}
          </p>
          <p className="mt-1 text-xs text-amber-800">{t("deletionPendingHint")}</p>
          {onGoToDeletions ? (
            <button
              type="button"
              onClick={onGoToDeletions}
              className="mt-3 rounded-lg bg-rose-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-900"
            >
              {t("viewDeletionQueue")}
            </button>
          ) : null}
        </section>
      );
    }

    return (
      <section className="rounded-xl border border-red-200 bg-red-50 p-4">
        <h3 className="text-sm font-bold text-red-900">{t("requestDeletionTitle")}</h3>
        <p className="mt-1 text-xs text-red-800">{t("requestDeletionHint")}</p>

        {deletionFeedback ? (
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-sm ${
              deletionFeedback.type === "success"
                ? "bg-emerald-100 text-emerald-900"
                : "bg-red-100 text-red-900"
            }`}
          >
            {deletionFeedback.text}
          </p>
        ) : null}

        {deletionFeedback?.type === "success" && onGoToDeletions ? (
          <button
            type="button"
            onClick={onGoToDeletions}
            className="mt-3 rounded-lg bg-rose-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-900"
          >
            {t("viewDeletionQueue")}
          </button>
        ) : null}

        {!deletionFeedback || deletionFeedback.type === "error" ? (
          !deleteConfirming ? (
            <button
              type="button"
              onClick={() => {
                setDeleteConfirming(true);
                setDeletionFeedback(null);
              }}
              className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-900 hover:bg-red-100"
            >
              {t("requestDeletion")}
            </button>
          ) : (
            <div className="mt-3 space-y-2">
              <textarea
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder={t("deletionReasonPlaceholder")}
                className="field-input min-h-[80px] w-full"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={deleteSubmitting}
                  onClick={() => void handleRequestDeletion()}
                  className="rounded-lg bg-red-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-900 disabled:opacity-60"
                >
                  {deleteSubmitting
                    ? t("submittingDeletionRequest")
                    : t("confirmDeletionRequest")}
                </button>
                <button
                  type="button"
                  disabled={deleteSubmitting}
                  onClick={() => {
                    setDeleteConfirming(false);
                    setDeleteReason("");
                  }}
                  className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-60"
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          )
        ) : null}
      </section>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <section className="min-w-0 rounded-2xl border border-zinc-300 bg-white p-4 shadow-md sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-zinc-900">{t("title")}</h2>
            <p className="text-sm text-zinc-600">{t("hint")}</p>
          </div>
          <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700">
            {t("count", { count: total })}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {(["all", "member", "staff"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                if (!confirmDiscardDraft()) return;
                setKind(value);
                setStatusFilter("all");
                setPage(1);
                setSelected(null);
                setReviewDraft(emptyVerificationReviewDraft());
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                kind === value && statusFilter === "all"
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              {t(`filters.${value}`)}
            </button>
          ))}
        </div>

        <p className="mt-3 text-xs text-zinc-500">{t("statusFiltersHint")}</p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {(
            [
              {
                key: "verified" as const,
                count: summary.verified,
                labelKey: "summary.verified" as const,
                activeClass: "bg-emerald-200 text-emerald-950 ring-2 ring-emerald-500",
                idleClass: "bg-emerald-100 text-emerald-900 hover:bg-emerald-200",
              },
              {
                key: "pending_review" as const,
                count: summary.pendingReview,
                labelKey: "summary.pendingReview" as const,
                activeClass: "bg-amber-200 text-amber-950 ring-2 ring-amber-500",
                idleClass: "bg-amber-100 text-amber-900 hover:bg-amber-200",
              },
              {
                key: "needs_changes" as const,
                count: summary.needsChanges,
                labelKey: "summary.needsChanges" as const,
                activeClass: "bg-red-200 text-red-950 ring-2 ring-red-500",
                idleClass: "bg-red-100 text-red-900 hover:bg-red-200",
              },
              {
                key: "in_progress" as const,
                count: summary.inProgress,
                labelKey: "summary.inProgress" as const,
                activeClass: "bg-sky-200 text-sky-950 ring-2 ring-sky-500",
                idleClass: "bg-sky-100 text-sky-900 hover:bg-sky-200",
              },
              {
                key: "no_profile" as const,
                count: summary.noProfile,
                labelKey: "summary.noProfile" as const,
                activeClass: "bg-zinc-300 text-zinc-950 ring-2 ring-zinc-500",
                idleClass: "bg-zinc-200 text-zinc-800 hover:bg-zinc-300",
              },
              {
                key: "paused" as const,
                count: summary.paused,
                labelKey: "summary.paused" as const,
                activeClass: "bg-violet-200 text-violet-950 ring-2 ring-violet-500",
                idleClass: "bg-violet-100 text-violet-900 hover:bg-violet-200",
              },
            ] as const
          ).map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => applyStatusFilter(chip.key)}
              aria-pressed={statusFilter === chip.key}
              className={`rounded-full px-2.5 py-1 font-medium transition ${
                statusFilter === chip.key ? chip.activeClass : chip.idleClass
              }`}
            >
              {t(chip.labelKey, { count: chip.count })}
            </button>
          ))}
          {kind === "all" || kind === "staff" ? (
            <button
              type="button"
              onClick={() => {
                setKind("staff");
                setStatusFilter("all");
                setPage(1);
                setSelected(null);
              }}
              className="rounded-full bg-blue-100 px-2.5 py-1 font-medium text-blue-900"
            >
              {t("summary.staff", { count: summary.staff })}
            </button>
          ) : null}
          {canRequestDeletion && (showDeleted || statusFilter === "inactive") ? (
            <button
              type="button"
              onClick={() => applyStatusFilter("inactive")}
              aria-pressed={statusFilter === "inactive"}
              className={`rounded-full px-2.5 py-1 font-medium transition ${
                statusFilter === "inactive"
                  ? "bg-zinc-800 text-white ring-2 ring-zinc-600"
                  : "bg-zinc-700 text-white hover:bg-zinc-800"
              }`}
            >
              {t("summary.inactive", { count: summary.inactive })}
            </button>
          ) : null}
        </div>

        {canRequestDeletion ? (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-zinc-700">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => {
                setShowDeleted(e.target.checked);
                if (!e.target.checked && statusFilter === "inactive") {
                  setStatusFilter("all");
                }
                setPage(1);
                setSelected(null);
                setMemberDetail(null);
                setStaffDetail(null);
              }}
              className="rounded border-zinc-300"
            />
            {t("showDeletedAccounts")}
          </label>
        ) : null}

        <form
          className="mt-4 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!confirmDiscardDraft()) return;
            setPage(1);
            setAppliedSearch(search.trim());
            setSelected(null);
            setReviewDraft(emptyVerificationReviewDraft());
          }}
        >
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="field-input min-w-[220px] flex-1"
          />
          <button
            type="submit"
            className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
          >
            {t("search")}
          </button>
        </form>

        {loading ? (
          <p className="mt-6 text-sm text-zinc-600">{tc("loading")}</p>
        ) : items.length === 0 ? (
          <p className="mt-6 text-sm text-zinc-600">{t("empty")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-zinc-100">
            {items.map((item) => (
              <li key={item.userId}>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      selected?.userId !== item.userId &&
                      !confirmDiscardDraft()
                    ) {
                      return;
                    }
                    void loadDetail(item);
                  }}
                  className={`w-full px-2 py-3 text-left transition hover:bg-zinc-50 ${
                    selected?.userId === item.userId ? "bg-rose-50" : ""
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-900">
                      {display(item.fullName) || t("unnamed")}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        item.kind === "staff"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {t(`kind.${item.kind}`)}
                    </span>
                    {item.kind === "member" && item.memberStatus ? (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${memberStatusClass(item.memberStatus)}`}
                      >
                        {t(`status.${item.memberStatus}`)}
                      </span>
                    ) : null}
                    {!item.isActive && item.memberStatus !== "inactive" ? (
                      <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                        {t("deleted")}
                      </span>
                    ) : null}
                    {item.kind === "member" && item.subscriptionPlan ? (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          item.isPaidMember
                            ? "bg-amber-100 text-amber-900"
                            : "bg-zinc-100 text-zinc-600"
                        }`}
                      >
                        {item.subscriptionPlan}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-zinc-600">
                    {t("roleLabel", { role: t(`roles.${item.role}` as "roles.individual") })}
                    {item.profileCode ? ` · ${t("profileCode", { code: item.profileCode })}` : ""}
                  </p>
                  <p className="text-xs font-medium text-zinc-700">
                    {item.kind === "staff"
                      ? t("loginEmail", { value: display(item.email) })
                      : [
                          item.email
                            ? t("loginEmail", { value: display(item.email) })
                            : null,
                          item.phone
                            ? t("loginPhone", { value: display(item.phone) })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || t("loginPhone", { value: "—" })}
                  </p>
                  {item.kind === "member" &&
                  item.needsChangeReasons &&
                  item.needsChangeReasons.length > 0 ? (
                    <p className="mt-1 text-xs font-medium text-red-800">
                      {t("needsChangesTitle")}:{" "}
                      {item.needsChangeReasons
                        .map((reason) =>
                          t(`needsChangeReasons.${reason}` as "needsChangeReasons.biodata"),
                        )
                        .join(" · ")}
                    </p>
                  ) : null}
                  {item.kind === "member" &&
                  item.pendingReviewReasons &&
                  item.pendingReviewReasons.length > 0 &&
                  !(item.needsChangeReasons && item.needsChangeReasons.length > 0) ? (
                    <p className="mt-1 text-xs font-medium text-amber-900">
                      {t("pendingReviewTitle")}:{" "}
                      {item.pendingReviewReasons
                        .map((reason) =>
                          t(
                            `pendingReviewReasons.${reason}` as "pendingReviewReasons.biodata",
                          ),
                        )
                        .join(" · ")}
                    </p>
                  ) : null}
                  {item.kind === "staff" && item.designation ? (
                    <p className="text-xs text-zinc-500">{item.designation}</p>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 ? (
          <div className="mt-4 flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 disabled:opacity-50"
            >
              {t("prevPage")}
            </button>
            <span className="text-xs text-zinc-600">
              {t("pageOf", { page, total: totalPages })}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 disabled:opacity-50"
            >
              {t("nextPage")}
            </button>
          </div>
        ) : null}
      </section>

      <section className="min-w-0 rounded-2xl border border-zinc-300 bg-white p-4 shadow-md sm:p-6">
        {!selected ? (
          <p className="text-sm text-zinc-600">{t("selectProfile")}</p>
        ) : detailLoading ? (
          <p className="text-sm text-zinc-600">{tc("loading")}</p>
        ) : selected.kind === "member" && memberDetail ? (
          <div className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">
                {display(memberDetail.personal.fullName) || t("unnamed")}
              </h2>
              <p className="text-sm text-zinc-600">
                {memberDetail.profileCode
                  ? t("profileCode", { code: memberDetail.profileCode })
                  : null}
              </p>
            </div>

            {memberDetail.isPaused ? (
              <div className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-950">
                <p className="font-semibold">{t("unpause.title")}</p>
                <p className="mt-1">{t("unpause.hint")}</p>
                {memberDetail.pausedAt ? (
                  <p className="mt-1 text-xs text-violet-800">
                    {t("unpause.since", {
                      when: new Date(memberDetail.pausedAt).toLocaleString(),
                    })}
                  </p>
                ) : null}
                {unpauseConfirming ? (
                  <div className="mt-3 space-y-2">
                    <label className="block text-xs font-medium text-violet-900">
                      {t("unpause.reasonLabel")}
                      <textarea
                        value={unpauseReason}
                        onChange={(event) => setUnpauseReason(event.target.value)}
                        rows={2}
                        maxLength={500}
                        className="mt-1 w-full rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm text-zinc-900"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={unpauseBusy}
                        onClick={() => void handleUnpause()}
                        className="rounded-lg bg-violet-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {unpauseBusy ? t("unpause.working") : t("unpause.confirm")}
                      </button>
                      <button
                        type="button"
                        disabled={unpauseBusy}
                        onClick={() => {
                          setUnpauseConfirming(false);
                          setUnpauseReason("");
                        }}
                        className="rounded-lg border border-violet-300 px-3 py-1.5 text-xs font-semibold text-violet-900"
                      >
                        {tc("cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onError(null);
                      setUnpauseConfirming(true);
                    }}
                    className="mt-3 rounded-lg bg-violet-800 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    {t("unpause.open")}
                  </button>
                )}
              </div>
            ) : null}

            <OfficerSubmissionContext
              createdAt={memberDetail.createdAt}
              updatedAt={memberDetail.updatedAt}
              profileBiodataReviewedAt={memberDetail.profileBiodataReviewedAt}
              profileBiodataReviewedBy={memberDetail.profileBiodataReviewedBy}
              verifiedAt={memberDetail.verifiedAt}
              verifiedBy={memberDetail.verifiedBy}
              isVerified={memberDetail.isVerified}
              consentedAt={memberDetail.consentedAt}
              verificationFeedback={memberDetail.verificationFeedback}
            />

            {selected.needsChangeReasons &&
            selected.needsChangeReasons.length > 0 ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950">
                <p className="font-semibold">{t("needsChangesTitle")}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {selected.needsChangeReasons.map(
                    (reason: AdminNeedsChangeReason) => (
                      <li key={reason}>
                        {t(
                          `needsChangeReasons.${reason}` as "needsChangeReasons.biodata",
                        )}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ) : selected.pendingReviewReasons &&
              selected.pendingReviewReasons.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <p className="font-semibold">{t("pendingReviewTitle")}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {selected.pendingReviewReasons.map(
                    (reason: AdminNeedsChangeReason) => (
                      <li key={reason}>
                        {t(
                          `pendingReviewReasons.${reason}` as "pendingReviewReasons.biodata",
                        )}
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ) : null}

            <dl className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm md:grid-cols-2 [&>*]:min-w-0">
              <div>
                <dt className="text-zinc-500">{t("loginEmailLabel")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {display(memberDetail.email)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{t("loginPhoneLabel")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {display(memberDetail.phone)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{tv("phoneVerified")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {memberDetail.phoneVerifiedAt
                    ? tv("phoneVerifiedYes")
                    : tv("phoneVerifiedNo")}
                </dd>
                {memberDetail.phoneReviewedAt || memberDetail.phoneReviewedBy ? (
                  <p className="mt-1 text-xs font-medium text-zinc-600">
                    {officerReviewLabel(
                      locale,
                      memberDetail.phoneReviewedAt ??
                        memberDetail.phoneVerifiedAt,
                      memberDetail.phoneReviewedBy,
                      tOfficer,
                    )}
                  </p>
                ) : null}
              </div>
              <div>
                <dt className="text-zinc-500">{t("phoneReviewLabel")}</dt>
                <dd
                  className={`font-semibold ${
                    (memberDetail.phoneReviewStatus ??
                      selected.phoneReviewStatus) === "rejected"
                      ? "text-red-800"
                      : "text-zinc-900"
                  }`}
                >
                  {t(
                    `phoneReviewStatus.${
                      memberDetail.phoneReviewStatus ??
                      selected.phoneReviewStatus ??
                      "none"
                    }` as "phoneReviewStatus.none",
                  )}
                </dd>
                {canReviewMedia &&
                memberDetail.phoneReviewStatus === "pending" &&
                memberDetail.phone ? (
                  reviewDraft.phone ? (
                    <div className="mt-2">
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
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={finishingReview}
                        onClick={() => handlePhoneReview("approved")}
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        {tv("approvePhone")}
                      </button>
                      <button
                        type="button"
                        disabled={finishingReview}
                        onClick={() => setMediaRejectTarget({ kind: "phone" })}
                        className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        {tv("rejectPhone")}
                      </button>
                    </div>
                  )
                ) : null}
              </div>
              <div>
                <dt className="text-zinc-500">{t("accountStatus")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {selected.isActive ? t("active") : t("inactive")}
                </dd>
              </div>
            </dl>

            {canManageMembership ? (
              <AdminMemberMembershipControls
                userId={selected.userId}
                subscriptionPlan={selected.subscriptionPlan}
                isPaidMember={selected.isPaidMember ?? false}
                onUpdated={(plan, isPaid) =>
                  updateSelectedMembership(selected.userId, plan, isPaid)
                }
              />
            ) : null}

            {memberDetail.profileCode ? (
              <VerificationAuditBiodataPdfButton
                profileId={memberDetail.profileId}
                profileCode={memberDetail.profileCode}
                authToken={localStorage.getItem(AUTH_TOKEN_KEY) ?? ""}
                dropdowns={dropdowns}
              />
            ) : null}

            {canEditBiodata ? (
              editingBiodata ? (
                <AdminBiodataEditForm
                  key={memberDetail.profileId}
                  token={localStorage.getItem(AUTH_TOKEN_KEY) ?? ""}
                  submission={memberDetail}
                  dropdowns={dropdowns}
                  onCancel={() => setEditingBiodata(false)}
                  onError={onError}
                  onSaved={(next) => {
                    setMemberDetail(next);
                    setEditingBiodata(false);
                    onMessage?.(t("editBiodata.saved"));
                  }}
                />
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/50 px-4 py-3">
                  <p className="text-sm text-rose-950">{t("editBiodata.entryHint")}</p>
                  <button
                    type="button"
                    onClick={() => {
                      onError(null);
                      onMessage?.(null);
                      setEditingBiodata(true);
                    }}
                    className="rounded-lg bg-rose-800 px-3 py-1.5 text-sm font-semibold text-white"
                  >
                    {t("editBiodata.open")}
                  </button>
                </div>
              )
            ) : null}

            {!editingBiodata ? (
              <VerificationProfileDetails
                submission={memberDetail}
                acting={actingBiodataKey}
                onBiodataReview={(decision) => {
                  if (decision === "approved") {
                    void handleBiodataReview("approved");
                    return;
                  }
                  setMediaRejectTarget({ kind: "biodata" });
                }}
                onRequestBiodataReject={() =>
                  setMediaRejectTarget({ kind: "biodata" })
                }
                readOnly={!canReviewMedia}
                canApprove={
                  !isStaffAssistedProfile(memberDetail) || canEditBiodata
                }
                dropdowns={dropdowns}
                stagedBiodata={reviewDraft.biodata}
                onUndoBiodataStage={() =>
                  setReviewDraft((current) => ({ ...current, biodata: null }))
                }
              />
            ) : null}

            {memberDetail.profileBiodataReviewStatus !== "pending" &&
            memberDetail.profileBiodataReviewStatus !== "approved" &&
            (memberDetail.photos.some((photo) => photo.status === "pending") ||
              memberDetail.nidReadyForReview ||
              memberDetail.creatorNidReadyForReview) ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                {tv("approveAfterSubmit")}
              </p>
            ) : null}

            {memberDetail.photos.length > 0 ? (
              <section>
                <h3 className="text-sm font-bold uppercase tracking-wide text-zinc-600">
                  {tv("photosSection")}
                </h3>
                {(() => {
                  const passportCompare = passportPhotoComparePair(
                    memberDetail.photos,
                  );
                  const renderPhotoCard = (
                    photo: (typeof memberDetail.photos)[number],
                    photoLabelOverride?: string,
                  ) => {
                    const isGalleryPhoto = photo.type === "gallery";
                    const isOtherPhoto =
                      isGalleryPhoto && isOtherGalleryPhoto(photo);
                    const photoLabel =
                      photoLabelOverride ??
                      (photo.type === "primary"
                        ? tv("primaryPhoto")
                        : isOtherPhoto
                          ? tv("otherPhoto")
                          : tv("familyPhoto"));
                    const busy =
                      actingPhotoId === photo.id ||
                      removingPhotoId === photo.id;

                    return (
                      <div
                        key={photo.id}
                        className="rounded-xl border border-zinc-200 bg-white p-3"
                      >
                        {photo.mimeType.startsWith("image/") && (
                          <OfficerPhotoPreview
                            token={localStorage.getItem(AUTH_TOKEN_KEY) ?? ""}
                            path={officerPhotoUrl(
                              memberDetail.profileId,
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
                            {tv(`status.${photo.status}`)}
                          </span>
                        </div>
                        {photo.createdAt ? (
                          <p className="mt-1 text-xs text-zinc-500">
                            {tv("officerContext.uploadedAt", {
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
                              memberDetail.verificationFeedback,
                              photo.id,
                              photo.type,
                            )}
                          />
                        ) : null}
                        {canReviewMedia &&
                        photo.status === "pending" &&
                        reviewDraft.photos[photo.id] ? (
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
                        {(canReviewMedia &&
                          photo.status === "pending" &&
                          !reviewDraft.photos[photo.id]) ||
                        (canReviewMedia && isGalleryPhoto) ? (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {canReviewMedia &&
                            photo.status === "pending" &&
                            !reviewDraft.photos[photo.id] ? (
                              <>
                                {memberDetail.profileBiodataReviewStatus ===
                                  "pending" ||
                                memberDetail.profileBiodataReviewStatus ===
                                  "approved" ? (
                                  <button
                                    type="button"
                                    disabled={busy || finishingReview}
                                    onClick={() =>
                                      void handlePhotoReview(
                                        photo.id,
                                        "approved",
                                      )
                                    }
                                    className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                                  >
                                    {tv("approve")}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy || finishingReview}
                                  onClick={() =>
                                    setMediaRejectTarget({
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
                                  {tv("reject")}
                                </button>
                              </>
                            ) : null}
                            {canReviewMedia && isGalleryPhoto ? (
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
                                {tv("remove")}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  };
                  const otherPhotos = passportCompare
                    ? memberDetail.photos.filter(
                        (photo) =>
                          photo.id !== passportCompare.current.id &&
                          photo.id !== passportCompare.next.id,
                      )
                    : memberDetail.photos;
                  return (
                    <>
                      {passportCompare ? (
                        <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                          <h4 className="text-sm font-bold text-zinc-900">
                            {tv("passportCompareTitle")}
                          </h4>
                          <p className="mt-1 text-sm text-zinc-600">
                            {tv("passportCompareHint")}
                          </p>
                          <div className="mt-3 grid grid-cols-2 gap-3">
                            {renderPhotoCard(
                              passportCompare.current,
                              tv("currentApprovedPhoto"),
                            )}
                            {renderPhotoCard(
                              passportCompare.next,
                              tv("newPassportPhoto"),
                            )}
                          </div>
                        </div>
                      ) : null}
                      {otherPhotos.length > 0 || !passportCompare ? (
                        <div className="mt-3 grid gap-4 sm:grid-cols-2">
                          {(passportCompare
                            ? otherPhotos
                            : memberDetail.photos
                          ).map((photo) => renderPhotoCard(photo))}
                        </div>
                      ) : null}
                    </>
                  );
                })()}
              </section>
            ) : null}

            {(["creator", "member"] as const)
              .filter((subject) =>
                subject === "creator"
                  ? memberDetail.creationMode === "on_behalf"
                  : true,
              )
              .map((subject) => {
                const docs = memberDetail.nidDocuments.filter(
                  (doc) => doc.subject === subject,
                );
                const verifiedAt =
                  subject === "creator"
                    ? memberDetail.creatorNidVerifiedAt
                    : memberDetail.nidVerifiedAt;
                const readyForReview =
                  subject === "creator"
                    ? memberDetail.creatorNidReadyForReview
                    : memberDetail.nidReadyForReview;
                const incompleteForReview =
                  memberDetail.nidIncomplete != null ||
                  memberDetail.creatorNidIncomplete != null
                    ? subject === "creator"
                      ? Boolean(memberDetail.creatorNidIncomplete)
                      : Boolean(memberDetail.nidIncomplete)
                    : nidIncompleteForReview(memberDetail, subject);
                const sectionTitle =
                  subject === "creator"
                    ? tv("creatorNidSection")
                    : tv("nidSection");
                const optional =
                  subject === "member" &&
                  memberDetail.creationMode === "on_behalf";
                const authToken =
                  localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
                const staffAssisted = isStaffAssistedProfile(memberDetail);
                const biodataSubmitted =
                  memberDetail.profileBiodataReviewStatus === "pending" ||
                  memberDetail.profileBiodataReviewStatus === "approved";
                const canApproveNid =
                  canReviewMedia &&
                  biodataSubmitted &&
                  (!staffAssisted || canEditBiodata);
                const nidBusy =
                  actingNidKey === `nid-${subject}-approved` ||
                  actingNidKey === `nid-${subject}-rejected`;

                return (
                  <section key={subject}>
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-sm font-bold uppercase tracking-wide text-zinc-600">
                        {sectionTitle}
                        {optional ? (
                          <span className="ml-2 text-xs font-normal normal-case text-zinc-500">
                            ({tv("optional")})
                          </span>
                        ) : null}
                      </h3>
                      {verifiedAt ? (
                        <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                          {tv("nidVerified")}
                        </span>
                      ) : readyForReview || incompleteForReview ? (
                        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                          {tv("status.pending")}
                        </span>
                      ) : null}
                    </div>

                    {docs.length === 0 ? (
                      <p className="mt-2 text-sm text-zinc-600">{tv("noNid")}</p>
                    ) : (
                      <div className="mt-3 grid gap-4 sm:grid-cols-2">
                        {docs.map((doc) => (
                          <div
                            key={doc.id}
                            className="rounded-xl border border-zinc-200 p-3"
                          >
                            <p className="mb-2 text-sm font-semibold text-zinc-900">
                              {doc.side === "front"
                                ? tv("nidFront")
                                : tv("nidBack")}
                            </p>
                            {doc.mimeType.startsWith("image/") ? (
                              <AuthenticatedBlobImage
                                token={authToken}
                                path={officerNidUrl(
                                  memberDetail.profileId,
                                  doc.side,
                                  subject,
                                )}
                                alt={doc.side}
                                fetchBlob={fetchVerificationBlob}
                                className="mb-2 h-40 w-full rounded-lg border border-zinc-200 bg-white object-contain"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  const blob = await fetchVerificationBlob(
                                    authToken,
                                    officerNidUrl(
                                      memberDetail.profileId,
                                      doc.side,
                                      subject,
                                    ),
                                  );
                                  const url = URL.createObjectURL(blob);
                                  window.open(url, "_blank");
                                  setTimeout(
                                    () => URL.revokeObjectURL(url),
                                    60_000,
                                  );
                                }}
                                className="text-sm font-medium text-rose-700 hover:underline"
                              >
                                {tv("viewPdf")}
                              </button>
                            )}
                            <span
                              className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass(doc.status)}`}
                            >
                              {tv(`status.${doc.status}`)}
                            </span>
                            <p className="mt-1 text-xs text-zinc-500">
                              {tv("officerContext.submittedAt", {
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
                    )}
                    {docs.some((doc) => doc.status === "rejected") ? (
                      <OfficerInlineRejectionNote
                        message={rejectionMessageForCategory(
                          memberDetail.verificationFeedback,
                          "nid",
                          { nidSubject: subject },
                        )}
                      />
                    ) : null}
                    {incompleteForReview && !verifiedAt ? (
                      <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                        {tv("nidIncompleteHint")}
                      </p>
                    ) : null}
                    {canReviewMedia &&
                    (readyForReview || incompleteForReview) &&
                    !verifiedAt ? (
                      reviewDraft.nid[subject] ? (
                        <VerificationStagedDecision
                          decision={reviewDraft.nid[subject]!.decision}
                          officerMessage={reviewDraft.nid[subject]!.officerMessage}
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
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canApproveNid && readyForReview ? (
                          <button
                            type="button"
                            disabled={nidBusy || finishingReview}
                            onClick={() =>
                              void handleNidReview(subject, "approved")
                            }
                            className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {tv("approveNidOnly")}
                          </button>
                        ) : biodataSubmitted && readyForReview ? (
                          <p className="w-full text-sm font-medium text-amber-900">
                            {tv("staffAssisted.adminApproveOnly")}
                          </p>
                        ) : null}
                        <button
                          type="button"
                          disabled={nidBusy || finishingReview}
                          onClick={() =>
                            setMediaRejectTarget({ kind: "nid", subject })
                          }
                          className="rounded-lg border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          {tv("rejectNid")}
                        </button>
                      </div>
                      )
                    ) : null}
                  </section>
                );
              })}

            {canReviewMedia && !editingBiodata ? (
              <VerificationFinishReviewBar
                stagedCount={stagedDecisionCount(reviewDraft)}
                submitting={finishingReview}
                onFinish={() => void handleFinishReview()}
                onDiscard={() => setReviewDraft(emptyVerificationReviewDraft())}
              />
            ) : null}

            {renderDeletionRequest()}
          </div>
        ) : selected.kind === "staff" && staffDetail ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">
                {display(staffDetail.staffProfile?.fullName) || t("unnamed")}
              </h2>
              <p className="text-sm text-zinc-600">
                {t("roleLabel", {
                  role: t(`roles.${staffDetail.role}` as "roles.individual"),
                })}
              </p>
            </div>

            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-zinc-500">{t("loginPhoneLabel")}</dt>
                <dd className="font-medium text-zinc-900">{display(staffDetail.phone)}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">{t("loginEmailLabel")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.email ?? staffDetail.email)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{ts("employeeId")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.employeeId)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{ts("designation")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.designation)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{ts("officeDivision")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.officeDivision)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{ts("officeDistrict")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.officeDistrict)}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-zinc-500">{ts("officeAddressLine")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.officeAddressLine)}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-zinc-500">{ts("notes")}</dt>
                <dd className="font-medium text-zinc-900">
                  {display(staffDetail.staffProfile?.notes)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{t("accountStatus")}</dt>
                <dd className="font-medium text-zinc-900">
                  {staffDetail.isActive ? t("active") : t("inactive")}
                </dd>
              </div>
            </dl>

            {renderDeletionRequest()}
          </div>
        ) : selected.kind === "member" && !memberDetail ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">
                {display(selected.fullName) || t("unnamed")}
              </h2>
              <p className="text-sm text-zinc-600">{t("noProfileYet")}</p>
            </div>

            <dl className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm md:grid-cols-2 [&>*]:min-w-0">
              <div>
                <dt className="text-zinc-500">{t("loginPhoneLabel")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {display(selected.phone)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">{t("accountStatus")}</dt>
                <dd className="font-semibold text-zinc-900">
                  {selected.isActive ? t("active") : t("inactive")}
                </dd>
              </div>
            </dl>

            {canManageMembership ? (
              <AdminMemberMembershipControls
                userId={selected.userId}
                subscriptionPlan={selected.subscriptionPlan}
                isPaidMember={selected.isPaidMember ?? false}
                onUpdated={(plan, isPaid) =>
                  updateSelectedMembership(selected.userId, plan, isPaid)
                }
              />
            ) : null}

            {renderDeletionRequest()}
          </div>
        ) : (
          <p className="text-sm text-zinc-600">{t("noDetail")}</p>
        )}
      </section>

      {mediaRejectTarget ? (
        <VerificationRejectDialog
          title={
            mediaRejectTarget.kind === "photo"
              ? mediaRejectTarget.photoType === "primary"
                ? tv("rejectDialog.photoPrimaryTitle")
                : isOtherGalleryPhoto({
                      id: "",
                      sortOrder: mediaRejectTarget.gallerySortOrder ?? 0,
                    })
                  ? tv("rejectDialog.otherPhotoTitle")
                  : tv("rejectDialog.familyPhotoTitle")
              : mediaRejectTarget.kind === "biodata"
                ? tv("rejectDialog.biodataTitle")
                : mediaRejectTarget.kind === "phone"
                  ? tv("rejectDialog.phoneTitle")
                  : mediaRejectTarget.subject === "creator"
                    ? tv("rejectDialog.creatorNidTitle")
                    : tv("rejectDialog.nidTitle")
          }
          hint={
            mediaRejectTarget.kind === "photo"
              ? mediaRejectTarget.photoType === "primary"
                ? tv("rejectDialog.photoPrimaryHint")
                : isOtherGalleryPhoto({
                      id: "",
                      sortOrder: mediaRejectTarget.gallerySortOrder ?? 0,
                    })
                  ? tv("rejectDialog.otherPhotoHint")
                  : tv("rejectDialog.familyPhotoHint")
              : mediaRejectTarget.kind === "biodata"
                ? tv("rejectDialog.biodataHint")
                : mediaRejectTarget.kind === "phone"
                  ? tv("rejectDialog.phoneHint")
                  : mediaRejectTarget.subject === "creator"
                    ? tv("rejectDialog.creatorNidHint")
                    : tv("rejectDialog.nidHint")
          }
          submitting={
            mediaRejectTarget.kind === "photo"
              ? actingPhotoId === mediaRejectTarget.photoId
              : mediaRejectTarget.kind === "biodata"
                ? actingBiodataKey === "biodata-rejected"
                : mediaRejectTarget.kind === "nid"
                  ? actingNidKey === `nid-${mediaRejectTarget.subject}-rejected`
                  : false
          }
          onCancel={() => setMediaRejectTarget(null)}
          onConfirm={(officerMessage) => {
            const target = mediaRejectTarget;
            setMediaRejectTarget(null);
            if (target.kind === "photo") {
              void handlePhotoReview(target.photoId, "rejected", officerMessage);
              return;
            }
            if (target.kind === "biodata") {
              void handleBiodataReview("rejected", officerMessage);
              return;
            }
            if (target.kind === "phone") {
              handlePhoneReview("rejected", officerMessage);
              return;
            }
            void handleNidReview(target.subject, "rejected", officerMessage);
          }}
        />
      ) : null}
    </div>
  );
}
