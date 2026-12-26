"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { isOnBehalfProfile, canAddFamilyGalleryPhoto, canAddOtherGalleryPhoto, MAX_GALLERY_PHOTOS, splitGalleryPhotos, photosVisibleToMember, reviewPrimaryPhoto, passportPhotoComparePair, rejectedPhotoBlocksVerificationSubmit } from "@easymatch/shared";
import { VerificationFeedbackPanel } from "@/components/VerificationFeedbackPanel";
import {
  deleteNidDocument,
  deleteProfilePhoto,
  dismissVerificationAlerts,
  fetchAuthenticatedBlob,
  getProfileMedia,
  nidFileUrl,
  NidDocumentSide,
  NidDocumentSubject,
  NidStatus,
  PHOTO_ACCEPT,
  NID_ACCEPT,
  photoFileUrl,
  ProfileMedia,
  ProfilePhoto,
  setContactPhone,
  setIdentityDocumentKind,
  setPrimaryPhoto,
  uploadNidDocument,
  submitForVerification,
  uploadProfilePhoto,
  resolveMediaUploadErrorKey,
  validateNidFile,
  validatePhotoFile,
  MAX_NID_BYTES,
  MAX_PHOTO_BYTES,
  invalidateAuthenticatedBlobCache,
} from "@/lib/media";
import {
  GALLERY_PHOTO_ASPECT,
  PRIMARY_PHOTO_ASPECT,
} from "@/lib/photo-crop";
import { PhotoCropModal } from "@/components/PhotoCropModal";
import { WebcamCaptureModal, cameraCaptureSupported } from "@/components/WebcamCaptureModal";
import { AUTH_TOKEN_KEY } from "@/lib/api";
import {
  computeVerificationSubmitState,
  isVerificationPackageComplete,
  verifiedAmendmentCopy,
} from "@/lib/verification-submit-state";
import { rejectionMessageForSummaryItem } from "@/lib/verification-feedback";
import {
  clearProfileAmendmentDirty,
  isProfileAmendmentDirty,
  markProfileAmendmentDirty,
} from "@/lib/profile-amendment";
import { useAuthToken } from "@/hooks/use-auth-token";
import { useMounted } from "@/hooks/use-mounted";

const VERIFICATION_SUBMITTED_KEY = "easymatch_verification_submitted";

function isPackageComplete(media: ProfileMedia) {
  return isVerificationPackageComplete(media);
}

function resolveLocalNidStatus(
  kind: "nid" | "passport",
  documents: ProfileMedia["nidDocuments"],
  subject: NidDocumentSubject,
  verifiedAt: string | null,
): NidStatus {
  if (verifiedAt) return "verified";
  const scoped = documents.filter((doc) => doc.subject === subject);
  if (scoped.length === 0) return "not_submitted";
  if (scoped.some((doc) => doc.status === "rejected")) return "rejected";
  const front = scoped.find((doc) => doc.side === "front");
  const back = scoped.find((doc) => doc.side === "back");
  const needsBack = kind !== "passport";
  if (!front || (needsBack && !back)) return "not_submitted";
  if (
    front.status === "approved" &&
    (!needsBack || back?.status === "approved")
  ) {
    return "verified";
  }
  if (
    front.status === "pending" ||
    (needsBack && back?.status === "pending")
  ) {
    return "pending";
  }
  return "not_submitted";
}

type ProfileMediaTabProps = {
  onError: (message: string | null) => void;
  onMessage: (message: string | null) => void;
  onProfileRefresh?: () => Promise<void>;
  onMediaChange?: (media: ProfileMedia | null) => void;
  biodataComplete?: boolean;
};

function statusBadgeClass(status: string) {
  switch (status) {
    case "approved":
    case "verified":
      return "bg-emerald-100 text-emerald-800";
    case "rejected":
      return "bg-red-100 text-red-800";
    case "pending":
      return "bg-amber-100 text-amber-900";
    default:
      return "bg-zinc-100 text-zinc-700";
  }
}

function AuthenticatedImage({
  token,
  path,
  alt,
  className,
  onLoadFailed,
}: {
  token: string;
  path: string;
  alt: string;
  className?: string;
  onLoadFailed?: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const onLoadFailedRef = useRef(onLoadFailed);
  onLoadFailedRef.current = onLoadFailed;

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;

    fetchAuthenticatedBlob(token, path)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setSrc(null);
          onLoadFailedRef.current?.();
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, path]);

  if (!src) {
    return (
      <div className={`flex items-center justify-center bg-zinc-100 text-xs text-zinc-500 ${className ?? ""}`}>
        …
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} />;
}

function UploadCard({
  title,
  hint,
  accept,
  disabled,
  uploading,
  onSelect,
  onFileRejected,
  getFileError,
  children,
  required,
}: {
  title: string;
  hint: string;
  accept: string;
  disabled?: boolean;
  uploading?: boolean;
  onSelect: (file: File) => void;
  onFileRejected?: (message: string) => void;
  getFileError?: (file: File) => string | null;
  children?: ReactNode;
  required?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const tc = useTranslations("common");
  const t = useTranslations("profile.media");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const mounted = useMounted();
  const canUseCamera = mounted && cameraCaptureSupported();

  function handleFileSelected(file: File) {
    const validationMessage = getFileError?.(file) ?? null;
    if (validationMessage) {
      setInlineError(validationMessage);
      onFileRejected?.(validationMessage);
      return;
    }
    setInlineError(null);
    onSelect(file);
  }

  return (
    <div
      className={`rounded-xl border border-dashed p-4 ${
        inlineError
          ? "border-red-300 bg-red-50"
          : "border-zinc-300 bg-zinc-50"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-zinc-900">
            {title}
            {required ? (
              <span className="text-rose-700" aria-hidden="true">
                {" "}
                *
              </span>
            ) : null}
          </h3>
          <p className="mt-1 text-sm text-zinc-600">{hint}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canUseCamera ? (
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => setCameraOpen(true)}
              className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-50 disabled:opacity-50"
            >
              {t("takePhoto")}
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
            className="rounded-lg bg-rose-700 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
          >
            {uploading ? tc("loading") : tc("select")}
          </button>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) handleFileSelected(file);
        }}
      />
      {inlineError ? (
        <p className="mt-3 text-sm font-medium text-red-700" role="alert">
          {inlineError}
        </p>
      ) : null}
      {cameraOpen ? (
        <WebcamCaptureModal
          title={title}
          onCancel={() => setCameraOpen(false)}
          onCapture={(file) => {
            setCameraOpen(false);
            handleFileSelected(file);
          }}
        />
      ) : null}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}

export function ProfileMediaTab({
  onError,
  onMessage,
  onProfileRefresh,
  onMediaChange,
  biodataComplete = true,
}: ProfileMediaTabProps) {
  const t = useTranslations("profile.media");
  const te = useTranslations("profile.errors");
  const tc = useTranslations("common");
  const [media, setMedia] = useState<ProfileMedia | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState<string | null>(null);
  const [contactPhoneDraft, setContactPhoneDraft] = useState("");
  const [savingPhone, setSavingPhone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dismissingAlerts, setDismissingAlerts] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const uploadAlertRef = useRef<HTMLParagraphElement>(null);
  const [submittedAck, setSubmittedAck] = useState(false);
  const [amendmentDirty, setAmendmentDirty] = useState(false);
  const [cropRequest, setCropRequest] = useState<{
    file: File;
    type: "primary" | "gallery";
    gallerySlot?: "other" | "family";
  } | null>(null);
  const mounted = useMounted();
  const authToken = useAuthToken();

  function markSubmitted() {
    setSubmittedAck(true);
    sessionStorage.setItem(VERIFICATION_SUBMITTED_KEY, "1");
  }

  function clearSubmitted() {
    setSubmittedAck(false);
    sessionStorage.removeItem(VERIFICATION_SUBMITTED_KEY);
  }

  function markAmendmentPending() {
    markProfileAmendmentDirty();
    setAmendmentDirty(true);
    clearSubmitted();
  }

  const loadMedia = useCallback(async (forceFresh = false) => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const data = await getProfileMedia(token, { forceFresh });
    setMedia(data);
    setContactPhoneDraft(data.contactPhone ?? "");
    if (data.biodataAmendmentPending) {
      markProfileAmendmentDirty();
      setAmendmentDirty(true);
    }
    onMediaChange?.(data);
    return data;
  }, [onMediaChange]);

  async function handleSaveContactPhone() {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setSavingPhone(true);
    try {
      await setContactPhone(token, contactPhoneDraft);
      await loadMedia(true);
      onMessage(t("foreignPhoneSaved"));
      onError(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to save phone");
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleIdentityKindChange(kind: "nid" | "passport") {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token || !media || media.identityDocumentKind === kind) return;

    const previous = media;
    const nextDocs =
      kind === "passport"
        ? media.nidDocuments.filter((doc) => doc.side !== "back")
        : media.nidDocuments;
    const optimistic: ProfileMedia = {
      ...media,
      identityDocumentKind: kind,
      nidDocuments: nextDocs,
      nidStatus: resolveLocalNidStatus(
        kind,
        nextDocs,
        "member",
        media.nidVerifiedAt,
      ),
      creatorNidStatus:
        media.creatorNidStatus == null
          ? null
          : resolveLocalNidStatus(
              kind,
              nextDocs,
              "creator",
              media.creatorNidVerifiedAt,
            ),
    };
    setMedia(optimistic);
    onMediaChange?.(optimistic);
    setUploading("identity-kind");

    try {
      await setIdentityDocumentKind(token, kind);
      // Refresh in background for accurate status; UI already shows the new kind.
      void loadMedia(true).catch(() => undefined);
      onMessage(t("identityKindSaved"));
      onError(null);
    } catch (err) {
      setMedia(previous);
      onMediaChange?.(previous);
      onError(err instanceof Error ? err.message : "Failed to update ID type");
    } finally {
      setUploading(null);
    }
  }

  useEffect(() => {
    setAmendmentDirty(isProfileAmendmentDirty());
  }, []);

  useEffect(() => {
    loadMedia(true)
      .catch((err) =>
        onError(err instanceof Error ? err.message : "Failed to load media"),
      )
      .finally(() => setLoading(false));
  }, [loadMedia, onError]);

  useEffect(() => {
    if (!media) return;

    const submitOptions = {
      amendmentDirty: amendmentDirty || Boolean(media.biodataAmendmentPending),
      biodataComplete,
    };
    const { canResubmit, canSubmitVerifiedAmendment, isPendingReview } =
      computeVerificationSubmitState(media, submitOptions);

    if (canSubmitVerifiedAmendment) {
      return;
    }

    if (
      media.nidStatus === "rejected" ||
      media.creatorNidStatus === "rejected" ||
      media.profileBiodataReviewStatus === "rejected"
    ) {
      clearSubmitted();
      return;
    }

    if (canResubmit) {
      clearSubmitted();
      return;
    }

    // A finished review can restore the earlier passport photo while this tab
    // still remembers the earlier submit. Keep the greyed button only while
    // an officer still has something to review.
    if (
      media.profileBiodataReviewStatus === "pending" ||
      isPendingReview
    ) {
      setSubmittedAck(true);
      return;
    }

    clearSubmitted();
  }, [media, amendmentDirty, biodataComplete]);

  function mediaErrorMessage(key: string): string {
    return te(key as "photoTooLarge" | "nidTooLarge" | "invalidPhotoType" | "invalidNidType");
  }

  function getPhotoFileError(file: File): string | null {
    const validationKey = validatePhotoFile(file);
    return validationKey ? mediaErrorMessage(validationKey) : null;
  }

  function getNidFileError(file: File): string | null {
    const validationKey = validateNidFile(file);
    return validationKey ? mediaErrorMessage(validationKey) : null;
  }

  function showUploadError(display: string) {
    setUploadNotice(display);
    onError(display);
    onMessage(null);
    requestAnimationFrame(() => {
      uploadAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  function reportUploadError(err: unknown) {
    const raw = err instanceof Error ? err.message : "";
    const key = raw ? resolveMediaUploadErrorKey(raw) : null;
    const display = key ? mediaErrorMessage(key) : raw || t("uploadFailed");
    showUploadError(display);
  }

  function reportValidationError(validationKey: string) {
    showUploadError(mediaErrorMessage(validationKey));
  }

  function clearUploadNotice() {
    setUploadNotice(null);
    onError(null);
  }

  async function handlePhotoUpload(
    type: "primary" | "gallery",
    file: File,
    gallerySlot?: "other" | "family",
  ) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) {
      showUploadError(t("uploadFailed"));
      return;
    }

    const validationKey = validatePhotoFile(file);
    if (validationKey) {
      reportValidationError(validationKey);
      return;
    }

    setUploading(type === "gallery" ? `gallery-${gallerySlot ?? "other"}` : type);
    clearUploadNotice();
    try {
      const previousPrimaryId = reviewPrimaryPhoto(media?.photos)?.id;
      const uploaded = await uploadProfilePhoto(token, file, type, gallerySlot);
      if (previousPrimaryId && type === "primary") {
        invalidateAuthenticatedBlobCache(previousPrimaryId);
      }
      setMedia((current) => {
        if (!current) return current;
        let photos = current.photos.filter((photo) => {
          if (type !== "primary" || photo.id === uploaded.id) return true;
          if (photo.type !== "primary") return true;
          // Keep the earlier passport photo until the replacement is approved.
          return photo.status === "approved" || photo.status === "rejected";
        });
        if (type === "gallery" && gallerySlot === "family") {
          photos = photos.filter(
            (photo) => !(photo.type === "gallery" && photo.sortOrder === 0),
          );
        }
        const withoutDuplicate = photos.filter((photo) => photo.id !== uploaded.id);
        return { ...current, photos: [...withoutDuplicate, uploaded] };
      });
      if (media?.isVerified) {
        markAmendmentPending();
      }
      await loadMedia(true);
      await onProfileRefresh?.();
      onMessage(t("photoUploaded"));
    } catch (err) {
      reportUploadError(err);
    } finally {
      setUploading(null);
    }
  }

  function handlePhotoSelected(
    type: "primary" | "gallery",
    file: File,
    gallerySlot?: "other" | "family",
  ) {
    const validationKey = validatePhotoFile(file);
    if (validationKey) {
      reportValidationError(validationKey);
      return;
    }
    clearUploadNotice();
    setCropRequest({ file, type, gallerySlot });
  }

  function handleCropConfirm(croppedFile: File) {
    const type = cropRequest?.type;
    const gallerySlot = cropRequest?.gallerySlot;
    setCropRequest(null);
    if (!type) return;
    void handlePhotoUpload(type, croppedFile, gallerySlot);
  }

  async function handleNidUpload(
    side: NidDocumentSide,
    subject: NidDocumentSubject,
    file: File,
  ) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) {
      showUploadError(t("uploadFailed"));
      return;
    }

    const validationKey = validateNidFile(file);
    if (validationKey) {
      reportValidationError(validationKey);
      return;
    }

    const uploadKey = `${subject}-${side}`;
    setUploading(uploadKey);
    clearUploadNotice();
    try {
      clearSubmitted();
      await uploadNidDocument(token, file, side, subject);
      await loadMedia(true);
      await onProfileRefresh?.();
      onMessage(t("nidUploaded"));
    } catch (err) {
      reportUploadError(err);
    } finally {
      setUploading(null);
    }
  }

  function showFileLoadFailed() {
    showUploadError(t("fileLoadFailed"));
  }

  async function handleViewNidPdf(
    side: NidDocumentSide,
    subject: NidDocumentSubject,
  ) {
    const token = authToken ?? localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) {
      showUploadError(t("uploadFailed"));
      return;
    }
    try {
      const blob = await fetchAuthenticatedBlob(token, nidFileUrl(side, subject));
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      showFileLoadFailed();
    }
  }

  async function handleDeletePhoto(photo: ProfilePhoto) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setUploading(photo.id);
    try {
      await deleteProfilePhoto(token, photo.id);
      if (media?.isVerified && photo.type === "primary") {
        markAmendmentPending();
      }
      await loadMedia(true);
      await onProfileRefresh?.();
      onMessage(t("photoRemoved"));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setUploading(null);
    }
  }

  async function handleSetPrimary(photo: ProfilePhoto) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setUploading(photo.id);
    try {
      await setPrimaryPhoto(token, photo.id);
      await loadMedia(true);
      await onProfileRefresh?.();
      onMessage(t("primarySet"));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Update failed");
    } finally {
      setUploading(null);
    }
  }

  async function handleDeleteNid(
    side: NidDocumentSide,
    subject: NidDocumentSubject,
  ) {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    const uploadKey = `${subject}-${side}`;
    setUploading(uploadKey);
    try {
      await deleteNidDocument(token, side, subject);
      await loadMedia(true);
      await onProfileRefresh?.();
      onMessage(t("nidRemoved"));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setUploading(null);
    }
  }

  async function handleSubmitForReview() {
    if (!media) return;

    const onBehalf = media ? isOnBehalfProfile(media) : false;
    const requiredSubject: NidDocumentSubject = onBehalf ? "creator" : "member";
    const requiredDocs = media?.nidDocuments.filter(
      (doc) => doc.subject === requiredSubject,
    ) ?? [];

    const missing: string[] = [];
    if (!media.photos.some((p) => p.type === "primary")) {
      missing.push(t("passportPhoto"));
    }
    if (!biodataComplete) {
      missing.push(t("biodataIncomplete"));
    }
    const passport = media.identityDocumentKind === "passport";
    if (!requiredDocs.some((d) => d.side === "front")) {
      missing.push(
        onBehalf
          ? t("creatorNidFront")
          : passport
            ? t("passportCopy")
            : t("nidFront"),
      );
    }
    if (!passport && !requiredDocs.some((d) => d.side === "back")) {
      missing.push(onBehalf ? t("creatorNidBack") : t("nidBack"));
    }
    if (
      media.requiresForeignPhone &&
      (!media.contactPhone || media.phoneReviewStatus === "rejected")
    ) {
      missing.push(t("foreignPhone"));
    }

    if (missing.length > 0) {
      onError(t("submitMissing", { items: missing.join(", ") }));
      onMessage(null);
      return;
    }

    const submitOptions = {
      amendmentDirty: amendmentDirty || Boolean(media.biodataAmendmentPending),
      biodataComplete,
    };
    const { canResubmit, nidRejected, canSubmitVerifiedAmendment } =
      computeVerificationSubmitState(media, submitOptions);
    const awaitingReview =
      media.profileBiodataReviewStatus === "pending" &&
      (submittedAck || !canResubmit);

    if (nidRejected) {
      onError(onBehalf ? t("submitRejectedCreatorNid") : t("submitRejectedNid"));
      onMessage(null);
      return;
    }
    if (onBehalf && media.nidStatus === "rejected") {
      onError(t("submitRejectedMemberNid"));
      onMessage(null);
      return;
    }
    if (hasRejectedPhoto) {
      const rejectedPassport =
        !approvedPrimary &&
        media.photos.some(
          (photo) => photo.type === "primary" && photo.status === "rejected",
        );
      onError(
        rejectedPassport
          ? t("submitRejectedPassportPhoto")
          : t("submitRejectedPhotos"),
      );
      onMessage(null);
      return;
    }

    if (awaitingReview && !canSubmitVerifiedAmendment) {
      onMessage(t("submittedForReview"));
      return;
    }

    if (media.isVerified && !canSubmitVerifiedAmendment) {
      return;
    }

    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    setSubmitting(true);
    onError(null);
    try {
      const result = await submitForVerification(token);
      clearProfileAmendmentDirty();
      setAmendmentDirty(false);
      await loadMedia(true);
      await onProfileRefresh?.();
      if (result.submitted) {
        markSubmitted();
        onMessage(t("submittedForReview"));
      } else {
        clearSubmitted();
        onError(result.message ?? t("submitNotQueued"));
      }
    } catch (err) {
      clearSubmitted();
      onError(err instanceof Error ? err.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDismissAlerts() {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;
    setDismissingAlerts(true);
    try {
      await dismissVerificationAlerts(token);
      await loadMedia(true);
      await onProfileRefresh?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to dismiss alerts");
    } finally {
      setDismissingAlerts(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-zinc-600">{t("loading")}</p>;
  }

  const visibleMemberPhotos = photosVisibleToMember(media?.photos);
  const passportCompare = passportPhotoComparePair(visibleMemberPhotos);
  const primaryPhoto = reviewPrimaryPhoto(visibleMemberPhotos);
  const galleryPhotos = media?.photos.filter((p) => p.type === "gallery") ?? [];
  const { otherPhotos, familyPhoto } = splitGalleryPhotos(galleryPhotos);
  const canAddOther = canAddOtherGalleryPhoto(galleryPhotos.length, otherPhotos);
  const canAddFamily = canAddFamilyGalleryPhoto(galleryPhotos.length, familyPhoto);
  const extraPhotoSlotsLeft = Math.max(
    0,
    Math.min(MAX_GALLERY_PHOTOS - 1 - otherPhotos.length, MAX_GALLERY_PHOTOS - galleryPhotos.length),
  );
  const onBehalf = media ? isOnBehalfProfile(media) : false;

  function docsForSubject(subject: NidDocumentSubject) {
    return media?.nidDocuments.filter((doc) => doc.subject === subject) ?? [];
  }

  function renderNidSection({
    subject,
    title,
    hint,
    status,
    lockedAt,
    required,
    sides = ["front", "back"],
    frontTitle,
  }: {
    subject: NidDocumentSubject;
    title: string;
    hint: string;
    status: NidStatus;
    lockedAt: string | null | undefined;
    required: boolean;
    sides?: NidDocumentSide[];
    frontTitle?: string;
  }) {
    const docs = docsForSubject(subject);
    const nidFront = docs.find((d) => d.side === "front");
    const nidBack = docs.find((d) => d.side === "back");
    const nidLocked = Boolean(lockedAt);
    const submitted =
      Boolean(media?.verificationSubmittedAt) ||
      media?.profileBiodataReviewStatus === "pending" ||
      media?.profileBiodataReviewStatus === "approved" ||
      media?.profileBiodataReviewStatus === "rejected";

    return (
      <section className="space-y-3 border-t border-zinc-200 pt-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-zinc-900">{title}</h2>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(status)}`}
          >
            {nidStatusLabel(status)}
          </span>
        </div>
        <p className="text-sm text-zinc-600">{hint}</p>
        {nidLocked ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {t("nidLocked")}
          </p>
        ) : null}

        <div className={`grid gap-4 ${sides.length > 1 ? "sm:grid-cols-2" : ""}`}>
          {sides.map((side) => {
            const doc = side === "front" ? nidFront : nidBack;
            const uploadKey = `${subject}-${side}`;
            return (
              <UploadCard
                key={`${subject}-${side}`}
                required={required}
                title={
                  side === "front"
                    ? (frontTitle ?? t("nidFront"))
                    : t("nidBack")
                }
                hint={t("nidSideHint")}
                accept={NID_ACCEPT}
                disabled={nidLocked}
                uploading={uploading === uploadKey}
                getFileError={getNidFileError}
                onFileRejected={showUploadError}
                onSelect={(file) => handleNidUpload(side, subject, file)}
              >
                {doc && mounted && authToken ? (
                  <div className="space-y-2">
                    {doc.mimeType.startsWith("image/") ? (
                      <AuthenticatedImage
                        token={authToken}
                        path={nidFileUrl(side, subject)}
                        alt={side === "front" ? t("nidFront") : t("nidBack")}
                        className="h-32 w-full rounded-lg border border-zinc-200 bg-white object-contain"
                        onLoadFailed={showFileLoadFailed}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleViewNidPdf(side, subject)}
                        className="text-sm font-medium text-rose-700 hover:underline"
                      >
                        {t("viewPdf")}
                      </button>
                    )}
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(doc.status)}`}
                      >
                        {reviewStatusLabel(doc.status, doc.submittedAt)}
                      </span>
                      {!nidLocked && (!submitted || doc.status === "rejected") ? (
                        <button
                          type="button"
                          disabled={uploading === uploadKey}
                          onClick={() => handleDeleteNid(side, subject)}
                          className="text-sm font-medium text-red-700 hover:underline"
                        >
                          {tc("remove")}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </UploadCard>
            );
          })}
        </div>
      </section>
    );
  }

  function nidStatusLabel(status: NidStatus) {
    const submitted =
      Boolean(media?.verificationSubmittedAt) ||
      media?.profileBiodataReviewStatus === "pending" ||
      media?.profileBiodataReviewStatus === "approved" ||
      media?.profileBiodataReviewStatus === "rejected";
    if (status === "pending" && !submitted) {
      return t("reviewStatus.saved");
    }
    return t(`nidStatus.${status}`);
  }

  function reviewStatusLabel(status: string, uploadedAt?: string | null) {
    if (status === "pending") {
      const submittedAt = media?.verificationSubmittedAt;
      const stillNeedsSubmit =
        !submittedAt ||
        (uploadedAt
          ? new Date(uploadedAt).getTime() > new Date(submittedAt).getTime()
          : media?.profileBiodataReviewStatus !== "pending");
      if (stillNeedsSubmit) return t("reviewStatus.saved");
    }
    return t(`reviewStatus.${status}` as "pending" | "approved" | "rejected" | "saved");
  }

  const submitOptions = {
    amendmentDirty:
      amendmentDirty || Boolean(media?.biodataAmendmentPending),
    biodataComplete,
  };
  const submitState = media
    ? computeVerificationSubmitState(media, submitOptions)
    : {
        packageComplete: false,
        canResubmit: false,
        canSubmitVerifiedAmendment: false,
        isPendingReview: false,
        readyToSubmit: false,
        nidRejected: false,
        awaitingForeignPhoneReview: false,
      };
  const {
    packageComplete,
    canResubmit,
    isPendingReview,
    readyToSubmit,
    nidRejected,
    canSubmitVerifiedAmendment,
    awaitingForeignPhoneReview,
  } = submitState;
  const isVerified = Boolean(media?.isVerified);
  const awaitingReview =
    !canSubmitVerifiedAmendment &&
    (isPendingReview ||
      media?.profileBiodataReviewStatus === "pending" ||
      (submittedAck && !canResubmit && !isVerified));
  const canSubmitNow =
    readyToSubmit ||
    (canResubmit && !submittedAck) ||
    canSubmitVerifiedAmendment;
  const approvedPrimary = Boolean(
    media?.photos.some(
      (photo) => photo.type === "primary" && photo.status === "approved",
    ),
  );
  const hasRejectedPhoto = rejectedPhotoBlocksVerificationSubmit(media?.photos);
  const packageSubmitted =
    Boolean(media?.verificationSubmittedAt) ||
    media?.profileBiodataReviewStatus === "pending" ||
    media?.profileBiodataReviewStatus === "approved" ||
    media?.profileBiodataReviewStatus === "rejected";
  const foreignPhoneBlocking =
    Boolean(media?.requiresForeignPhone) &&
    (!media?.contactPhone || media.phoneReviewStatus === "rejected");
  const foreignPhoneRejectionMessage =
    media?.phoneReviewStatus === "rejected" && media.verificationFeedback
      ? rejectionMessageForSummaryItem(media.verificationFeedback.alerts, {
          category: "phone",
          labelKey: "foreignPhone",
          status: "rejected",
          needsAction: true,
        })
      : null;
  const submitDisabled =
    submitting ||
    Boolean(uploading) ||
    !biodataComplete ||
    !packageComplete ||
    hasRejectedPhoto ||
    !canSubmitNow ||
    awaitingReview;

  const amendmentCopy =
    media && canSubmitVerifiedAmendment
      ? verifiedAmendmentCopy(
          media,
          amendmentDirty || Boolean(media.biodataAmendmentPending),
        )
      : null;
  const amendmentTitle =
    amendmentCopy === "biodata"
      ? t("biodataAmendmentReadyTitle")
      : amendmentCopy === "passportPhoto"
        ? t("passportPhotoReadyTitle")
        : amendmentCopy === "profileChanges"
          ? t("profileChangesReadyTitle")
          : t("extraPhotosReadyTitle");
  const amendmentHint =
    amendmentCopy === "biodata"
      ? t("biodataAmendmentReadyHint")
      : amendmentCopy === "passportPhoto"
        ? t("passportPhotoReadyHint")
        : amendmentCopy === "profileChanges"
          ? t("profileChangesReadyHint")
          : t("extraPhotosReadyHint");

  let submitLabel = t("submitForReview");
  if (submitting) submitLabel = tc("saving");
  else if (awaitingReview) submitLabel = t("pendingReviewButton");
  else if (amendmentCopy === "biodata") submitLabel = t("submitBiodataAmendment");
  else if (amendmentCopy === "passportPhoto") submitLabel = t("submitPassportPhoto");
  else if (amendmentCopy === "profileChanges") submitLabel = t("submitProfileChanges");
  else if (canSubmitVerifiedAmendment) submitLabel = t("submitExtraPhotos");
  else if (canResubmit) submitLabel = t("resubmitForReview");
  else if (isVerified) submitLabel = t("verifiedButton");

  const foreignPhoneSection =
    media?.requiresForeignPhone ? (
      <section
        id="foreign-phone"
        className={`space-y-3 rounded-xl border p-4 sm:p-5 ${
          foreignPhoneBlocking
            ? "border-amber-300 bg-amber-50"
            : "border-zinc-200 bg-white"
        }`}
      >
        <h2 className="text-lg font-bold text-zinc-900">{t("foreignPhoneTitle")}</h2>
        <p className="text-sm text-zinc-700">{t("foreignPhoneHint")}</p>
        {foreignPhoneBlocking ? (
          <p className="text-sm font-semibold text-amber-950">
            {t("foreignPhoneRequiredForSubmit")}
          </p>
        ) : null}
        {awaitingForeignPhoneReview ? (
          <p className="text-sm font-semibold text-amber-950">
            {t("foreignPhoneAwaitingReview")}
          </p>
        ) : null}
        {media.phoneReviewStatus === "approved" ? (
          <p className="text-sm text-zinc-600">{t("foreignPhoneChangeHint")}</p>
        ) : null}
        {media.phoneReviewStatus ? (
          <span
            className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(media.phoneReviewStatus)}`}
          >
            {t(
              `reviewStatus.${media.phoneReviewStatus}` as
                | "pending"
                | "approved"
                | "rejected",
            )}
          </span>
        ) : null}
        {foreignPhoneRejectionMessage ? (
          <div className="rounded-md border border-red-200 bg-white/80 px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-red-900/80">
              {t("officerFeedbackLabel")}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-red-950">
              {foreignPhoneRejectionMessage}
            </p>
          </div>
        ) : null}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block flex-1 space-y-2">
            <span className="field-label">{t("foreignPhone")}</span>
            <input
              type="tel"
              value={contactPhoneDraft}
              onChange={(e) => setContactPhoneDraft(e.target.value)}
              placeholder={t("foreignPhonePlaceholder")}
              className="field-input px-4 py-3"
            />
          </label>
          <button
            type="button"
            disabled={savingPhone || !contactPhoneDraft.trim()}
            onClick={() => void handleSaveContactPhone()}
            className="rounded-lg bg-rose-700 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
          >
            {savingPhone ? t("foreignPhoneSaving") : t("foreignPhoneSave")}
          </button>
        </div>
      </section>
    ) : null;

  const submitButton = (
    <button
      type="button"
      disabled={submitDisabled}
      onClick={handleSubmitForReview}
      className={`w-full rounded-lg px-4 py-3 font-semibold shadow-sm disabled:cursor-not-allowed sm:w-auto ${
        awaitingReview
          ? "border border-amber-300 bg-amber-50 text-amber-950 disabled:opacity-100"
          : canSubmitNow
            ? "bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-60"
            : isVerified
              ? "bg-emerald-700 text-white disabled:opacity-100"
              : "bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-60"
      }`}
    >
      {submitLabel}
    </button>
  );

  return (
    <div className="space-y-8">
      {uploadNotice ? (
        <p
          ref={uploadAlertRef}
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
          role="alert"
        >
          {uploadNotice}
        </p>
      ) : null}

      {cropRequest ? (
        <PhotoCropModal
          file={cropRequest.file}
          maxBytes={MAX_PHOTO_BYTES}
          tooLargeMessage={te("photoTooLarge")}
          onSizeExceeded={() => reportValidationError("photoTooLarge")}
          aspect={
            cropRequest.type === "primary"
              ? PRIMARY_PHOTO_ASPECT
              : GALLERY_PHOTO_ASPECT
          }
          title={
            cropRequest.type === "primary"
              ? t("crop.primaryTitle")
              : cropRequest.gallerySlot === "family"
                ? t("crop.familyPhotoTitle")
                : t("crop.otherPhotoTitle")
          }
          hint={
            cropRequest.type === "primary"
              ? t("crop.primaryHint")
              : t("crop.galleryHint")
          }
          onCancel={() => setCropRequest(null)}
          onConfirm={handleCropConfirm}
        />
      ) : null}

      {media?.verificationFeedback && (
        <VerificationFeedbackPanel
          feedback={media.verificationFeedback}
          onDismiss={handleDismissAlerts}
          dismissing={dismissingAlerts}
        />
      )}

      {foreignPhoneSection}

      {(readyToSubmit || canSubmitVerifiedAmendment) &&
      biodataComplete &&
      !hasRejectedPhoto && (
        <section className="rounded-xl border-2 border-rose-300 bg-rose-50 p-4 sm:p-5">
          <h2 className="text-base font-bold text-rose-950">
            {canSubmitVerifiedAmendment ? amendmentTitle : t("readyToSubmitTitle")}
          </h2>
          <p className="mt-1 text-sm text-rose-900">
            {canSubmitVerifiedAmendment ? amendmentHint : t("readyToSubmitHint")}
          </p>
          <div className="mt-4">{submitButton}</div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-zinc-900">{t("photosTitle")}</h2>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(media?.isVerified ? "verified" : "pending")}`}>
            {media?.isVerified
              ? media.verifiedOnBehalf && media.nidVerifiedAt
                ? t("verifiedOnBehalfDualProfile")
                : media.verifiedOnBehalf
                  ? t("verifiedOnBehalfProfile")
                  : t("verifiedProfile")
              : t("unverifiedProfile")}
          </span>
        </div>
        <p className="text-sm text-zinc-600">{t("photosHint")}</p>

        <UploadCard
          required
          title={t("passportPhoto")}
          hint={t("passportPhotoHint")}
          accept={PHOTO_ACCEPT}
          uploading={uploading === "primary"}
          getFileError={getPhotoFileError}
          onFileRejected={showUploadError}
          onSelect={(file) => handlePhotoSelected("primary", file)}
        >
          {passportCompare && mounted && authToken ? (
            <div className="space-y-3">
              <p className="text-sm text-zinc-600">{t("passportCompareHint")}</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    {t("currentApprovedPhoto")}
                  </p>
                  <AuthenticatedImage
                    key={passportCompare.current.id}
                    token={authToken}
                    path={photoFileUrl(passportCompare.current.id, "display")}
                    alt={t("currentApprovedPhoto")}
                    className="h-40 w-full max-w-[7.5rem] rounded-lg border border-zinc-200 object-cover object-[center_22%]"
                    onLoadFailed={() => void loadMedia(true)}
                  />
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(passportCompare.current.status)}`}>
                    {reviewStatusLabel(
                      passportCompare.current.status,
                      passportCompare.current.createdAt,
                    )}
                  </span>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    {t("newPassportPhoto")}
                  </p>
                  <AuthenticatedImage
                    key={passportCompare.next.id}
                    token={authToken}
                    path={photoFileUrl(passportCompare.next.id, "display")}
                    alt={t("newPassportPhoto")}
                    className="h-40 w-full max-w-[7.5rem] rounded-lg border border-zinc-200 object-cover object-[center_22%]"
                    onLoadFailed={() => void loadMedia(true)}
                  />
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(passportCompare.next.status)}`}>
                    {reviewStatusLabel(
                      passportCompare.next.status,
                      passportCompare.next.createdAt,
                    )}
                  </span>
                  {!packageSubmitted || passportCompare.next.status === "rejected" ? (
                    <div>
                      <button
                        type="button"
                        disabled={uploading === passportCompare.next.id}
                        onClick={() => handleDeletePhoto(passportCompare.next)}
                        className="text-sm font-medium text-red-700 hover:underline"
                      >
                        {tc("remove")}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : primaryPhoto && mounted && authToken && (
            <div className="flex flex-wrap items-end gap-4">
              <AuthenticatedImage
                key={primaryPhoto.id}
                token={authToken}
                path={photoFileUrl(primaryPhoto.id, "display")}
                alt={t("passportPhoto")}
                className="h-40 w-[7.5rem] rounded-lg border border-zinc-200 object-cover object-[center_22%]"
                onLoadFailed={() => void loadMedia(true)}
              />
              <div className="space-y-2 text-sm">
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(primaryPhoto.status)}`}>
                  {reviewStatusLabel(primaryPhoto.status, primaryPhoto.createdAt)}
                </span>
                {primaryPhoto.status === "approved" &&
                media?.verificationFeedback?.alerts.some(
                  (alert) =>
                    alert.alertType === "photo_rejected_primary" && !alert.readAt,
                ) ? (
                  <p className="text-sm text-amber-800">
                    {t("passportReplacementDeclined")}
                    {media.verificationFeedback.alerts.find(
                      (alert) =>
                        alert.alertType === "photo_rejected_primary" &&
                        !alert.readAt,
                    )?.officerMessage?.trim()
                      ? ` ${media.verificationFeedback.alerts.find(
                          (alert) =>
                            alert.alertType === "photo_rejected_primary" &&
                            !alert.readAt,
                        )?.officerMessage?.trim()}`
                      : ""}
                  </p>
                ) : null}
                {!packageSubmitted || primaryPhoto.status === "rejected" ? (
                  <div>
                    <button
                      type="button"
                      disabled={uploading === primaryPhoto.id}
                      onClick={() => handleDeletePhoto(primaryPhoto)}
                      className="text-sm font-medium text-red-700 hover:underline"
                    >
                      {tc("remove")}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </UploadCard>

        <UploadCard
          title={t("otherPhoto")}
          hint={
            extraPhotoSlotsLeft > 0
              ? `${t("otherPhotoHint")} ${t("otherPhotoRemaining", { count: extraPhotoSlotsLeft })}`
              : t("otherPhotoHint")
          }
          accept={PHOTO_ACCEPT}
          disabled={!canAddOther}
          uploading={uploading === "gallery-other"}
          getFileError={getPhotoFileError}
          onFileRejected={showUploadError}
          onSelect={(file) => handlePhotoSelected("gallery", file, "other")}
        >
          {otherPhotos.length > 0 && mounted && authToken ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {otherPhotos.map((photo) => (
                <div key={photo.id} className="space-y-2">
                  <AuthenticatedImage
                    token={authToken}
                    path={photoFileUrl(photo.id, "display")}
                    alt={t("otherPhoto")}
                    className="aspect-square w-full rounded-lg border border-zinc-200 object-cover"
                  />
                  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(photo.status)}`}>
                    {reviewStatusLabel(photo.status, photo.createdAt)}
                  </span>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <button
                      type="button"
                      disabled={uploading === photo.id}
                      onClick={() => handleSetPrimary(photo)}
                      className="font-medium text-rose-700 hover:underline"
                    >
                      {t("setPrimary")}
                    </button>
                    <button
                      type="button"
                      disabled={uploading === photo.id}
                      onClick={() => handleDeletePhoto(photo)}
                      className="font-medium text-red-700 hover:underline"
                    >
                      {tc("remove")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-zinc-500">{t("noOtherPhoto")}</p>
          )}
        </UploadCard>

        <UploadCard
          title={t("familyPhoto")}
          hint={t("familyPhotoHint")}
          accept={PHOTO_ACCEPT}
          disabled={!canAddFamily}
          uploading={uploading === "gallery-family"}
          getFileError={getPhotoFileError}
          onFileRejected={showUploadError}
          onSelect={(file) => handlePhotoSelected("gallery", file, "family")}
        >
          {familyPhoto && mounted && authToken ? (
            <div className="space-y-2">
              <AuthenticatedImage
                token={authToken}
                path={photoFileUrl(familyPhoto.id, "display")}
                alt={t("familyPhoto")}
                className="aspect-square w-full max-w-xs rounded-lg border border-zinc-200 object-cover"
              />
              <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(familyPhoto.status)}`}>
                {reviewStatusLabel(familyPhoto.status, familyPhoto.createdAt)}
              </span>
              <div className="flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  disabled={uploading === familyPhoto.id}
                  onClick={() => handleSetPrimary(familyPhoto)}
                  className="font-medium text-rose-700 hover:underline"
                >
                  {t("setPrimary")}
                </button>
                <button
                  type="button"
                  disabled={uploading === familyPhoto.id}
                  onClick={() => handleDeletePhoto(familyPhoto)}
                  className="font-medium text-red-700 hover:underline"
                >
                  {tc("remove")}
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">{t("noFamilyPhoto")}</p>
          )}
        </UploadCard>
      </section>

      {media &&
      media.allowsPassportIdentity &&
      !media.nidVerifiedAt &&
      !media.creatorNidVerifiedAt ? (
        <section className="space-y-3 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-bold text-zinc-900">{t("identityKindTitle")}</h2>
          <p className="text-sm text-zinc-600">{t("identityKindHint")}</p>
          <div className="flex rounded-xl border border-zinc-200 bg-zinc-50 p-1 text-sm font-semibold">
            <button
              type="button"
              disabled={uploading === "identity-kind"}
              onClick={() => void handleIdentityKindChange("nid")}
              className={`flex-1 rounded-lg px-3 py-2 transition ${
                media.identityDocumentKind === "nid"
                  ? "bg-white text-zinc-950 shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {t("identityKindNid")}
            </button>
            <button
              type="button"
              disabled={uploading === "identity-kind"}
              onClick={() => void handleIdentityKindChange("passport")}
              className={`flex-1 rounded-lg px-3 py-2 transition ${
                media.identityDocumentKind === "passport"
                  ? "bg-white text-zinc-950 shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {t("identityKindPassport")}
            </button>
          </div>
        </section>
      ) : null}

      {onBehalf
        ? renderNidSection({
            subject: "creator",
            title: t("creatorNidTitle"),
            hint:
              media?.identityDocumentKind === "passport"
                ? t("creatorPassportHint")
                : t("creatorNidHint"),
            status: media?.creatorNidStatus ?? "not_submitted",
            lockedAt: media?.creatorNidVerifiedAt,
            required: true,
            sides:
              media?.identityDocumentKind === "passport"
                ? ["front"]
                : ["front", "back"],
            frontTitle:
              media?.identityDocumentKind === "passport"
                ? t("passportCopy")
                : undefined,
          })
        : renderNidSection({
            subject: "member",
            title:
              media?.identityDocumentKind === "passport"
                ? t("passportTitle")
                : t("nidTitle"),
            hint:
              media?.identityDocumentKind === "passport"
                ? t("passportHint")
                : t("nidHint"),
            status: media?.nidStatus ?? "not_submitted",
            lockedAt: media?.nidVerifiedAt,
            required: true,
            sides:
              media?.identityDocumentKind === "passport"
                ? ["front"]
                : ["front", "back"],
            frontTitle:
              media?.identityDocumentKind === "passport"
                ? t("passportCopy")
                : undefined,
          })}

      {onBehalf
        ? renderNidSection({
            subject: "member",
            title: t("memberNidTitle"),
            hint: t("memberNidHint"),
            status: media?.nidStatus ?? "not_submitted",
            lockedAt: media?.nidVerifiedAt,
            required: false,
            sides:
              media?.identityDocumentKind === "passport"
                ? ["front"]
                : ["front", "back"],
          })
        : null}

      <section className="border-t border-zinc-200 pt-6">
        <p className="text-sm text-zinc-600">{t("autoSaveHint")}</p>
        {media && (
          <ul className="mt-4 space-y-2 text-sm text-zinc-700">
            <li className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t("biodataReviewLabel")}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(
                  media.profileBiodataReviewStatus ?? "not_submitted",
                )}`}
              >
                {t(
                  `biodataStatus.${media.profileBiodataReviewStatus ?? "not_submitted"}`,
                )}
              </span>
            </li>
            <li className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {onBehalf ? t("creatorNidTitle") : t("nidTitle")}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(
                  onBehalf
                    ? (media.creatorNidStatus ?? "not_submitted")
                    : media.nidStatus,
                )}`}
              >
                {nidStatusLabel(
                  onBehalf
                    ? (media.creatorNidStatus ?? "not_submitted")
                    : media.nidStatus,
                )}
              </span>
            </li>
          </ul>
        )}
        <div className="mt-4">{submitButton}</div>
        {foreignPhoneBlocking ? (
          <p className="mt-3 text-sm font-medium text-amber-950">
            {t("foreignPhoneRequiredForSubmit")}{" "}
            <a href="#foreign-phone" className="underline">
              {t("foreignPhoneJump")}
            </a>
          </p>
        ) : null}
        {nidRejected ? (
          <p className="mt-3 text-sm text-amber-900">
            {onBehalf ? t("submitRejectedCreatorNid") : t("submitRejectedNid")}
          </p>
        ) : null}
        {onBehalf && media?.nidStatus === "rejected" ? (
          <p className="mt-3 text-sm text-amber-900">{t("submitRejectedMemberNid")}</p>
        ) : null}
        {hasRejectedPhoto &&
        !approvedPrimary &&
        media?.photos.some(
          (photo) => photo.type === "primary" && photo.status === "rejected",
        ) ? (
          <p className="mt-3 text-sm text-amber-900">{t("submitRejectedPassportPhoto")}</p>
        ) : hasRejectedPhoto ? (
          <p className="mt-3 text-sm text-amber-900">{t("submitRejectedPhotos")}</p>
        ) : null}
      </section>
    </div>
  );
}
