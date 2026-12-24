import { type VerificationBiodataChanges } from "@easymatch/shared";
import type { BiodataExportPayload } from "@/lib/profile-biodata-export";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { fetchAuthenticatedBlob } from "@/lib/media";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

export type MediaReviewStatus = "pending" | "approved" | "rejected";

export type VerificationReviewer = {
  id: string;
  name: string | null;
  role: string;
};

export type VerificationQueueItem = {
  profileId: string;
  profileCode: string;
  userId: string;
  fullName: string | null;
  phone: string;
  email?: string | null;
  phonePendingReview?: boolean;
  gender?: string | null;
  isVerified: boolean;
  verifiedOnBehalf: boolean;
  creationMode: "self" | "on_behalf" | "staff_assisted" | null;
  onBehalfRelation: string | null;
  identityDocumentKind?: "nid" | "passport";
  nidVerifiedAt: string | null;
  creatorNidVerifiedAt: string | null;
  pendingPhotoCount: number;
  nidReadyForReview: boolean;
  nidIncomplete?: boolean;
  creatorNidReadyForReview: boolean;
  creatorNidIncomplete?: boolean;
  biodataPending: boolean;
  updatedAt: string;
};

export type PhoneQueueItem = {
  userId: string;
  phone: string | null;
  email: string | null;
  phoneReviewStatus: MediaReviewStatus | null;
  profileId: string | null;
  profileCode: string | null;
  fullName: string | null;
  updatedAt: string;
};

export type VerificationQueueFilters = {
  q?: string;
  creationMode?: string;
  gender?: string;
};

export type VerificationPersonal = {
  fullName: string | null;
  gender: string | null;
  dateOfBirth: string | null;
  maritalStatus: string | null;
  divorceDetails: string | null;
  childrenCount: number | null;
  heightUnit: "cm" | "ft_in";
  heightCm: number | null;
  weightKg: number | null;
  complexion: string | null;
  hasDisability: boolean;
  disabilityInfo: string | null;
  religion: string | null;
  hasBeard: string | null;
  smokingHabit: string | null;
  prayerPractice: string | null;
  hijabPractice: string | null;
  highestDegree: string | null;
  educationMedium: string | null;
  additionalEducationQualifications: string | null;
  institution: string | null;
  educationYear: number | null;
  educationSubject: string | null;
  occupation: string | null;
  company: string | null;
  designation: string | null;
  monthlyIncomeRange: string | null;
  currentCountry: string;
  currentDivision: string | null;
  currentDistrict: string | null;
  currentUpazila: string | null;
  currentCityTown: string | null;
  currentAddressLine: string | null;
  permanentCountry: string | null;
  permanentDivision: string | null;
  permanentDistrict: string | null;
  permanentUpazila: string | null;
  permanentCityTown: string | null;
  permanentAddressLine: string | null;
  permanentSameAsCurrent: boolean;
  biography: string | null;
  hobbies: string[];
  interests: string | null;
  introduction: string | null;
};

export type VerificationMarital = {
  expectedMarriageTimeline: string | null;
  dowryExpectation: string | null;
  weddingCeremonyPreference: string | null;
  expectedParenthoodTimeline: string | null;
  livingArrangements: string | null;
  livingArrangementsOther: string | null;
  expectedKabinAmountMinBdt: number | null;
  expectedKabinAmountMaxBdt: number | null;
};

export type VerificationFamilyInfo = {
  fatherName: string | null;
  fatherIsAlive: string | null;
  fatherEducation: string | null;
  fatherProfession: string | null;
  motherName: string | null;
  motherIsAlive: string | null;
  motherEducation: string | null;
  motherProfession: string | null;
  familyType: string | null;
  familyStatus: string | null;
  familyValues: string | null;
  familyAssets: string | null;
};

export type VerificationSibling = {
  relationship: string | null;
  name: string | null;
  education: string | null;
  profession: string | null;
  maritalStatus: string | null;
  spouseName: string | null;
  spouseEducation: string | null;
  spouseProfession: string | null;
};

export type VerificationRelative = {
  relation: string | null;
  name: string | null;
  education: string | null;
  profession: string | null;
};

export type VerificationPartnerPreference = {
  ageMin: number | null;
  ageMax: number | null;
  heightUnit: "cm" | "ft_in";
  heightMinCm: number | null;
  heightMaxCm: number | null;
  weightMinKg: number | null;
  weightMaxKg: number | null;
  preferredDistricts: string[];
  minimumEducation: string | null;
  preferredProfession: string[];
  beardPreference: string | null;
  prayerPreference: string | null;
  hijabPreference: string | null;
  maritalStatusPref: string[];
  additionalNotes: string | null;
};

export type VerificationSubmission = {
  profileId: string;
  profileCode?: string;
  userId: string;
  createdAt?: string;
  updatedAt?: string;
  phone: string;
  phoneVerifiedAt: string | null;
  phoneReviewStatus?: MediaReviewStatus | null;
  phoneReviewedAt?: string | null;
  phoneReviewedBy?: VerificationReviewer | null;
  email?: string | null;
  identityDocumentKind?: "nid" | "passport";
  isVerified: boolean;
  isPaused?: boolean;
  pausedAt?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: VerificationReviewer | null;
  verifiedOnBehalf: boolean;
  creationMode: "self" | "on_behalf" | "staff_assisted" | null;
  onBehalfRelation: string | null;
  createdByStaffId?: string | null;
  consentNote?: string | null;
  consentedAt?: string | null;
  staffInviteSmsSentAt?: string | null;
  nidVerifiedAt: string | null;
  creatorNidVerifiedAt: string | null;
  profileBiodataReviewStatus: MediaReviewStatus | null;
  profileBiodataReviewedAt: string | null;
  profileBiodataReviewedBy?: VerificationReviewer | null;
  verificationFeedback?: import("@/lib/media").VerificationFeedback | null;
  nidReadyForReview: boolean;
  nidIncomplete?: boolean;
  creatorNidReadyForReview: boolean;
  creatorNidIncomplete?: boolean;
  personal: VerificationPersonal;
  marital: VerificationMarital;
  familyInfo: VerificationFamilyInfo | null;
  siblings: VerificationSibling[];
  paternalRelatives: VerificationRelative[];
  maternalRelatives: VerificationRelative[];
  partnerPreference: VerificationPartnerPreference | null;
  photos: {
    id: string;
    type: "primary" | "gallery";
    mimeType: string;
    fileSize: number;
    sortOrder: number;
    status: MediaReviewStatus;
    createdAt: string;
    reviewedAt?: string | null;
    reviewedBy?: VerificationReviewer | null;
  }[];
  nidDocuments: {
    id: string;
    side: "front" | "back";
    subject: "member" | "creator";
    mimeType: string;
    fileSize: number;
    status: MediaReviewStatus;
    submittedAt: string;
    reviewedAt: string | null;
    reviewedBy?: VerificationReviewer | null;
  }[];
  biodataChanges: VerificationBiodataChanges;
  completionPercent?: number;
  completionMissing?: string[];
};

async function parseResponse<T>(res: Response): Promise<T> {
  const data = (await res.json()) as T & {
    message?: string | string[];
    statusCode?: number;
  };
  if (!res.ok) {
    const message = Array.isArray(data.message)
      ? data.message.join(", ")
      : data.message || "Request failed";
    throw new Error(message);
  }
  return data;
}

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function getVerificationQueue(
  token: string,
  filters: VerificationQueueFilters = {},
) {
  const search = new URLSearchParams();
  if (filters.q?.trim()) search.set("q", filters.q.trim());
  if (filters.creationMode?.trim()) {
    search.set("creationMode", filters.creationMode.trim());
  }
  if (filters.gender?.trim()) search.set("gender", filters.gender.trim());
  const query = search.toString();
  const res = await apiFetch(
    `${getApiBaseUrl()}/verification/queue${query ? `?${query}` : ""}`,
    {
      headers: authHeaders(token),
    },
  );
  return readJsonResponse<VerificationQueueItem[]>(res);
}

export async function getVerificationSubmission(token: string, profileId: string) {
  const res = await apiFetch(`${getApiBaseUrl()}/verification/submissions/${profileId}`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<VerificationSubmission>(res);
}

export async function getPhoneQueue(token: string) {
  const res = await apiFetch(`${getApiBaseUrl()}/verification/phone-queue`, {
    headers: authHeaders(token),
  });
  return readJsonResponse<PhoneQueueItem[]>(res);
}

export async function reviewPhone(
  token: string,
  userId: string,
  decision: "approved" | "rejected",
  officerMessage?: string,
) {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/users/${userId}/phone/review`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        decision,
        ...(decision === "rejected" ? { officerMessage } : {}),
      }),
    },
  );
  return parseResponse<{
    userId: string;
    decision: string;
    phone: string;
    phoneVerifiedAt: string | null;
    phoneReviewStatus: MediaReviewStatus;
  }>(res);
}

export async function reviewPhoto(
  token: string,
  photoId: string,
  decision: "approved" | "rejected",
  officerMessage?: string,
) {
  const res = await fetch(`${getApiBaseUrl()}/verification/photos/${photoId}/review`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({
      decision,
      ...(decision === "rejected" ? { officerMessage } : {}),
    }),
  });
  return parseResponse<{ id: string; status: MediaReviewStatus; profileId: string }>(res);
}

export async function removeOtherPhoto(token: string, photoId: string) {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/photos/${photoId}`,
    {
      method: "DELETE",
      headers: authHeaders(token),
    },
  );
  return parseResponse<{ deleted: boolean; profileId: string }>(res);
}

export async function reviewProfileBiodata(
  token: string,
  profileId: string,
  decision: "approved" | "rejected",
  officerMessage?: string,
) {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/profiles/${profileId}/biodata/review`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify({
        decision,
        ...(decision === "rejected" ? { officerMessage } : {}),
      }),
    },
  );
  return parseResponse<{
    profileId: string;
    decision: string;
    profileBiodataReviewStatus: MediaReviewStatus;
    profileBiodataReviewedAt: string;
    isVerified: boolean;
  }>(res);
}

export type VerificationReviewBatchPayload = {
  photos?: Array<{
    photoId: string;
    decision: "approved" | "rejected";
    officerMessage?: string;
  }>;
  biodata?: {
    decision: "approved" | "rejected";
    officerMessage?: string;
  };
  nid?: Array<{
    subject: "member" | "creator";
    decision: "approved" | "rejected";
    officerMessage?: string;
  }>;
  phone?: {
    decision: "approved" | "rejected";
    officerMessage?: string;
  };
};

export async function reviewVerificationBatch(
  token: string,
  profileId: string,
  payload: VerificationReviewBatchPayload,
) {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/profiles/${profileId}/review-batch`,
    {
      method: "POST",
      headers: authHeaders(token),
      body: JSON.stringify(payload),
    },
  );
  return parseResponse<VerificationSubmission>(res);
}

export async function reviewNid(
  token: string,
  profileId: string,
  decision: "approved" | "rejected",
  subject: "member" | "creator" = "member",
  officerMessage?: string,
) {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/profiles/${profileId}/nid/review?subject=${subject}`,
    {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({
      decision,
      ...(decision === "rejected" ? { officerMessage } : {}),
    }),
  });
  return parseResponse<{
    profileId: string;
    decision: string;
    nidVerifiedAt: string | null;
  }>(res);
}

export async function fetchVerificationBlob(
  token: string,
  path: string,
): Promise<Blob> {
  return fetchAuthenticatedBlob(token, path);
}

export function officerPhotoUrl(
  profileId: string,
  photoId: string,
  variant?: "thumb" | "display" | "original",
) {
  const base = `/verification/profiles/${profileId}/photos/${photoId}/file`;
  if (!variant || variant === "original") return base;
  return `${base}?variant=${variant}`;
}

export async function fetchVerificationAuditBiodata(
  token: string,
  profileId: string,
): Promise<BiodataExportPayload> {
  const res = await fetch(
    `${getApiBaseUrl()}/verification/profiles/${profileId}/biodata-export`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return parseResponse<BiodataExportPayload>(res);
}

export function officerNidUrl(
  profileId: string,
  side: "front" | "back",
  subject: "member" | "creator" = "member",
) {
  return `/verification/profiles/${profileId}/nid/${side}/file?subject=${subject}`;
}

export const OFFICER_ROLES = new Set(["verification_officer", "super_admin"]);

export function isOfficerRole(role: string) {
  return OFFICER_ROLES.has(role);
}
