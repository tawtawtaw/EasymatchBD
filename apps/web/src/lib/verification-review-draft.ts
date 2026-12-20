import type { VerificationReviewBatchPayload } from "@/lib/verification";

export type StagedReviewDecision = {
  decision: "approved" | "rejected";
  officerMessage?: string;
};

export type VerificationReviewDraft = {
  photos: Record<string, StagedReviewDecision>;
  biodata: StagedReviewDecision | null;
  nid: Partial<Record<"member" | "creator", StagedReviewDecision>>;
  phone: StagedReviewDecision | null;
};

export function emptyVerificationReviewDraft(): VerificationReviewDraft {
  return {
    photos: {},
    biodata: null,
    nid: {},
    phone: null,
  };
}

export function stagedDecisionCount(draft: VerificationReviewDraft): number {
  return (
    Object.keys(draft.photos).length +
    (draft.biodata ? 1 : 0) +
    Object.keys(draft.nid).length +
    (draft.phone ? 1 : 0)
  );
}

export function draftHasDecisions(draft: VerificationReviewDraft): boolean {
  return stagedDecisionCount(draft) > 0;
}

function decisionPayload(staged: StagedReviewDecision) {
  return {
    decision: staged.decision,
    ...(staged.decision === "rejected"
      ? { officerMessage: staged.officerMessage }
      : {}),
  };
}

export function draftToBatchPayload(
  draft: VerificationReviewDraft,
): VerificationReviewBatchPayload {
  const photos = Object.entries(draft.photos).map(([photoId, staged]) => ({
    photoId,
    ...decisionPayload(staged),
  }));
  const nid = (["member", "creator"] as const)
    .filter((subject) => draft.nid[subject])
    .map((subject) => ({
      subject,
      ...decisionPayload(draft.nid[subject]!),
    }));

  return {
    ...(photos.length > 0 ? { photos } : {}),
    ...(draft.biodata ? { biodata: decisionPayload(draft.biodata) } : {}),
    ...(nid.length > 0 ? { nid } : {}),
    ...(draft.phone ? { phone: decisionPayload(draft.phone) } : {}),
  };
}
