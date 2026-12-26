import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  canAddFamilyGalleryPhoto,
  isOnBehalfProfile,
  MAX_GALLERY_PHOTOS,
  splitGalleryPhotos,
  photosVisibleToMember,
  reviewPrimaryPhoto,
  passportPhotoComparePair,
  rejectedPhotoBlocksVerificationSubmit,
} from "@easymatch/shared";
import { AuthenticatedImage } from "../../components/AuthenticatedImage";
import { MediaCaptureActions } from "../../components/MediaCaptureActions";
import { PhotoConfirmModal } from "../../components/PhotoConfirmModal";
import { PhotoCropModal } from "../../components/PhotoCropModal";
import { VerificationFeedbackPanel } from "../../components/VerificationFeedbackPanel";
import { ErrorState, LoadingState } from "../../components/ScreenState";
import { tProfileMedia } from "../../i18n/messages";
import { getApiErrorMessage } from "../../lib/api-error";
import {
  captureImageFromCamera,
  persistLocalMediaFile,
  pickDocumentFile,
  pickImageFromLibrary,
  type CaptureOutcome,
  type PickedMediaFile,
} from "../../lib/media-capture";
import { promptOpenAppSettings } from "../../lib/permission-settings";
import { clearCachedPhoto } from "../../lib/photo-cache";
import {
  getOnboardingMediaStep,
  getRequiredNidSubject,
  type OnboardingMediaStep,
} from "../../lib/onboarding-media-steps";
import { computeVerificationSubmitState, applyMediaCompletionOverrides, isVerificationAwaitingOfficer, requiredNidStatus, verifiedAmendmentCopy } from "../../lib/verification-submit-state";
import {
  clearProfileAmendmentDirty,
  markProfileAmendmentDirty,
  readProfileAmendmentDirty,
} from "../../lib/profile-amendment";
import { isProfileBiodataComplete } from "../../lib/member-onboarding";
import { formatCompletionMissingMessage } from "../../lib/completion-missing-labels";
import { redirectIfBiodataStepLocked } from "../../lib/biodata-navigation";
import {
  clearVerificationSubmittedAck,
  markVerificationSubmittedAck,
  readVerificationSubmittedAck,
} from "../../lib/verification-submitted-ack";
import { syncMemberProfileStateAfterMutation } from "../../lib/member-status-refresh";
import { clearMemberVerificationMediaCache } from "../../hooks/use-member-verification-state";
import { shouldShowVerificationFeedback } from "../../lib/verification-feedback";
import type { ProfileMediaScreenProps } from "../../navigation/types";
import {
  deleteProfilePhoto,
  dismissVerificationAlerts,
  getProfileMedia,
  nidFileUrl,
  setContactPhone,
  setIdentityDocumentKind,
  profilePhotoUrl,
  setPrimaryPhoto,
  submitForVerification,
  uploadNidDocument,
  uploadProfilePhoto,
} from "../../services/media";
import { useAuthStore } from "../../store/authStore";
import { useLocaleStore } from "../../store/localeStore";
import { useOnboardingStore } from "../../store/onboardingStore";
import {
  MAX_NID_BYTES,
  MAX_PHOTO_BYTES,
  type NidDocument,
  type NidDocumentSide,
  type NidDocumentSubject,
  type ProfileMedia,
  type ProfilePhoto,
} from "../../types/media";
import { colors } from "../../theme/colors";

function patchMediaAfterVerificationSubmit(
  media: ProfileMedia,
  profileBiodataReviewStatus: ProfileMedia["profileBiodataReviewStatus"],
): ProfileMedia {
  if (!profileBiodataReviewStatus) return media;

  const next: ProfileMedia = {
    ...media,
    profileBiodataReviewStatus,
    biodataAmendmentPending: false,
    isVerified:
      profileBiodataReviewStatus === "pending" ? false : media.isVerified,
  };

  if (!next.verificationFeedback || profileBiodataReviewStatus !== "pending") {
    return next;
  }

  return {
    ...next,
    verificationFeedback: {
      ...next.verificationFeedback,
      summary: next.verificationFeedback.summary.map((item) =>
        item.category === "biodata"
          ? { ...item, status: "pending", needsAction: false }
          : item,
      ),
    },
  };
}

function isImageMime(mime?: string | null) {
  return Boolean(mime?.startsWith("image/"));
}

function reviewItemLabel(
  status: string | undefined,
  submitted: boolean,
  copy: ReturnType<typeof tProfileMedia>,
) {
  if (!status) return "—";
  if (status === "rejected") return copy.summaryStatus.rejected;
  if (status === "approved" || status === "verified") return copy.summaryStatus.approved;
  if (submitted) return copy.summaryStatus.pending;
  return copy.savedOnProfile;
}

function mergePhotoIntoMedia(media: ProfileMedia, photo: ProfilePhoto): ProfileMedia {
  if (photo.type === "primary") {
    return {
      ...media,
      photos: [
        ...media.photos.filter(
          (item) =>
            item.id !== photo.id &&
            (item.type !== "primary" ||
              item.status === "approved" ||
              item.status === "rejected"),
        ),
        photo,
      ],
    };
  }
  return {
    ...media,
    photos: [...media.photos.filter((item) => item.id !== photo.id), photo],
  };
}

function mergeNidIntoMedia(media: ProfileMedia, doc: NidDocument): ProfileMedia {
  return {
    ...media,
    nidDocuments: [
      ...media.nidDocuments.filter(
        (item) => !(item.side === doc.side && item.subject === doc.subject),
      ),
      doc,
    ],
  };
}

function photoBlocksSubmit(photos: ProfileMedia["photos"]) {
  return rejectedPhotoBlocksVerificationSubmit(photos);
}

function applyIncomingMedia(
  local: ProfileMedia | null,
  incoming: ProfileMedia,
  removedPhotoIds?: Set<string>,
): ProfileMedia {
  if (!local) {
    if (!removedPhotoIds?.size) return incoming;
    return {
      ...incoming,
      photos: incoming.photos.filter((photo) => !removedPhotoIds.has(photo.id)),
    };
  }

  // The server list is authoritative. Keeping photos the server already removed
  // left a rejected or deleted passport replacement on screen after review.
  return {
    ...incoming,
    photos: incoming.photos.filter((photo) => !removedPhotoIds?.has(photo.id)),
  };
}

function keepPreviewUrisForMedia(
  current: Record<string, string>,
  media: ProfileMedia,
) {
  const photoIds = new Set((media.photos ?? []).map((photo) => photo.id));
  return Object.fromEntries(
    Object.entries(current).filter(
      ([key]) => key.startsWith("nid-") || photoIds.has(key),
    ),
  );
}

function syncAmendmentDirtyFromMedia(
  next: ProfileMedia,
  profileId: string | null,
  amendmentUserId: string | null,
  setAmendmentDirtyStored: (value: boolean) => void,
) {
  if (next.profileBiodataReviewStatus === "pending") {
    setAmendmentDirtyStored(false);
    void clearProfileAmendmentDirty(profileId, amendmentUserId);
    return;
  }
  if (next.biodataAmendmentPending) {
    setAmendmentDirtyStored(true);
    void markProfileAmendmentDirty(profileId, amendmentUserId);
  }
}

export default function ProfileMediaScreen({ navigation }: ProfileMediaScreenProps) {
  const locale = useLocaleStore((s) => s.locale);
  const user = useAuthStore((s) => s.user);
  const onboardingPhase = useOnboardingStore((s) => s.phase);
  const onboardingBootstrap = useOnboardingStore((s) => s.bootstrap);
  const isOnboardingSetup = onboardingPhase === "profile_setup";
  const copy = tProfileMedia(locale);
  const [media, setMedia] = useState<ProfileMedia | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dismissingAlerts, setDismissingAlerts] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [submittedAck, setSubmittedAck] = useState(false);
  const [amendmentDirtyStored, setAmendmentDirtyStored] = useState(false);
  const [contactPhoneDraft, setContactPhoneDraft] = useState("");
  const [savingPhone, setSavingPhone] = useState(false);
  const [savingIdentityKind, setSavingIdentityKind] = useState(false);
  const [previewUris, setPreviewUris] = useState<Record<string, string>>({});
  const [optimisticPreviews, setOptimisticPreviews] = useState<{
    primary?: string;
    family?: string;
  }>({});
  const [optimisticOtherUris, setOptimisticOtherUris] = useState<string[]>([]);
  const loadGeneration = useRef(0);
  const removedPhotoIds = useRef(new Set<string>());
  const [pendingConfirm, setPendingConfirm] = useState<
    | {
        kind: "photo";
        file: PickedMediaFile;
        type: "primary" | "gallery";
        gallerySlot?: "other" | "family";
      }
    | {
        kind: "nid";
        file: PickedMediaFile;
        side: NidDocumentSide;
        subject: NidDocumentSubject;
      }
    | null
  >(null);
  const [pendingCrop, setPendingCrop] = useState<{
    file: PickedMediaFile;
    gallerySlot?: "other" | "family";
  } | null>(null);

  const profileId = user?.profile?.id ?? null;
  const amendmentUserId = user?.id ?? null;

  const completionMissing =
    onboardingBootstrap?.completionMissing ?? user?.completionMissing ?? [];

  const biodataComplete = isProfileBiodataComplete({
    completionMissing: media
      ? applyMediaCompletionOverrides(media, completionMissing)
      : completionMissing,
    completionPercent:
      onboardingBootstrap?.completionPercent ?? user?.completionPercent,
  });

  const biodataIncompleteDetail = formatCompletionMissingMessage(
    locale,
    media ? applyMediaCompletionOverrides(media, completionMissing) : completionMissing,
    copy.biodataIncompleteIntro,
  );

  const load = useCallback(async (options?: { silent?: boolean }) => {
    const generation = ++loadGeneration.current;
    if (!options?.silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const next = await getProfileMedia({ forceFresh: true });
      if (generation !== loadGeneration.current) return;
      setMedia((current) => applyIncomingMedia(current, next, removedPhotoIds.current));
      setContactPhoneDraft(next.contactPhone ?? "");
      setPreviewUris((current) => keepPreviewUrisForMedia(current, next));
      syncAmendmentDirtyFromMedia(next, profileId, amendmentUserId, setAmendmentDirtyStored);
    } catch (err) {
      if (generation !== loadGeneration.current) return;
      setError(getApiErrorMessage(err, copy.loadError));
    } finally {
      if (generation === loadGeneration.current) {
        setLoading(false);
      }
    }
  }, [amendmentUserId, copy.loadError, profileId]);

  const reloadAfterMutation = useCallback(async () => {
    clearMemberVerificationMediaCache();
    const generation = ++loadGeneration.current;
    try {
      const next = await getProfileMedia({ forceFresh: true });
      if (generation !== loadGeneration.current) return;
      setMedia((current) => applyIncomingMedia(current, next, removedPhotoIds.current));
      setContactPhoneDraft(next.contactPhone ?? "");
      setPreviewUris((current) => keepPreviewUrisForMedia(current, next));
      syncAmendmentDirtyFromMedia(next, profileId, amendmentUserId, setAmendmentDirtyStored);
    } catch (err) {
      if (generation !== loadGeneration.current) return;
      setError(getApiErrorMessage(err, copy.loadError));
    }
    void syncMemberProfileStateAfterMutation(locale);
  }, [amendmentUserId, copy.loadError, locale, profileId]);

  const handleDismissAlerts = useCallback(async () => {
    setDismissingAlerts(true);
    setError(null);
    try {
      await dismissVerificationAlerts();
      clearMemberVerificationMediaCache();
      await load();
    } catch (err) {
      setError(getApiErrorMessage(err, copy.loadError));
    } finally {
      setDismissingAlerts(false);
    }
  }, [copy.loadError, load]);

  useFocusEffect(
    useCallback(() => {
      if (redirectIfBiodataStepLocked(navigation, "ProfileMedia", isOnboardingSetup)) {
        return;
      }
      void readVerificationSubmittedAck(profileId).then(setSubmittedAck);
      void readProfileAmendmentDirty(profileId, amendmentUserId).then((stored) => {
        if (stored) setAmendmentDirtyStored(true);
      });
      void load({ silent: true });
      void syncMemberProfileStateAfterMutation(locale);
    }, [amendmentUserId, isOnboardingSetup, load, locale, navigation, profileId]),
  );

  useEffect(() => {
    if (!media) return;

    const { canResubmit, canSubmitVerifiedAmendment } =
      computeVerificationSubmitState(media, {
        biodataComplete,
        amendmentDirty:
          amendmentDirtyStored || Boolean(media.biodataAmendmentPending),
      });

    if (canSubmitVerifiedAmendment) {
      setSubmittedAck(false);
      void clearVerificationSubmittedAck(profileId);
      return;
    }

    if (
      media.nidStatus === "rejected" ||
      media.creatorNidStatus === "rejected" ||
      media.profileBiodataReviewStatus === "rejected"
    ) {
      setSubmittedAck(false);
      void clearVerificationSubmittedAck(profileId);
      return;
    }

    if (canResubmit) {
      setSubmittedAck(false);
      void clearVerificationSubmittedAck(profileId);
      return;
    }

    void readVerificationSubmittedAck(profileId).then((stored) => {
      if (media.isVerified || media.profileBiodataReviewStatus === "pending") {
        setSubmittedAck(true);
        void markVerificationSubmittedAck(profileId);
      } else if (!stored) {
        setSubmittedAck(false);
      }
    });
  }, [amendmentDirtyStored, biodataComplete, media, profileId]);

  async function uploadPhotoFile(
    file: PickedMediaFile,
    type: "primary" | "gallery",
    gallerySlot?: "other" | "family",
  ) {
    setBusy(true);
    setError(null);
    const isOther = type === "gallery" && gallerySlot !== "family";
    let prepared: PickedMediaFile | null = null;
    try {
      prepared = await persistLocalMediaFile(file);
      if ((prepared.fileSize ?? 0) > MAX_PHOTO_BYTES) {
        setError(copy.photoTooLarge);
        return;
      }
      if (type === "primary") {
        setOptimisticPreviews((current) => ({ ...current, primary: prepared!.uri }));
      } else if (gallerySlot === "family") {
        setOptimisticPreviews((current) => ({ ...current, family: prepared!.uri }));
      } else {
        setOptimisticOtherUris((current) =>
          current.includes(prepared!.uri) ? current : [...current, prepared!.uri],
        );
      }
      const uploaded = await uploadProfilePhoto(
        {
          uri: prepared.uri,
          name: prepared.name,
          type: prepared.type,
        },
        type,
        gallerySlot,
      );
      setPreviewUris((current) => ({ ...current, [uploaded.id]: prepared!.uri }));
      setMedia((current) => (current ? mergePhotoIntoMedia(current, uploaded) : current));
      setMessage(
        type === "gallery" && media?.isVerified
          ? copy.extraPhotosSavedHint
          : copy.uploaded,
      );
      await reloadAfterMutation();
    } catch (err) {
      setError(getApiErrorMessage(err, copy.uploadError));
    } finally {
      if (type === "primary") {
        setOptimisticPreviews((current) => ({ ...current, primary: undefined }));
      } else if (gallerySlot === "family") {
        setOptimisticPreviews((current) => ({ ...current, family: undefined }));
      } else if (isOther && prepared) {
        setOptimisticOtherUris((current) => current.filter((uri) => uri !== prepared!.uri));
      }
      setBusy(false);
    }
  }

  async function resolveCaptureOutcome(outcome: CaptureOutcome): Promise<PickedMediaFile | null> {
    if (outcome.status === "permission_denied") {
      setError(copy.cameraPermissionDenied);
      if (outcome.canOpenSettings) {
        promptOpenAppSettings(
          copy.openSettingsTitle,
          copy.cameraPermissionDenied,
          copy.openSettings,
        );
      }
      return null;
    }
    if (outcome.status === "error") {
      setError(outcome.message);
      return null;
    }
    if (outcome.status === "unavailable") {
      setError(copy.cameraCaptureFailed);
      return null;
    }
    if (outcome.status === "cancelled") return null;
    return outcome.file;
  }

  async function handlePhotoFromCamera(
    type: "primary" | "gallery",
    gallerySlot?: "other" | "family",
  ) {
    const outcome = await captureImageFromCamera(`${type}-${Date.now()}.jpg`, {
      allowsEditing: type === "primary",
      aspect: type === "primary" ? [3, 4] : undefined,
      facing: type === "primary" ? "front" : "back",
    });
    const file = await resolveCaptureOutcome(outcome);
    if (!file) return;
    if (type === "gallery") {
      setPendingCrop({ file, gallerySlot });
      return;
    }
    await uploadPhotoFile(file, type, gallerySlot);
  }

  async function handlePhotoFromGallery(
    type: "primary" | "gallery",
    gallerySlot?: "other" | "family",
  ) {
    const outcome = await pickImageFromLibrary(`${type}-${Date.now()}.jpg`, {
      allowsEditing: type === "primary",
      aspect: type === "primary" ? [3, 4] : undefined,
    });
    if (outcome.status === "permission_denied") {
      setError(copy.photoPermissionDenied);
      if (outcome.canOpenSettings) {
        promptOpenAppSettings(
          copy.openSettingsTitle,
          copy.photoPermissionDenied,
          copy.openSettings,
        );
      }
      return;
    }
    if (outcome.status === "error") {
      setError(outcome.message);
      return;
    }
    if (outcome.status === "cancelled") return;
    if (outcome.status !== "success") return;
    if (type === "gallery") {
      setPendingCrop({ file: outcome.file, gallerySlot });
      return;
    }
    setPendingConfirm({
      kind: "photo",
      file: outcome.file,
      type,
      gallerySlot,
    });
  }

  function nidSubjectLocked(subject: NidDocumentSubject) {
    if (!media) return false;
    return subject === "creator"
      ? Boolean(media.creatorNidVerifiedAt)
      : Boolean(media.nidVerifiedAt);
  }

  async function uploadNidFile(
    file: PickedMediaFile,
    side: NidDocumentSide,
    subject: NidDocumentSubject,
  ) {
    if (nidSubjectLocked(subject)) {
      setError(copy.nidLocked);
      setMessage(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const prepared = await persistLocalMediaFile(file);
      if ((prepared.fileSize ?? 0) > MAX_NID_BYTES) {
        setError(copy.nidTooLarge);
        return;
      }
      if (isImageMime(prepared.type)) {
        setPreviewUris((current) => ({
          ...current,
          [`nid-${subject}-${side}`]: prepared.uri,
        }));
      }
      const uploaded = await uploadNidDocument(
        {
          uri: prepared.uri,
          name: prepared.name,
          type: prepared.type,
        },
        side,
        subject,
      );
      setMedia((current) => (current ? mergeNidIntoMedia(current, uploaded) : current));
      void clearCachedPhoto(nidFileUrl(side, subject));
      setMessage(copy.uploaded);
      await reloadAfterMutation();
    } catch (err) {
      setError(getApiErrorMessage(err, copy.uploadError));
    } finally {
      setBusy(false);
    }
  }

  async function handleNidFromCamera(side: NidDocumentSide, subject: NidDocumentSubject) {
    if (nidSubjectLocked(subject)) {
      setError(copy.nidLocked);
      return;
    }
    const outcome = await captureImageFromCamera(`nid-${subject}-${side}-${Date.now()}.jpg`, {
      facing: "back",
    });
    const file = await resolveCaptureOutcome(outcome);
    if (!file) return;
    await uploadNidFile(file, side, subject);
  }

  async function handleNidFromGallery(side: NidDocumentSide, subject: NidDocumentSubject) {
    if (nidSubjectLocked(subject)) {
      setError(copy.nidLocked);
      return;
    }
    const outcome = await pickImageFromLibrary(`nid-${subject}-${side}-${Date.now()}.jpg`);
    if (outcome.status === "permission_denied") {
      setError(copy.photoPermissionDenied);
      if (outcome.canOpenSettings) {
        promptOpenAppSettings(
          copy.openSettingsTitle,
          copy.photoPermissionDenied,
          copy.openSettings,
        );
      }
      return;
    }
    if (outcome.status === "error") {
      setError(outcome.message);
      return;
    }
    if (outcome.status === "cancelled") return;
    if (outcome.status !== "success") return;
    setPendingConfirm({
      kind: "nid",
      file: outcome.file,
      side,
      subject,
    });
  }

  async function handleNidFromFile(side: NidDocumentSide, subject: NidDocumentSubject) {
    if (nidSubjectLocked(subject)) {
      setError(copy.nidLocked);
      return;
    }
    const file = await pickDocumentFile();
    if (!file) return;
    if (isImageMime(file.type)) {
      setPendingConfirm({ kind: "nid", file, side, subject });
      return;
    }
    Alert.alert(copy.confirmPdfTitle, file.name, [
      { text: copy.cancel, style: "cancel" },
      {
        text: copy.useThisFile,
        onPress: () => {
          void uploadNidFile(file, side, subject);
        },
      },
    ]);
  }

  async function confirmPendingUpload() {
    const pending = pendingConfirm;
    setPendingConfirm(null);
    if (!pending) return;
    if (pending.kind === "photo") {
      await uploadPhotoFile(pending.file, pending.type, pending.gallerySlot);
      return;
    }
    await uploadNidFile(pending.file, pending.side, pending.subject);
  }

  async function retakePendingUpload() {
    const pending = pendingConfirm;
    setPendingConfirm(null);
    if (!pending) return;
    if (pending.kind === "photo") {
      await handlePhotoFromGallery(pending.type, pending.gallerySlot);
      return;
    }
    await handleNidFromGallery(pending.side, pending.subject);
  }

  async function handleSetPrimary(photo: ProfilePhoto) {
    setBusy(true);
    try {
      await setPrimaryPhoto(photo.id);
      await reloadAfterMutation();
    } catch (err) {
      setError(getApiErrorMessage(err, copy.actionError));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePhoto(photoId: string) {
    setBusy(true);
    try {
      removedPhotoIds.current.add(photoId);
      setMedia((current) =>
        current
          ? { ...current, photos: current.photos.filter((photo) => photo.id !== photoId) }
          : current,
      );
      await deleteProfilePhoto(photoId);
      await reloadAfterMutation();
    } catch (err) {
      removedPhotoIds.current.delete(photoId);
      setError(getApiErrorMessage(err, copy.actionError));
      await reloadAfterMutation();
    } finally {
      setBusy(false);
    }
  }

  async function handleIdentityKindChange(kind: "nid" | "passport") {
    if (!media || (media.identityDocumentKind ?? "nid") === kind) return;
    setSavingIdentityKind(true);
    setError(null);
    try {
      await setIdentityDocumentKind(kind);
      await reloadAfterMutation();
      setMessage(copy.identityKindSaved);
    } catch (err) {
      setError(getApiErrorMessage(err, copy.identityKindSaveError));
    } finally {
      setSavingIdentityKind(false);
    }
  }

  async function handleSaveContactPhone() {
    const phone = contactPhoneDraft.trim();
    if (!phone) return;
    setSavingPhone(true);
    setError(null);
    try {
      await setContactPhone(phone);
      await reloadAfterMutation();
      setMessage(copy.foreignPhoneSaved);
    } catch (err) {
      setError(getApiErrorMessage(err, copy.foreignPhoneSaveError));
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleSubmitVerification() {
    if (!media) return;
    if (!biodataComplete) {
      setError(biodataIncompleteDetail);
      setMessage(null);
      return;
    }
    if (
      computeVerificationSubmitState(media, {
        biodataComplete,
        amendmentDirty:
          amendmentDirtyStored || Boolean(media.biodataAmendmentPending),
      }).nidRejected
    ) {
      setError(
        isOnBehalfProfile(media)
          ? copy.submitRejectedCreatorNid
          : copy.submitRejectedNid,
      );
      setMessage(null);
      return;
    }
    if (isOnBehalfProfile(media) && media.nidStatus === "rejected") {
      setError(copy.submitRejectedMemberNid);
      setMessage(null);
      return;
    }
    if (photoBlocksSubmit(media.photos)) {
      const rejectedPassport =
        media.photos.some(
          (photo) => photo.type === "primary" && photo.status === "rejected",
        ) &&
        !media.photos.some(
          (photo) => photo.type === "primary" && photo.status === "approved",
        );
      setError(
        rejectedPassport
          ? copy.submitRejectedPassportPhoto
          : copy.submitRejectedPhotos,
      );
      setMessage(null);
      return;
    }

    const submitStateNow = computeVerificationSubmitState(media, {
      biodataComplete,
      amendmentDirty:
        amendmentDirtyStored || Boolean(media.biodataAmendmentPending),
    });
    const awaitingReviewNow =
      (submitStateNow.isPendingReview ||
        (submittedAck && !submitStateNow.canResubmit)) &&
      !submitStateNow.canSubmitVerifiedAmendment;

    if (awaitingReviewNow) {
      setMessage(copy.submitted);
      setError(null);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const result = await submitForVerification();
      if (result.submitted) {
        loadGeneration.current += 1;
        setAmendmentDirtyStored(false);
        await clearProfileAmendmentDirty(profileId, amendmentUserId);
        setSubmittedAck(true);
        await markVerificationSubmittedAck(profileId);
        setMessage(result.message ?? copy.submitted);
        if (result.profileBiodataReviewStatus) {
          setMedia((current) =>
            current
              ? patchMediaAfterVerificationSubmit(
                  current,
                  result.profileBiodataReviewStatus!,
                )
              : current,
          );
        }
      } else {
        setSubmittedAck(false);
        await clearVerificationSubmittedAck(profileId);
        setError(result.message ?? copy.submitNotQueued);
        setMessage(null);
      }
      await reloadAfterMutation();
    } catch (err) {
      setSubmittedAck(false);
      await clearVerificationSubmittedAck(profileId);
      setError(getApiErrorMessage(err, copy.submitError));
    } finally {
      setBusy(false);
    }
  }

  async function handleContinueSetup() {
    await syncMemberProfileStateAfterMutation(locale);
    navigation.replace("ProfileSetup");
  }

  useLayoutEffect(() => {
    navigation.setOptions({ title: copy.title });
  }, [copy.title, navigation]);

  if (loading) return <LoadingState label={copy.loading} />;
  if (error && !media) return <ErrorState message={error} onRetry={() => void load()} />;
  if (!media) return null;

  const photos = media.photos ?? [];
  const visiblePhotos = photosVisibleToMember(photos);
  const nidDocuments = media.nidDocuments ?? [];
  const onBehalf = isOnBehalfProfile(media);
  const requiredSubject = getRequiredNidSubject(media);
  const passportCompare = passportPhotoComparePair(visiblePhotos);
  const primary = reviewPrimaryPhoto(visiblePhotos);
  const gallery = photos.filter((p) => p.type === "gallery");
  const passportDeclineNotice =
    primary?.status === "approved"
      ? media.verificationFeedback?.alerts.find(
          (alert) =>
            alert.alertType === "photo_rejected_primary" && !alert.readAt,
        )
      : undefined;
  const creatorNidFront = nidDocuments.find(
    (d) => d.side === "front" && d.subject === "creator",
  );
  const creatorNidBack = nidDocuments.find(
    (d) => d.side === "back" && d.subject === "creator",
  );
  const memberNidFront = nidDocuments.find(
    (d) => d.side === "front" && d.subject === "member",
  );
  const memberNidBack = nidDocuments.find(
    (d) => d.side === "back" && d.subject === "member",
  );
  const requiredNidFront = nidDocuments.find(
    (d) => d.side === "front" && d.subject === requiredSubject,
  );
  const requiredNidBack = nidDocuments.find(
    (d) => d.side === "back" && d.subject === requiredSubject,
  );
  const { otherPhotos, familyPhoto } = splitGalleryPhotos(gallery);
  const otherPhotoLimit = 3;
  const canAddOther =
    otherPhotos.length < otherPhotoLimit && gallery.length < MAX_GALLERY_PHOTOS;
  const canAddFamily = canAddFamilyGalleryPhoto(gallery.length, familyPhoto);
  const extraPhotoSlotsLeft = Math.max(
    0,
    Math.min(otherPhotoLimit - otherPhotos.length, MAX_GALLERY_PHOTOS - gallery.length),
  );
  const onboardingStep = isOnboardingSetup ? getOnboardingMediaStep(media) : null;
  const amendmentDirty =
    amendmentDirtyStored || Boolean(media.biodataAmendmentPending);
  const submitState = computeVerificationSubmitState(media, {
    biodataComplete,
    amendmentDirty,
  });
  const amendmentCopy = submitState.canSubmitVerifiedAmendment
    ? verifiedAmendmentCopy(media, amendmentDirty)
    : null;
  const amendmentTitle =
    amendmentCopy === "biodata"
      ? copy.biodataAmendmentReadyTitle
      : amendmentCopy === "passportPhoto"
        ? copy.passportPhotoReadyTitle
        : amendmentCopy === "profileChanges"
          ? copy.profileChangesReadyTitle
          : copy.extraPhotosReadyTitle;
  const amendmentHint =
    amendmentCopy === "biodata"
      ? copy.biodataAmendmentReadyHint
      : amendmentCopy === "passportPhoto"
        ? copy.passportPhotoReadyHint
        : amendmentCopy === "profileChanges"
          ? copy.profileChangesReadyHint
          : copy.extraPhotosReadyHint;
  const isPassport = media.identityDocumentKind === "passport";
  const requiredNidLocked = onBehalf
    ? Boolean(media.creatorNidVerifiedAt)
    : Boolean(media.nidVerifiedAt);
  const memberNidLocked = Boolean(media.nidVerifiedAt);
  const canChoosePassport =
    Boolean(media.allowsPassportIdentity) &&
    !media.nidVerifiedAt &&
    !media.creatorNidVerifiedAt;
  const foreignPhoneBlocking =
    Boolean(media.requiresForeignPhone) &&
    (!media.contactPhone || media.phoneReviewStatus === "rejected");
  const foreignPhoneRejectionMessage =
    media.phoneReviewStatus === "rejected"
      ? media.verificationFeedback?.alerts.find(
          (alert) => alert.alertType === "phone_rejected" && alert.officerMessage?.trim(),
        )?.officerMessage ?? null
      : null;
  const awaitingOfficer = isVerificationAwaitingOfficer(media);
  const awaitingReview =
    (awaitingOfficer ||
      submitState.isPendingReview ||
      (submittedAck && !submitState.canResubmit)) &&
    !submitState.canSubmitVerifiedAmendment;
  const canSubmitNow =
    !awaitingOfficer &&
    biodataComplete &&
    (submitState.readyToSubmit ||
      (submitState.canResubmit && !submittedAck) ||
      submitState.canSubmitVerifiedAmendment);
  const hasRejectedPhoto = photoBlocksSubmit(media.photos);
  const submitDisabled =
    busy ||
    (media.isVerified && !submitState.canSubmitVerifiedAmendment) ||
    !submitState.packageComplete ||
    hasRejectedPhoto ||
    !canSubmitNow;

  let submitLabel: string = copy.submitForReview;
  if (busy) submitLabel = copy.submitVerification;
  else if (amendmentCopy === "biodata") submitLabel = copy.submitBiodataAmendment;
  else if (amendmentCopy === "passportPhoto") submitLabel = copy.submitPassportPhoto;
  else if (amendmentCopy === "profileChanges") submitLabel = copy.submitProfileChanges;
  else if (submitState.canSubmitVerifiedAmendment) submitLabel = copy.submitExtraPhotos;
  else if (media.isVerified) submitLabel = copy.verifiedButton;
  else if (awaitingReview) submitLabel = copy.pendingReviewButton;
  else if (submitState.canResubmit) submitLabel = copy.resubmitForReview;

  const displayNidStatus = requiredNidStatus(media) ?? media.nidStatus;
  const submittedForReview =
    media.profileBiodataReviewStatus === "pending" &&
    !submitState.canResubmit;
  const nidStatusLabel =
    displayNidStatus === "pending" && !submittedForReview
      ? copy.savedOnProfile
      : displayNidStatus.replace(/_/g, " ");

  return (
    <>
    <PhotoConfirmModal
      visible={pendingConfirm !== null}
      uri={pendingConfirm?.file.uri ?? null}
      title={copy.confirmPhotoTitle}
      hint={copy.confirmPhotoHint}
      confirmLabel={copy.useThisPhoto}
      retakeLabel={copy.chooseAnotherPhoto}
      cancelLabel={copy.cancel}
      onConfirm={() => void confirmPendingUpload()}
      onRetake={() => void retakePendingUpload()}
      onCancel={() => setPendingConfirm(null)}
    />
    <PhotoCropModal
      visible={pendingCrop !== null}
      file={pendingCrop?.file ?? null}
      title={
        pendingCrop?.gallerySlot === "family"
          ? copy.crop.familyPhotoTitle
          : copy.crop.otherPhotoTitle
      }
      hint={copy.crop.galleryHint}
      zoomLabel={copy.crop.zoomLabel}
      useOriginalLabel={copy.crop.useOriginalPhoto}
      useCroppedLabel={copy.crop.useCroppedPhoto}
      cancelLabel={copy.cancel}
      loadErrorLabel={copy.crop.loadError}
      exportErrorLabel={copy.crop.exportError}
      onCancel={() => setPendingCrop(null)}
      onConfirm={(file) => {
        const gallerySlot = pendingCrop?.gallerySlot;
        setPendingCrop(null);
        void uploadPhotoFile(file, "gallery", gallerySlot);
      }}
    />
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {message ? <Text style={styles.success}>{message}</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}

      {submitState.canSubmitVerifiedAmendment && !awaitingOfficer ? (
        <AmendmentSubmitCard
          title={amendmentTitle}
          hint={amendmentHint}
          label={submitLabel}
          busy={busy}
          disabled={submitDisabled}
          onSubmit={() => void handleSubmitVerification()}
        />
      ) : null}

      {isOnboardingSetup && onboardingStep ? (
        <OnboardingMediaBanner step={onboardingStep} copy={copy} />
      ) : null}

      {media.verificationFeedback &&
      shouldShowVerificationFeedback(media.verificationFeedback) ? (
        <VerificationFeedbackPanel
          copy={copy}
          feedback={media.verificationFeedback}
          onDismiss={() => void handleDismissAlerts()}
          dismissing={dismissingAlerts}
        />
      ) : (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{copy.verificationStatus}</Text>
          <Text style={styles.meta}>
            {copy.profileVerified}: {media.isVerified ? copy.yes : copy.no}
          </Text>
          <Text style={styles.meta}>
            {copy.nidStatus}: {nidStatusLabel}
          </Text>
        </View>
      )}

      <View
        style={[
          styles.card,
          onboardingStep === "primary" && styles.cardHighlight,
        ]}
      >
        <Text style={styles.sectionTitle}>
          {primary ? "✓ " : ""}
          {copy.primaryPhoto}
        </Text>
        {onboardingStep === "primary" ? (
          <Text style={styles.stepHint}>{copy.onboardingStepPrimaryHint}</Text>
        ) : null}
        {passportCompare ? (
          <>
            <Text style={styles.hint}>{copy.passportCompareHint}</Text>
            <View style={styles.compareRow}>
              <View style={styles.compareCol}>
                <Text style={styles.compareLabel}>{copy.currentApprovedPhoto}</Text>
                <AuthenticatedImage
                  path={profilePhotoUrl(passportCompare.current.id)}
                  previewUri={previewUris[passportCompare.current.id]}
                  style={styles.comparePhoto}
                  loadingLabel={copy.loadingPhoto}
                />
                <StatusBadge
                  status={passportCompare.current.status}
                  label={reviewItemLabel(
                    passportCompare.current.status,
                    submittedForReview,
                    copy,
                  )}
                />
              </View>
              <View style={styles.compareCol}>
                <Text style={styles.compareLabel}>{copy.newPassportPhoto}</Text>
                <AuthenticatedImage
                  path={profilePhotoUrl(passportCompare.next.id)}
                  previewUri={
                    previewUris[passportCompare.next.id] ??
                    optimisticPreviews.primary
                  }
                  style={styles.comparePhoto}
                  loadingLabel={copy.loadingPhoto}
                />
                <StatusBadge
                  status={passportCompare.next.status}
                  label={reviewItemLabel(
                    passportCompare.next.status,
                    submittedForReview,
                    copy,
                  )}
                />
              </View>
            </View>
          </>
        ) : primary ? (
          <>
            <AuthenticatedImage
              path={profilePhotoUrl(primary.id)}
              previewUri={previewUris[primary.id] ?? optimisticPreviews.primary}
              style={styles.primaryPhoto}
              loadingLabel={copy.loadingPhoto}
            />
            <StatusBadge
              status={primary.status}
              label={reviewItemLabel(primary.status, submittedForReview, copy)}
            />
            {passportDeclineNotice ? (
              <Text style={styles.hint}>
                {copy.alerts.passportReplacementDeclined}
                {passportDeclineNotice.officerMessage?.trim()
                  ? ` ${passportDeclineNotice.officerMessage.trim()}`
                  : ""}
              </Text>
            ) : null}
          </>
        ) : optimisticPreviews.primary ? (
          <Image
            source={{ uri: optimisticPreviews.primary }}
            style={styles.primaryPhoto}
            resizeMode="cover"
          />
        ) : (
          <Text style={styles.muted}>{copy.noPrimaryPhoto}</Text>
        )}
        <MediaCaptureActions
          takePhotoLabel={primary ? copy.retakePrimary : copy.takePrimaryPhoto}
          chooseGalleryLabel={primary ? copy.replaceFromGallery : copy.chooseFromGallery}
          onTakePhoto={() => void handlePhotoFromCamera("primary")}
          onChooseGallery={() => void handlePhotoFromGallery("primary")}
          disabled={busy}
          emphasizeCamera={onboardingStep === "primary"}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{copy.otherPhoto}</Text>
        <Text style={styles.hint}>{copy.otherPhotoHint}</Text>
        {canAddOther ? (
          <Text style={styles.hint}>
            {copy.otherPhotoRemaining.replace("{count}", String(extraPhotoSlotsLeft))}
          </Text>
        ) : null}
        <View style={styles.galleryRow}>
          {otherPhotos.map((photo) => (
            <View key={photo.id} style={styles.galleryItem}>
              <AuthenticatedImage
                path={profilePhotoUrl(photo.id)}
                previewUri={previewUris[photo.id]}
                style={styles.galleryPhoto}
                loadingLabel={copy.loadingPhoto}
              />
              <StatusBadge
                status={photo.status}
                label={reviewItemLabel(photo.status, submittedForReview, copy)}
                compact
              />
              {primary?.id !== photo.id ? (
                <Pressable onPress={() => void handleSetPrimary(photo)} disabled={busy}>
                  <Text style={styles.link}>{copy.setPrimary}</Text>
                </Pressable>
              ) : null}
              <Pressable onPress={() => void handleDeletePhoto(photo.id)} disabled={busy}>
                <Text style={styles.linkDanger}>{copy.remove}</Text>
              </Pressable>
            </View>
          ))}
          {optimisticOtherUris
            .filter((uri) => !otherPhotos.some((photo) => previewUris[photo.id] === uri))
            .map((uri) => (
            <View key={uri} style={styles.galleryItem}>
              <Image
                source={{ uri }}
                style={styles.galleryPhoto}
                resizeMode="cover"
              />
            </View>
          ))}
        </View>
        {!otherPhotos.length && !optimisticOtherUris.length ? (
          <Text style={styles.muted}>{copy.noOtherPhoto}</Text>
        ) : null}
        {canAddOther ? (
          <MediaCaptureActions
            takePhotoLabel={otherPhotos.length ? copy.addAnotherPhoto : copy.takePhoto}
            chooseGalleryLabel={
              otherPhotos.length ? copy.addAnotherFromGallery : copy.chooseFromGallery
            }
            onTakePhoto={() => void handlePhotoFromCamera("gallery", "other")}
            onChooseGallery={() => void handlePhotoFromGallery("gallery", "other")}
            disabled={busy}
          />
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{copy.familyPhoto}</Text>
        <Text style={styles.hint}>{copy.familyPhotoHint}</Text>
        {familyPhoto ? (
          <View style={styles.galleryItem}>
            <AuthenticatedImage
              path={profilePhotoUrl(familyPhoto.id)}
              previewUri={previewUris[familyPhoto.id] ?? optimisticPreviews.family}
              style={styles.galleryPhoto}
              loadingLabel={copy.loadingPhoto}
            />
            <StatusBadge
              status={familyPhoto.status}
              label={reviewItemLabel(familyPhoto.status, submittedForReview, copy)}
              compact
            />
            {primary?.id !== familyPhoto.id ? (
              <Pressable onPress={() => void handleSetPrimary(familyPhoto)} disabled={busy}>
                <Text style={styles.link}>{copy.setPrimary}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => void handleDeletePhoto(familyPhoto.id)} disabled={busy}>
              <Text style={styles.linkDanger}>{copy.remove}</Text>
            </Pressable>
          </View>
        ) : optimisticPreviews.family ? (
          <Image
            source={{ uri: optimisticPreviews.family }}
            style={styles.galleryPhoto}
            resizeMode="cover"
          />
        ) : (
          <Text style={styles.muted}>{copy.noFamilyPhoto}</Text>
        )}
        {canAddFamily ? (
          <MediaCaptureActions
            takePhotoLabel={copy.takePhoto}
            chooseGalleryLabel={copy.chooseFromGallery}
            onTakePhoto={() => void handlePhotoFromCamera("gallery", "family")}
            onChooseGallery={() => void handlePhotoFromGallery("gallery", "family")}
            disabled={busy}
          />
        ) : null}
      </View>

      {canChoosePassport ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{copy.identityKindTitle}</Text>
          <Text style={styles.phoneHint}>{copy.identityKindHint}</Text>
          <View style={styles.channelRow}>
            <Pressable
              style={[styles.channelButton, !isPassport && styles.channelButtonActive]}
              onPress={() => void handleIdentityKindChange("nid")}
              disabled={busy || savingIdentityKind}
              accessibilityRole="button"
              accessibilityState={{ selected: !isPassport }}
            >
              <Text style={[styles.channelText, !isPassport && styles.channelTextActive]}>
                {copy.identityKindNid}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.channelButton, isPassport && styles.channelButtonActive]}
              onPress={() => void handleIdentityKindChange("passport")}
              disabled={busy || savingIdentityKind}
              accessibilityRole="button"
              accessibilityState={{ selected: isPassport }}
            >
              <Text style={[styles.channelText, isPassport && styles.channelTextActive]}>
                {copy.identityKindPassport}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View
        style={[
          styles.card,
          (onboardingStep === "nidFront" || onboardingStep === "nidBack") &&
            styles.cardHighlight,
        ]}
      >
        <Text style={styles.sectionTitle}>
          {(isPassport
            ? Boolean(onBehalf ? creatorNidFront : requiredNidFront)
            : Boolean(
                onBehalf
                  ? creatorNidFront && creatorNidBack
                  : requiredNidFront && requiredNidBack,
              ))
            ? "✓ "
            : ""}
          {isPassport
            ? copy.passportTitle
            : onBehalf
              ? copy.creatorNidTitle
              : copy.nidDocuments}
        </Text>
        {onBehalf ? (
          <Text style={styles.hint}>
            {isPassport ? copy.creatorPassportHint : copy.creatorNidHint}
          </Text>
        ) : null}
        {requiredNidLocked ? (
          <Text style={styles.lockedHint}>{copy.nidLocked}</Text>
        ) : null}
        <NidRow
          label={`${(onBehalf ? creatorNidFront : requiredNidFront) ? "✓ " : ""}${isPassport ? copy.passportCopy : copy.nidFront}`}
          status={onBehalf ? creatorNidFront?.status : requiredNidFront?.status}
          statusLabel={reviewItemLabel(
            onBehalf ? creatorNidFront?.status : requiredNidFront?.status,
            submittedForReview,
            copy,
          )}
          mimeType={(onBehalf ? creatorNidFront : requiredNidFront)?.mimeType}
          path={nidFileUrl("front", requiredSubject, (onBehalf ? creatorNidFront : requiredNidFront)?.id)}
          previewUri={previewUris[`nid-${requiredSubject}-front`]}
          pdfLabel={copy.pdfUploaded}
          loadingLabel={copy.loadingPhoto}
          hint={
            onboardingStep === "nidFront"
              ? isPassport
                ? copy.passportHint
                : copy.onboardingStepNidFrontHint
              : undefined
          }
          takePhotoLabel={
            (onBehalf ? creatorNidFront : requiredNidFront)
              ? copy.retakePhoto
              : isPassport
                ? copy.takePhoto
                : copy.takeNidPhoto
          }
          chooseGalleryLabel={copy.chooseFromGallery}
          chooseFileLabel={copy.chooseFile}
          onTakePhoto={() => void handleNidFromCamera("front", requiredSubject)}
          onChooseGallery={() => void handleNidFromGallery("front", requiredSubject)}
          onChooseFile={() => void handleNidFromFile("front", requiredSubject)}
          busy={busy}
          locked={requiredNidLocked}
          emphasizeCamera={onboardingStep === "nidFront"}
        />
        {!isPassport ? (
        <NidRow
          label={`${(onBehalf ? creatorNidBack : requiredNidBack) ? "✓ " : ""}${copy.nidBack}`}
          status={onBehalf ? creatorNidBack?.status : requiredNidBack?.status}
          statusLabel={reviewItemLabel(
            onBehalf ? creatorNidBack?.status : requiredNidBack?.status,
            submittedForReview,
            copy,
          )}
          mimeType={(onBehalf ? creatorNidBack : requiredNidBack)?.mimeType}
          path={nidFileUrl("back", requiredSubject, (onBehalf ? creatorNidBack : requiredNidBack)?.id)}
          previewUri={previewUris[`nid-${requiredSubject}-back`]}
          pdfLabel={copy.pdfUploaded}
          loadingLabel={copy.loadingPhoto}
          hint={onboardingStep === "nidBack" ? copy.onboardingStepNidBackHint : undefined}
          takePhotoLabel={
            (onBehalf ? creatorNidBack : requiredNidBack)
              ? copy.retakePhoto
              : copy.takeNidPhoto
          }
          chooseGalleryLabel={copy.chooseFromGallery}
          chooseFileLabel={copy.chooseFile}
          onTakePhoto={() => void handleNidFromCamera("back", requiredSubject)}
          onChooseGallery={() => void handleNidFromGallery("back", requiredSubject)}
          onChooseFile={() => void handleNidFromFile("back", requiredSubject)}
          busy={busy}
          locked={requiredNidLocked}
          emphasizeCamera={onboardingStep === "nidBack"}
        />
        ) : null}
        {!onBehalf ? (
          <Text style={styles.hint}>{isPassport ? copy.passportHint : copy.nidHint}</Text>
        ) : null}
      </View>

      {onBehalf ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{copy.memberNidTitle}</Text>
          <Text style={styles.hint}>{copy.memberNidHint}</Text>
          {memberNidLocked ? (
            <Text style={styles.lockedHint}>{copy.nidLocked}</Text>
          ) : null}
          <NidRow
            label={`${memberNidFront ? "✓ " : ""}${copy.nidFront}`}
            status={memberNidFront?.status}
            statusLabel={reviewItemLabel(memberNidFront?.status, submittedForReview, copy)}
            mimeType={memberNidFront?.mimeType}
            path={nidFileUrl("front", "member", memberNidFront?.id)}
            previewUri={previewUris["nid-member-front"]}
            pdfLabel={copy.pdfUploaded}
            loadingLabel={copy.loadingPhoto}
            takePhotoLabel={memberNidFront ? copy.retakePhoto : copy.takeNidPhoto}
            chooseGalleryLabel={copy.chooseFromGallery}
            chooseFileLabel={copy.chooseFile}
            onTakePhoto={() => void handleNidFromCamera("front", "member")}
            onChooseGallery={() => void handleNidFromGallery("front", "member")}
            onChooseFile={() => void handleNidFromFile("front", "member")}
            busy={busy}
            locked={memberNidLocked}
          />
          {!isPassport ? (
          <NidRow
            label={`${memberNidBack ? "✓ " : ""}${copy.nidBack}`}
            status={memberNidBack?.status}
            statusLabel={reviewItemLabel(memberNidBack?.status, submittedForReview, copy)}
            mimeType={memberNidBack?.mimeType}
            path={nidFileUrl("back", "member", memberNidBack?.id)}
            previewUri={previewUris["nid-member-back"]}
            pdfLabel={copy.pdfUploaded}
            loadingLabel={copy.loadingPhoto}
            takePhotoLabel={memberNidBack ? copy.retakePhoto : copy.takeNidPhoto}
            chooseGalleryLabel={copy.chooseFromGallery}
            chooseFileLabel={copy.chooseFile}
            onTakePhoto={() => void handleNidFromCamera("back", "member")}
            onChooseGallery={() => void handleNidFromGallery("back", "member")}
            onChooseFile={() => void handleNidFromFile("back", "member")}
            busy={busy}
            locked={memberNidLocked}
          />
          ) : null}
        </View>
      ) : null}

      {media.requiresForeignPhone ? (
        <View style={[styles.card, foreignPhoneBlocking && styles.phoneCardBlocking]}>
          <Text style={styles.sectionTitle}>{copy.foreignPhoneTitle}</Text>
          <Text style={styles.phoneHint}>{copy.foreignPhoneHint}</Text>
          {foreignPhoneBlocking ? (
            <Text style={styles.stepHint}>{copy.foreignPhoneRequiredForSubmit}</Text>
          ) : null}
          {submitState.awaitingForeignPhoneReview ? (
            <Text style={styles.stepHint}>{copy.foreignPhoneAwaitingReview}</Text>
          ) : null}
          {media.phoneReviewStatus === "approved" ? (
            <Text style={styles.phoneHint}>{copy.foreignPhoneChangeHint}</Text>
          ) : null}
          {media.phoneReviewStatus ? (
            <Text style={styles.meta}>
              {copy.summaryStatus[media.phoneReviewStatus]}
            </Text>
          ) : null}
          {foreignPhoneRejectionMessage ? (
            <View style={styles.rejectionBox}>
              <Text style={styles.rejectionLabel}>{copy.officerFeedbackLabel}</Text>
              <Text style={styles.rejectionText}>{foreignPhoneRejectionMessage}</Text>
            </View>
          ) : null}
          <Text style={styles.phoneLabel}>{copy.foreignPhone}</Text>
          <TextInput
            value={contactPhoneDraft}
            onChangeText={setContactPhoneDraft}
            placeholder={copy.foreignPhonePlaceholder}
            keyboardType="phone-pad"
            autoComplete="tel"
            style={styles.phoneInput}
            editable={!savingPhone && !busy}
          />
          <Pressable
            style={[
              styles.submitButton,
              (savingPhone || busy || !contactPhoneDraft.trim()) && styles.disabled,
            ]}
            onPress={() => void handleSaveContactPhone()}
            disabled={savingPhone || busy || !contactPhoneDraft.trim()}
          >
            <Text style={styles.submitText}>
              {savingPhone ? copy.foreignPhoneSaving : copy.foreignPhoneSave}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.card,
          onboardingStep === "submit" && styles.cardHighlight,
        ]}
      >
        {awaitingOfficer ? (
          <>
            <Text style={styles.sectionTitle}>{copy.verificationPendingBanner}</Text>
            <Text style={styles.stepHint}>{copy.verificationPendingHint}</Text>
          </>
        ) : null}
        {submitState.readyToSubmit && !awaitingOfficer && !submitState.canSubmitVerifiedAmendment ? (
          <>
            <Text style={styles.sectionTitle}>{copy.readyToSubmitTitle}</Text>
            <Text style={styles.stepHint}>{copy.readyToSubmitHint}</Text>
          </>
        ) : null}
        {submitState.nidRejected && !awaitingOfficer ? (
          <Text style={styles.stepHint}>
            {isOnBehalfProfile(media)
              ? copy.actionRequired.creatorNid
              : copy.actionRequired.nid}
          </Text>
        ) : null}
        {isOnBehalfProfile(media) &&
        media.nidStatus === "rejected" &&
        !awaitingOfficer ? (
          <Text style={styles.stepHint}>{copy.actionRequired.memberNid}</Text>
        ) : null}
        {submitState.canResubmit && !awaitingOfficer ? (
          <Text style={styles.stepHint}>{copy.actionRequired.biodata}</Text>
        ) : null}
        {onboardingStep === "submit" ? (
          <Text style={styles.stepHint}>{copy.onboardingStepSubmitHint}</Text>
        ) : null}
        {!submitState.packageComplete && !awaitingOfficer ? (
          <Text style={styles.hint}>
            {foreignPhoneBlocking
              ? copy.foreignPhoneRequiredForSubmit
              : isPassport
                ? copy.passportPackageIncomplete
                : copy.packageIncompleteHint}
          </Text>
        ) : null}
        {submitState.packageComplete && !biodataComplete && !awaitingOfficer ? (
          <Text style={styles.hint}>{biodataIncompleteDetail}</Text>
        ) : null}
        {hasRejectedPhoto && !awaitingOfficer ? (
          <Text style={styles.hint}>
            {media.photos.some(
              (photo) =>
                photo.type === "primary" &&
                photo.status === "rejected" &&
                !media.photos.some(
                  (item) =>
                    item.type === "primary" &&
                    (item.status === "approved" || item.status === "pending"),
                ),
            )
              ? copy.submitRejectedPassportPhoto
              : copy.submitRejectedPhotos}
          </Text>
        ) : null}
        {submitState.canSubmitVerifiedAmendment && !awaitingOfficer ? null : (
        <Pressable
          style={[
            styles.submitButton,
            (busy || submitDisabled) && styles.disabled,
            media.isVerified &&
              !submitState.canSubmitVerifiedAmendment &&
              !awaitingReview &&
              styles.submitVerified,
            awaitingReview && styles.submitPending,
          ]}
          onPress={() => void handleSubmitVerification()}
          disabled={submitDisabled}
        >
          <Text style={[styles.submitText, awaitingReview && styles.submitTextPending]}>
            {submitLabel}
          </Text>
        </Pressable>
        )}
      </View>

      {isOnboardingSetup ? (
        <Pressable
          style={[styles.continueButton, busy && styles.disabled]}
          onPress={() => void handleContinueSetup()}
          disabled={busy}
        >
          <Text style={styles.continueText}>{copy.continueToOverview}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
    </>
  );
}

function AmendmentSubmitCard({
  title,
  hint,
  label,
  busy,
  disabled,
  onSubmit,
}: {
  title: string;
  hint: string;
  label: string;
  busy: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  return (
    <View style={[styles.card, styles.cardHighlight]}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.stepHint}>{hint}</Text>
      <Pressable
        style={[styles.submitButton, (busy || disabled) && styles.disabled]}
        onPress={onSubmit}
        disabled={disabled}
      >
        <Text style={styles.submitText}>{label}</Text>
      </Pressable>
    </View>
  );
}

function OnboardingMediaBanner({
  step,
  copy,
}: {
  step: OnboardingMediaStep;
  copy: ReturnType<typeof tProfileMedia>;
}) {
  const steps: { key: OnboardingMediaStep; label: string }[] = [
    { key: "primary", label: copy.onboardingStepPrimary },
    { key: "nidFront", label: copy.onboardingStepNidFront },
    { key: "nidBack", label: copy.onboardingStepNidBack },
    { key: "submit", label: copy.onboardingStepSubmit },
  ];

  return (
    <View style={styles.onboardingBanner}>
      <Text style={styles.onboardingTitle}>{copy.onboardingMediaTitle}</Text>
      <Text style={styles.onboardingIntro}>{copy.onboardingMediaIntro}</Text>
      {steps.map((item, index) => {
        const order: OnboardingMediaStep[] = [
          "primary",
          "nidFront",
          "nidBack",
          "submit",
          "complete",
        ];
        const isDone = order.indexOf(step) > order.indexOf(item.key);
        const isCurrent = step === item.key;

        return (
          <View
            key={item.key}
            style={[
              styles.onboardingStepRow,
              isCurrent && styles.onboardingStepCurrent,
            ]}
          >
            <Text
              style={[
                styles.onboardingStepIndex,
                isDone && styles.onboardingStepIndexDone,
              ]}
            >
              {isDone ? "✓" : index + 1}
            </Text>
            <Text
              style={[
                styles.onboardingStepLabel,
                isCurrent && styles.onboardingStepLabelCurrent,
                isDone && styles.onboardingStepLabelDone,
              ]}
            >
              {item.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function StatusBadge({
  status,
  label,
  compact,
}: {
  status: string;
  label: string;
  compact?: boolean;
}) {
  return (
    <Text style={[styles.badge, compact && styles.badgeCompact, badgeStyle(status)]}>
      {label}
    </Text>
  );
}

function badgeStyle(status: string) {
  if (status === "approved" || status === "verified") return styles.badgeOk;
  if (status === "rejected") return styles.badgeBad;
  return styles.badgePending;
}

function NidRow({
  label,
  status,
  statusLabel,
  mimeType,
  path,
  previewUri,
  pdfLabel,
  loadingLabel,
  hint,
  takePhotoLabel,
  chooseGalleryLabel,
  chooseFileLabel,
  onTakePhoto,
  onChooseGallery,
  onChooseFile,
  busy,
  locked,
  emphasizeCamera,
}: {
  label: string;
  status?: string;
  statusLabel: string;
  mimeType?: string;
  path: string;
  previewUri?: string;
  pdfLabel: string;
  loadingLabel: string;
  hint?: string;
  takePhotoLabel: string;
  chooseGalleryLabel: string;
  chooseFileLabel: string;
  onTakePhoto: () => void;
  onChooseGallery: () => void;
  onChooseFile: () => void;
  busy: boolean;
  locked?: boolean;
  emphasizeCamera?: boolean;
}) {
  const hasDoc = Boolean(status);
  const showImage = Boolean(previewUri || (hasDoc && isImageMime(mimeType)));
  const showPdf = Boolean(hasDoc && mimeType && !isImageMime(mimeType));

  return (
    <View style={styles.nidRow}>
      <View style={styles.nidInfo}>
        <Text style={styles.nidLabel}>{label}</Text>
        <Text style={styles.muted}>{statusLabel}</Text>
        {hint ? <Text style={styles.stepHint}>{hint}</Text> : null}
      </View>
      {showImage ? (
        path && hasDoc && isImageMime(mimeType) ? (
          <AuthenticatedImage
            path={path}
            previewUri={previewUri}
            style={styles.nidPreview}
            loadingLabel={loadingLabel}
          />
        ) : previewUri ? (
          <Image source={{ uri: previewUri }} style={styles.nidPreview} resizeMode="cover" />
        ) : null
      ) : null}
      {showPdf ? (
        <View style={styles.nidPdfBox}>
          <Text style={styles.nidPdfText}>{pdfLabel}</Text>
        </View>
      ) : null}
      {locked ? null : (
        <View style={styles.nidActions}>
          <MediaCaptureActions
            takePhotoLabel={takePhotoLabel}
            chooseGalleryLabel={chooseGalleryLabel}
            chooseFileLabel={chooseFileLabel}
            onTakePhoto={onTakePhoto}
            onChooseGallery={onChooseGallery}
            onChooseFile={onChooseFile}
            disabled={busy}
            emphasizeCamera={emphasizeCamera}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.rose50 },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  card: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.rose100,
    padding: 16,
  },
  cardHighlight: {
    borderColor: colors.rose800,
    borderWidth: 2,
  },
  channelRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  channelButton: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.rose50,
    borderWidth: 1.5,
    borderColor: colors.rose200,
  },
  channelButtonActive: {
    backgroundColor: colors.rose800,
    borderColor: colors.rose800,
  },
  channelText: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.rose800,
    textAlign: "center",
  },
  channelTextActive: {
    color: colors.white,
  },
  phoneCardBlocking: {
    borderColor: "#fcd34d",
    backgroundColor: "#fffbeb",
  },
  phoneHint: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.zinc700,
    marginBottom: 8,
  },
  phoneLabel: {
    marginTop: 8,
    marginBottom: 6,
    fontSize: 13,
    fontWeight: "600",
    color: colors.zinc800,
  },
  phoneInput: {
    borderWidth: 1,
    borderColor: "#d4d4d8",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.zinc900,
    backgroundColor: colors.white,
  },
  rejectionBox: {
    marginBottom: 8,
    borderWidth: 1,
    borderColor: "#fecaca",
    backgroundColor: "#fff",
    borderRadius: 8,
    padding: 10,
  },
  rejectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#7f1d1d",
    textTransform: "uppercase",
  },
  rejectionText: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    color: "#450a0a",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.zinc900,
    marginBottom: 10,
  },
  meta: { fontSize: 13, color: colors.zinc600, marginBottom: 4, textTransform: "capitalize" },
  muted: { fontSize: 13, color: colors.zinc500, textTransform: "capitalize" },
  hint: { marginTop: 10, fontSize: 12, lineHeight: 18, color: colors.zinc500 },
  lockedHint: {
    marginBottom: 10,
    borderRadius: 10,
    backgroundColor: colors.emerald50,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    lineHeight: 18,
    color: colors.emerald600,
  },
  stepHint: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.rose800,
    marginBottom: 10,
    fontWeight: "600",
  },
  onboardingBanner: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.rose100,
    padding: 16,
    gap: 8,
  },
  onboardingTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.zinc900,
  },
  onboardingIntro: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.zinc600,
    marginBottom: 4,
  },
  onboardingStepRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  onboardingStepCurrent: {
    backgroundColor: colors.rose50,
  },
  onboardingStepIndexDone: {
    color: colors.emerald600,
  },
  onboardingStepLabel: {
    flex: 1,
    fontSize: 14,
    color: colors.zinc600,
  },
  onboardingStepLabelCurrent: {
    color: colors.zinc900,
    fontWeight: "700",
  },
  onboardingStepLabelDone: {
    color: colors.emerald600,
  },
  primaryPhoto: {
    width: "100%",
    height: 220,
    borderRadius: 12,
    marginBottom: 8,
  },
  compareRow: { flexDirection: "row", gap: 10, marginTop: 8 },
  compareCol: { flex: 1 },
  compareLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.zinc700,
    marginBottom: 6,
  },
  comparePhoto: {
    width: "100%",
    height: 180,
    borderRadius: 12,
    marginBottom: 8,
  },
  galleryRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  galleryItem: { width: "47%" },
  galleryPhoto: {
    width: "100%",
    height: 120,
    borderRadius: 10,
    marginBottom: 4,
  },
  badge: {
    alignSelf: "flex-start",
    marginBottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  badgeCompact: { marginTop: 4, marginBottom: 2 },
  badgeOk: { backgroundColor: "#ecfdf5", color: colors.emerald600 },
  badgeBad: { backgroundColor: "#fef2f2", color: colors.red600 },
  badgePending: { backgroundColor: "#fffbeb", color: "#b45309" },
  link: { fontSize: 12, fontWeight: "600", color: colors.rose800, marginTop: 2 },
  linkDanger: { fontSize: 12, fontWeight: "600", color: colors.red600, marginTop: 2 },
  nidRow: {
    marginBottom: 16,
    gap: 8,
  },
  nidInfo: { flex: 1 },
  nidActions: { width: "100%" },
  nidLabel: { fontSize: 14, fontWeight: "600", color: colors.zinc800 },
  nidPreview: {
    width: "100%",
    height: 160,
    borderRadius: 12,
    marginTop: 4,
    backgroundColor: colors.rose50,
  },
  nidPdfBox: {
    width: "100%",
    height: 72,
    borderRadius: 12,
    marginTop: 4,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.rose50,
    borderWidth: 1,
    borderColor: colors.rose100,
  },
  nidPdfText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.zinc700,
  },
  submitButton: {
    marginTop: 8,
    borderRadius: 999,
    backgroundColor: colors.rose800,
    paddingVertical: 14,
    alignItems: "center",
  },
  submitVerified: {
    backgroundColor: colors.emerald600,
  },
  submitPending: {
    backgroundColor: "#fffbeb",
    borderWidth: 1,
    borderColor: "#fcd34d",
  },
  submitText: { color: colors.white, fontSize: 16, fontWeight: "700" },
  submitTextPending: { color: "#92400e", fontSize: 16, fontWeight: "700" },
  continueButton: {
    marginTop: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.rose800,
    backgroundColor: colors.white,
    paddingVertical: 14,
    alignItems: "center",
  },
  continueText: { color: colors.rose800, fontSize: 16, fontWeight: "700" },
  disabled: { opacity: 0.6 },
  success: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#ecfdf5",
    color: colors.emerald600,
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#fef2f2",
    color: colors.red600,
    fontSize: 13,
  },
});
