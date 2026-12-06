import { dedupeRequest } from "@/lib/api";
import { getApiBaseUrl } from "@/lib/api-base-url";
import { apiFetch, readJsonResponse } from "@/lib/parse-response";

function apiUrl() {
  return getApiBaseUrl();
}

const EXPORT_DEDUPE_TTL_MS = 30_000;

export type BiodataAuditVerificationMeta = {
  phone: string;
  phoneVerifiedAt: string | null;
  nidVerifiedAt: string | null;
  creatorNidVerifiedAt: string | null;
  profileBiodataReviewStatus: string | null;
  profileBiodataReviewedAt: string | null;
  isVerified: boolean;
  verifiedOnBehalf: boolean;
  creationMode: string | null;
  onBehalfRelation: string | null;
  nidDocuments: {
    subject: string;
    side: string;
    status: string;
    reviewedAt: string | null;
  }[];
};

export type BiodataExportPayload = {
  profileId?: string;
  profileCode: string;
  privacyLevel: number;
  generatedAt: string;
  auditRecord?: boolean;
  personal: Record<string, unknown>;
  marital: Record<string, unknown> | null;
  family: Record<string, unknown> | null;
  siblings: Record<string, unknown>[] | null;
  paternalRelatives: Record<string, unknown>[] | null;
  maternalRelatives: Record<string, unknown>[] | null;
  partner: Record<string, unknown> | null;
  media: {
    primaryPhotoId: string | null;
    galleryPhotoIds: string[];
    isVerified: boolean;
    verifiedOnBehalf?: boolean;
    memberNidVerified?: boolean;
    phone: string | null;
  };
  hiddenFieldCount: number;
  verification?: BiodataAuditVerificationMeta;
};

export async function fetchBiodataExport(
  token: string,
  level: number,
): Promise<BiodataExportPayload> {
  return dedupeRequest(
    `biodata-export:${token}:${level}`,
    async () => {
      const res = await apiFetch(
        `${apiUrl()}/profiles/me/biodata-export?level=${level}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      return readJsonResponse<BiodataExportPayload>(res);
    },
    EXPORT_DEDUPE_TTL_MS,
  );
}
