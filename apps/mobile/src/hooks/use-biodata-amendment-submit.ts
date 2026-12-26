import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import {
  clearProfileAmendmentDirty,
  readProfileAmendmentDirty,
} from "../lib/profile-amendment";
import { getApiErrorMessage } from "../lib/api-error";
import { tProfileMedia } from "../i18n/messages";
import { getProfileMedia, submitForVerification } from "../services/media";
import { useAuthStore } from "../store/authStore";
import { useLocaleStore } from "../store/localeStore";

export function useBiodataAmendmentSubmit() {
  const user = useAuthStore((s) => s.user);
  const session = useAuthStore((s) => s.session);
  const locale = useLocaleStore((s) => s.locale);
  const [ready, setReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const refresh = useCallback(async () => {
    const dirty = await readProfileAmendmentDirty(
      user?.profile?.id ?? null,
      user?.id ?? null,
    );
    const media = await getProfileMedia({ forceFresh: true }).catch(() => null);
    const approved =
      media?.profileBiodataReviewStatus === "approved" ||
      Boolean(session?.isVerified ?? user?.profile?.isVerified ?? user?.isVerified);
    setReady(
      Boolean(
        approved &&
          media?.profileBiodataReviewStatus !== "pending" &&
          (dirty || media?.biodataAmendmentPending),
      ),
    );
  }, [
    session?.isVerified,
    user?.id,
    user?.isVerified,
    user?.profile?.id,
    user?.profile?.isVerified,
  ]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const markReadyAfterSave = useCallback(
    (updated?: {
      isVerified?: boolean;
      profileBiodataReviewStatus?: string | null;
    }) => {
      const approved =
        updated?.profileBiodataReviewStatus === "approved" ||
        updated?.isVerified === true ||
        Boolean(
          session?.isVerified ?? user?.profile?.isVerified ?? user?.isVerified,
        );
      if (approved && updated?.profileBiodataReviewStatus !== "pending") {
        setReady(true);
      }
    },
    [session?.isVerified, user?.isVerified, user?.profile?.isVerified],
  );

  const submit = useCallback(async () => {
    const copy = tProfileMedia(locale);
    setSubmitting(true);
    try {
      const result = await submitForVerification();
      if (!result.submitted) {
        return {
          ok: false as const,
          message: result.message ?? copy.submitNotQueued,
        };
      }
      await clearProfileAmendmentDirty(
        user?.profile?.id ?? null,
        user?.id ?? null,
      );
      setReady(false);
      return {
        ok: true as const,
        message: result.message ?? copy.submitted,
      };
    } catch (err) {
      return {
        ok: false as const,
        message: getApiErrorMessage(err, copy.submitError),
      };
    } finally {
      setSubmitting(false);
    }
  }, [locale, user?.id, user?.profile?.id]);

  return { ready, submitting, markReadyAfterSave, submit };
}
