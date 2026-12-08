import type {
  VerificationAlertType,
  VerificationFeedback,
  VerificationSummaryItem,
} from "@/lib/media";

const SUMMARY_ALERT_TYPES: Record<
  string,
  VerificationAlertType[]
> = {
  biodata: ["biodata_rejected"],
  nid: ["nid_rejected"],
  foreignPhone: ["phone_rejected"],
  photoPrimary: ["photo_rejected_primary"],
  photoGallery: ["photo_rejected_gallery"],
};

export function rejectionMessageForSummaryItem(
  alerts: VerificationFeedback["alerts"],
  item: VerificationSummaryItem,
): string | null {
  if (item.status !== "rejected") return null;

  const types = SUMMARY_ALERT_TYPES[item.labelKey] ?? [];
  const match = alerts.find((alert) => {
    if (!types.includes(alert.alertType) || !alert.officerMessage?.trim()) {
      return false;
    }
    if (item.photoId && alert.contextKey) {
      return alert.contextKey === item.photoId;
    }
    return true;
  });

  return match?.officerMessage?.trim() ?? null;
}

export function isRejectionAlert(alertType: VerificationAlertType) {
  return alertType.includes("rejected");
}

export function officerNotesFromFeedback(
  feedback: VerificationFeedback | null | undefined,
) {
  if (!feedback?.alerts?.length) return [];
  return feedback.alerts.filter(
    (alert) =>
      isRejectionAlert(alert.alertType) && Boolean(alert.officerMessage?.trim()),
  );
}

export function rejectionMessageForPhoto(
  feedback: VerificationFeedback | null | undefined,
  photoId: string,
  photoType: "primary" | "gallery",
) {
  if (!feedback?.alerts?.length) return null;
  const types: VerificationAlertType[] =
    photoType === "primary"
      ? ["photo_rejected_primary"]
      : ["photo_rejected_gallery"];
  const match = feedback.alerts.find((alert) => {
    if (!types.includes(alert.alertType) || !alert.officerMessage?.trim()) {
      return false;
    }
    if (alert.contextKey) return alert.contextKey === photoId;
    return true;
  });
  return match?.officerMessage?.trim() ?? null;
}

export function rejectionMessageForCategory(
  feedback: VerificationFeedback | null | undefined,
  labelKey: keyof typeof SUMMARY_ALERT_TYPES,
) {
  if (!feedback?.alerts?.length) return null;
  const types = SUMMARY_ALERT_TYPES[labelKey] ?? [];
  const match = feedback.alerts.find(
    (alert) =>
      types.includes(alert.alertType) && Boolean(alert.officerMessage?.trim()),
  );
  return match?.officerMessage?.trim() ?? null;
}
