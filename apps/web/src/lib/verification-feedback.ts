import type {
  VerificationAlertType,
  VerificationFeedback,
  VerificationSummaryItem,
} from "@/lib/media";

export type NidAlertSubject = "member" | "creator";

const SUMMARY_ALERT_TYPES: Record<
  string,
  VerificationAlertType[]
> = {
  biodata: ["biodata_rejected"],
  nid: ["nid_rejected"],
  creatorNid: ["nid_rejected"],
  memberNid: ["nid_rejected"],
  foreignPhone: ["phone_rejected"],
  photoPrimary: ["photo_rejected_primary"],
  photoGallery: ["photo_rejected_gallery"],
};

export function nidSubjectFromContextKey(
  contextKey: string | null | undefined,
): NidAlertSubject | null {
  if (!contextKey) return null;
  if (contextKey.endsWith(":creator")) return "creator";
  if (contextKey.endsWith(":member")) return "member";
  return null;
}

export function nidSubjectForSummaryLabel(
  labelKey: string,
): NidAlertSubject | null {
  if (labelKey === "creatorNid") return "creator";
  if (labelKey === "memberNid" || labelKey === "nid") return "member";
  return null;
}

export function isOnBehalfFeedback(
  feedback: Pick<VerificationFeedback, "creationMode" | "summary" | "alerts">,
) {
  if (feedback.creationMode === "on_behalf") return true;
  return (
    feedback.summary.some(
      (item) => item.labelKey === "creatorNid" || item.labelKey === "memberNid",
    ) ||
    feedback.alerts.some(
      (alert) => nidSubjectFromContextKey(alert.contextKey) === "creator",
    )
  );
}

export function verificationAlertLabelKey(
  alert: {
    alertType: VerificationAlertType | string;
    contextKey?: string | null;
  },
  onBehalf = false,
) {
  if (alert.alertType !== "nid_approved" && alert.alertType !== "nid_rejected") {
    return alert.alertType;
  }
  const subject = nidSubjectFromContextKey(alert.contextKey);
  if (subject === "creator") return `${alert.alertType}_creator`;
  if (subject === "member" && onBehalf) return `${alert.alertType}_member`;
  return alert.alertType;
}

function nidAlertMatchesSubject(
  contextKey: string | null | undefined,
  subject: NidAlertSubject,
) {
  const parsed = nidSubjectFromContextKey(contextKey);
  if (!parsed) return true;
  return parsed === subject;
}

export function rejectionMessageForSummaryItem(
  alerts: VerificationFeedback["alerts"],
  item: VerificationSummaryItem,
): string | null {
  if (item.status !== "rejected") return null;

  const types = SUMMARY_ALERT_TYPES[item.labelKey] ?? [];
  const nidSubject = nidSubjectForSummaryLabel(item.labelKey);
  const match = alerts.find((alert) => {
    if (!types.includes(alert.alertType) || !alert.officerMessage?.trim()) {
      return false;
    }
    if (item.photoId && alert.contextKey) {
      return alert.contextKey === item.photoId;
    }
    if (nidSubject) {
      return nidAlertMatchesSubject(alert.contextKey, nidSubject);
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
  options?: { nidSubject?: NidAlertSubject },
) {
  if (!feedback?.alerts?.length) return null;
  const types = SUMMARY_ALERT_TYPES[labelKey] ?? [];
  const nidSubject =
    options?.nidSubject ?? nidSubjectForSummaryLabel(String(labelKey));
  const match = feedback.alerts.find((alert) => {
    if (!types.includes(alert.alertType) || !alert.officerMessage?.trim()) {
      return false;
    }
    if (nidSubject) {
      return nidAlertMatchesSubject(alert.contextKey, nidSubject);
    }
    return true;
  });
  return match?.officerMessage?.trim() ?? null;
}

/** Photo and NID are uploaded, but the member has not submitted the package yet. */
export function packageAwaitingFirstSubmit(
  summary: VerificationSummaryItem[],
): boolean {
  if (summary.some((item) => item.needsAction)) return false;
  const biodata = summary.find((item) => item.category === "biodata");
  if (biodata?.status !== "not_submitted") return false;

  const photo = summary.find((item) => item.labelKey === "photoPrimary");
  if (photo?.status !== "saved" && photo?.status !== "approved") return false;

  const requiredNid = summary.find(
    (item) => item.labelKey === "nid" || item.labelKey === "creatorNid",
  );
  if (requiredNid?.status !== "saved" && requiredNid?.status !== "approved") {
    return false;
  }

  const phone = summary.find((item) => item.labelKey === "foreignPhone");
  if (
    phone &&
    phone.status !== "saved" &&
    phone.status !== "approved" &&
    phone.status !== "pending"
  ) {
    return false;
  }

  return true;
}

export function verificationPackageSubmitted(
  summary: VerificationSummaryItem[],
): boolean {
  const biodata = summary.find((item) => item.category === "biodata");
  return (
    biodata?.status === "pending" ||
    biodata?.status === "approved" ||
    biodata?.status === "rejected"
  );
}
