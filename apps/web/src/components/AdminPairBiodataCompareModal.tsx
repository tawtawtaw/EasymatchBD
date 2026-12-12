"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  formatHeightFromCm,
  isIslamReligion,
  requiresChildrenCountMaritalStatus,
  showHasBeardField,
  showHijabPracticeField,
  showSmokingHabitField,
} from "@easymatch/shared";
import { AuthenticatedBlobImage } from "@/components/AuthenticatedBlobImage";
import {
  BiodataSectionShell,
  biodataThemeForSection,
  type BiodataSectionTheme,
} from "@/components/BiodataFieldRows";
import { AUTH_TOKEN_KEY, type DropdownMap } from "@/lib/api";
import { getAdminMemberProfile } from "@/lib/admin-profiles";
import {
  createFieldOptionResolver,
  formatBiodataFieldValue,
} from "@/lib/biodata-display";
import { formatMemberAddress } from "@/lib/member-address";
import {
  fetchVerificationBlob,
  officerPhotoUrl,
  type VerificationSubmission,
} from "@/lib/verification";

type CompareTarget = {
  profileId: string;
  label: string;
  fallbackName: string;
};

type AdminPairBiodataCompareModalProps = {
  open: boolean;
  memberA: CompareTarget;
  memberB: CompareTarget;
  dropdowns: DropdownMap;
  onClose: () => void;
  onError: (message: string | null) => void;
};

type CompareSectionKind =
  | "personal"
  | "marital"
  | "family"
  | "partner"
  | "contact";

type CompareRow = {
  key: string;
  section: string;
  sectionKind: CompareSectionKind;
  label: string;
  valueA: string;
  valueB: string;
};

const SECTION_THEMES: Record<CompareSectionKind, BiodataSectionTheme> = {
  personal: biodataThemeForSection("personal"),
  marital: biodataThemeForSection("marital"),
  family: biodataThemeForSection("family"),
  partner: biodataThemeForSection("partner"),
  contact: biodataThemeForSection("contact"),
};

const WEB_ROW_THEMES: Record<
  BiodataSectionTheme,
  { border: string; label: string; accent: string }
> = {
  rose: {
    border: "border-rose-200",
    label: "bg-rose-100 text-rose-950",
    accent: "border-l-4 border-l-rose-500",
  },
  emerald: {
    border: "border-emerald-200",
    label: "bg-emerald-100 text-emerald-950",
    accent: "border-l-4 border-l-emerald-500",
  },
  sky: {
    border: "border-sky-200",
    label: "bg-sky-100 text-sky-950",
    accent: "border-l-4 border-l-sky-500",
  },
  amber: {
    border: "border-amber-200",
    label: "bg-amber-100 text-amber-950",
    accent: "border-l-4 border-l-amber-500",
  },
  violet: {
    border: "border-violet-200",
    label: "bg-violet-100 text-violet-950",
    accent: "border-l-4 border-l-violet-500",
  },
  teal: {
    border: "border-teal-200",
    label: "bg-teal-100 text-teal-950",
    accent: "border-l-4 border-l-teal-500",
  },
};

function display(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function primaryPhoto(submission: VerificationSubmission) {
  return (
    submission.photos.find((photo) => photo.type === "primary") ??
    submission.photos[0] ??
    null
  );
}

function formatAddress(
  personal: VerificationSubmission["personal"],
  which: "current" | "permanent",
  fmt: (key: string, value: unknown) => string,
  sameAsCurrentLabel: string,
) {
  if (which === "permanent" && personal.permanentSameAsCurrent) {
    return sameAsCurrentLabel;
  }
  const prefix = which === "current" ? "current" : "permanent";
  return (
    formatMemberAddress(
      {
        country:
          (personal[
            `${prefix}Country` as keyof typeof personal
          ] as string | null) ?? "Bangladesh",
        division:
          (personal[
            `${prefix}Division` as keyof typeof personal
          ] as string | null) ?? "",
        district:
          (personal[
            `${prefix}District` as keyof typeof personal
          ] as string | null) ?? "",
        upazila:
          (personal[
            `${prefix}Upazila` as keyof typeof personal
          ] as string | null) ?? "",
        cityTown:
          (personal[
            `${prefix}CityTown` as keyof typeof personal
          ] as string | null) ?? "",
        addressLine:
          (personal[
            `${prefix}AddressLine` as keyof typeof personal
          ] as string | null) ?? "",
      },
      (district) =>
        fmt(which === "current" ? "currentDistrict" : "permanentDistrict", district),
      (division) =>
        fmt(which === "current" ? "currentDivision" : "permanentDivision", division),
      (upazila) =>
        fmt(which === "current" ? "currentUpazila" : "permanentUpazila", upazila),
    ) || "—"
  );
}

function presentStoredValue(value: string) {
  if (!value.includes("_")) return value;
  return value
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function summarizeList(
  rows: Array<Record<string, unknown>> | null | undefined,
  keys: string[],
  formatValue: (key: string, value: unknown) => string,
) {
  if (!rows?.length) return "—";
  return rows
    .map((row, index) => {
      const parts = keys
        .map((key) => {
          const value = row[key];
          if (value == null || value === "") return null;
          const formatted = formatValue(key, value);
          if (!formatted || formatted === "—") return null;
          return presentStoredValue(formatted);
        })
        .filter(Boolean);
      return `${index + 1}. ${parts.join(" · ") || "—"}`;
    })
    .join("\n");
}

export function AdminPairBiodataCompareModal({
  open,
  memberA,
  memberB,
  dropdowns,
  onClose,
  onError,
}: AdminPairBiodataCompareModalProps) {
  const t = useTranslations("admin.interests.compare");
  const tf = useTranslations("profile.fields");
  const tb = useTranslations("biodataExport");
  const tv = useTranslations("verification");
  const locale = useLocale();
  const [loading, setLoading] = useState(false);
  const [profileA, setProfileA] = useState<VerificationSubmission | null>(null);
  const [profileB, setProfileB] = useState<VerificationSubmission | null>(null);

  useEffect(() => {
    if (!open) return;
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    let cancelled = false;
    setLoading(true);
    onError(null);

    void Promise.all([
      getAdminMemberProfile(token, memberA.profileId),
      getAdminMemberProfile(token, memberB.profileId),
    ])
      .then(([a, b]) => {
        if (cancelled) return;
        setProfileA(a);
        setProfileB(b);
      })
      .catch((err) => {
        if (cancelled) return;
        onError(err instanceof Error ? err.message : t("loadFailed"));
        onClose();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, memberA.profileId, memberB.profileId, onClose, onError, t]);

  const resolveStaticOption = useMemo(
    () => createFieldOptionResolver((relativeKey) => tf(relativeKey as never)),
    [tf],
  );

  function fmt(fieldKey: string, value: unknown) {
    return formatBiodataFieldValue(fieldKey, value, {
      locale,
      dropdowns,
      resolveStaticOption,
      yesLabel: tb("yes"),
      noLabel: tb("no"),
    });
  }

  const rows = useMemo(() => {
    if (!profileA || !profileB) return [] as CompareRow[];

    const personalSection = t("sections.personal");
    const maritalSection = t("sections.marital");
    const familySection = t("sections.family");
    const partnerSection = t("sections.partner");
    const contactSection = t("contactSection");

    const sectionKindFor = (section: string): CompareSectionKind => {
      if (section === maritalSection) return "marital";
      if (section === familySection) return "family";
      if (section === partnerSection) return "partner";
      if (section === contactSection) return "contact";
      return "personal";
    };

    const out: CompareRow[] = [];
    const push = (
      section: string,
      key: string,
      label: string,
      valueA: string,
      valueB: string,
    ) => {
      out.push({
        key,
        section,
        sectionKind: sectionKindFor(section),
        label,
        valueA,
        valueB,
      });
    };

    const pa = profileA.personal;
    const pb = profileB.personal;

    push(
      personalSection,
      "fullName",
      tf("fullName"),
      display(pa.fullName),
      display(pb.fullName),
    );
    push(
      personalSection,
      "gender",
      tf("gender"),
      fmt("gender", pa.gender),
      fmt("gender", pb.gender),
    );
    push(
      personalSection,
      "dob",
      tf("dateOfBirth"),
      fmt("date_of_birth", pa.dateOfBirth),
      fmt("date_of_birth", pb.dateOfBirth),
    );
    push(
      personalSection,
      "marital",
      tf("maritalStatus"),
      fmt("maritalStatus", pa.maritalStatus),
      fmt("maritalStatus", pb.maritalStatus),
    );
    if (pa.maritalStatus === "divorced" || pb.maritalStatus === "divorced") {
      push(
        personalSection,
        "divorce",
        tf("divorceDetails"),
        display(pa.divorceDetails),
        display(pb.divorceDetails),
      );
    }
    if (
      requiresChildrenCountMaritalStatus(pa.maritalStatus) ||
      requiresChildrenCountMaritalStatus(pb.maritalStatus)
    ) {
      push(
        personalSection,
        "children",
        tf("childrenCount"),
        display(pa.childrenCount),
        display(pb.childrenCount),
      );
    }
    push(
      personalSection,
      "height",
      tf("height"),
      formatHeightFromCm(pa.heightCm) ?? "—",
      formatHeightFromCm(pb.heightCm) ?? "—",
    );
    push(
      personalSection,
      "weight",
      tf("weightKg"),
      fmt("weight", pa.weightKg),
      fmt("weight", pb.weightKg),
    );
    push(
      personalSection,
      "complexion",
      tf("complexion"),
      fmt("complexion", pa.complexion),
      fmt("complexion", pb.complexion),
    );
    push(
      personalSection,
      "religion",
      tf("religion"),
      fmt("religion", pa.religion),
      fmt("religion", pb.religion),
    );
    if (isIslamReligion(pa.religion) || isIslamReligion(pb.religion)) {
      push(
        personalSection,
        "prayer",
        tf("prayerPractice"),
        pa.prayerPractice
          ? tf(`prayerPracticeOptions.${pa.prayerPractice}`)
          : "—",
        pb.prayerPractice
          ? tf(`prayerPracticeOptions.${pb.prayerPractice}`)
          : "—",
      );
    }
    if (
      showHasBeardField(pa.religion, pa.gender) ||
      showHasBeardField(pb.religion, pb.gender)
    ) {
      push(
        personalSection,
        "beard",
        tf("hasBeard"),
        pa.hasBeard ? tf(`hasBeardOptions.${pa.hasBeard}`) : "—",
        pb.hasBeard ? tf(`hasBeardOptions.${pb.hasBeard}`) : "—",
      );
    }
    if (showSmokingHabitField(pa.gender) || showSmokingHabitField(pb.gender)) {
      push(
        personalSection,
        "smoking",
        tf("smokingHabit"),
        pa.smokingHabit ? tf(`smokingHabitOptions.${pa.smokingHabit}`) : "—",
        pb.smokingHabit ? tf(`smokingHabitOptions.${pb.smokingHabit}`) : "—",
      );
    }
    if (
      showHijabPracticeField(pa.religion, pa.gender) ||
      showHijabPracticeField(pb.religion, pb.gender)
    ) {
      push(
        personalSection,
        "hijab",
        tf("hijabPractice"),
        pa.hijabPractice ? tf(`hijabPracticeOptions.${pa.hijabPractice}`) : "—",
        pb.hijabPractice ? tf(`hijabPracticeOptions.${pb.hijabPractice}`) : "—",
      );
    }
    push(
      personalSection,
      "disability",
      tf("hasDisability"),
      fmt("hasDisability", pa.hasDisability),
      fmt("hasDisability", pb.hasDisability),
    );
    push(
      personalSection,
      "disabilityInfo",
      tf("disabilityInfo"),
      display(pa.disabilityInfo),
      display(pb.disabilityInfo),
    );
    push(
      personalSection,
      "eduMedium",
      tf("educationMedium"),
      fmt("educationMedium", pa.educationMedium),
      fmt("educationMedium", pb.educationMedium),
    );
    push(
      personalSection,
      "degree",
      tf("highestQualification"),
      fmt("highestDegree", pa.highestDegree),
      fmt("highestDegree", pb.highestDegree),
    );
    push(
      personalSection,
      "institution",
      tf("institution"),
      display(pa.institution),
      display(pb.institution),
    );
    push(
      personalSection,
      "eduYear",
      tf("educationYear"),
      display(pa.educationYear),
      display(pb.educationYear),
    );
    push(
      personalSection,
      "subject",
      tf("subject"),
      fmt("educationSubject", pa.educationSubject),
      fmt("educationSubject", pb.educationSubject),
    );
    push(
      personalSection,
      "occupation",
      tf("occupation"),
      fmt("occupation", pa.occupation),
      fmt("occupation", pb.occupation),
    );
    push(
      personalSection,
      "company",
      tf("company"),
      display(pa.company),
      display(pb.company),
    );
    push(
      personalSection,
      "designation",
      tf("designation"),
      display(pa.designation),
      display(pb.designation),
    );
    push(
      personalSection,
      "income",
      tf("monthlyIncome"),
      fmt("monthlyIncomeRange", pa.monthlyIncomeRange),
      fmt("monthlyIncomeRange", pb.monthlyIncomeRange),
    );
    push(
      personalSection,
      "currentAddress",
      tf("currentAddress"),
      formatAddress(pa, "current", fmt, tv("sameAsCurrent")),
      formatAddress(pb, "current", fmt, tv("sameAsCurrent")),
    );
    push(
      personalSection,
      "permanentAddress",
      tf("permanentAddress"),
      formatAddress(pa, "permanent", fmt, tv("sameAsCurrent")),
      formatAddress(pb, "permanent", fmt, tv("sameAsCurrent")),
    );
    push(
      personalSection,
      "introduction",
      tf("introduction"),
      display(pa.introduction),
      display(pb.introduction),
    );
    push(
      personalSection,
      "biography",
      tf("biography"),
      display(pa.biography),
      display(pb.biography),
    );
    push(
      personalSection,
      "interests",
      tf("interests"),
      display(pa.interests),
      display(pb.interests),
    );

    const ma = profileA.marital;
    const mb = profileB.marital;
    push(
      maritalSection,
      "marriageTimeline",
      tf("expectedMarriageTimeline"),
      fmt("expectedMarriageTimeline", ma?.expectedMarriageTimeline),
      fmt("expectedMarriageTimeline", mb?.expectedMarriageTimeline),
    );
    push(
      maritalSection,
      "dowry",
      tf("dowryExpectation"),
      fmt("dowryExpectation", ma?.dowryExpectation),
      fmt("dowryExpectation", mb?.dowryExpectation),
    );
    push(
      maritalSection,
      "wedding",
      tf("weddingCeremonyPreference"),
      fmt("weddingCeremonyPreference", ma?.weddingCeremonyPreference),
      fmt("weddingCeremonyPreference", mb?.weddingCeremonyPreference),
    );
    push(
      maritalSection,
      "parenthood",
      tf("expectedParenthoodTimeline"),
      fmt("expectedParenthoodTimeline", ma?.expectedParenthoodTimeline),
      fmt("expectedParenthoodTimeline", mb?.expectedParenthoodTimeline),
    );
    push(
      maritalSection,
      "living",
      tf("livingArrangements"),
      fmt("livingArrangements", ma?.livingArrangements),
      fmt("livingArrangements", mb?.livingArrangements),
    );

    const fa = profileA.familyInfo;
    const fb = profileB.familyInfo;
    push(
      familySection,
      "fatherName",
      t("fatherName"),
      display(fa?.fatherName),
      display(fb?.fatherName),
    );
    push(
      familySection,
      "fatherProfession",
      t("fatherProfession"),
      fmt("fatherProfession", fa?.fatherProfession),
      fmt("fatherProfession", fb?.fatherProfession),
    );
    push(
      familySection,
      "motherName",
      t("motherName"),
      display(fa?.motherName),
      display(fb?.motherName),
    );
    push(
      familySection,
      "motherProfession",
      t("motherProfession"),
      fmt("motherProfession", fa?.motherProfession),
      fmt("motherProfession", fb?.motherProfession),
    );
    push(
      familySection,
      "familyType",
      tf("familyType"),
      fmt("familyType", fa?.familyType),
      fmt("familyType", fb?.familyType),
    );
    push(
      familySection,
      "familyStatus",
      tf("familyStatus"),
      fmt("familyStatus", fa?.familyStatus),
      fmt("familyStatus", fb?.familyStatus),
    );
    push(
      familySection,
      "siblings",
      t("siblings"),
      summarizeList(
        profileA.siblings as unknown as Array<Record<string, unknown>>,
        ["relationship", "name", "profession", "maritalStatus"],
        fmt,
      ),
      summarizeList(
        profileB.siblings as unknown as Array<Record<string, unknown>>,
        ["relationship", "name", "profession", "maritalStatus"],
        fmt,
      ),
    );

    const ppa = profileA.partnerPreference;
    const ppb = profileB.partnerPreference;
    push(
      partnerSection,
      "ageMin",
      tf("ageMin"),
      display(ppa?.ageMin),
      display(ppb?.ageMin),
    );
    push(
      partnerSection,
      "ageMax",
      tf("ageMax"),
      display(ppa?.ageMax),
      display(ppb?.ageMax),
    );
    push(
      partnerSection,
      "heightMin",
      tf("heightMin"),
      formatHeightFromCm(ppa?.heightMinCm) ?? "—",
      formatHeightFromCm(ppb?.heightMinCm) ?? "—",
    );
    push(
      partnerSection,
      "heightMax",
      tf("heightMax"),
      formatHeightFromCm(ppa?.heightMaxCm) ?? "—",
      formatHeightFromCm(ppb?.heightMaxCm) ?? "—",
    );
    push(
      partnerSection,
      "eduPref",
      tf("minimumEducation"),
      fmt("highestDegree", ppa?.minimumEducation),
      fmt("highestDegree", ppb?.minimumEducation),
    );
    push(
      partnerSection,
      "professionPref",
      tf("preferredProfession"),
      fmt("preferredProfession", ppa?.preferredProfession),
      fmt("preferredProfession", ppb?.preferredProfession),
    );
    push(
      partnerSection,
      "notes",
      tf("additionalNotes"),
      display(ppa?.additionalNotes),
      display(ppb?.additionalNotes),
    );

    push(
      contactSection,
      "phone",
      t("loginPhone"),
      display(profileA.phone),
      display(profileB.phone),
    );
    push(
      contactSection,
      "email",
      t("loginEmail"),
      display(profileA.email),
      display(profileB.email),
    );
    push(
      contactSection,
      "profileCode",
      t("profileCode"),
      display(profileA.profileCode),
      display(profileB.profileCode),
    );

    return out;
  }, [profileA, profileB, dropdowns, locale, resolveStaticOption, t, tb, tf, tv]);

  if (!open) return null;

  const token = localStorage.getItem(AUTH_TOKEN_KEY) ?? "";
  const photoA = profileA ? primaryPhoto(profileA) : null;
  const photoB = profileB ? primaryPhoto(profileB) : null;
  const nameA = profileA?.personal.fullName?.trim() || memberA.fallbackName;
  const nameB = profileB?.personal.fullName?.trim() || memberB.fallbackName;

  const sectionOrder = [
    ...new Map(rows.map((row) => [row.section, row.sectionKind])).entries(),
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-zinc-950/50 p-2 sm:p-4">
      <div className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <div>
            <h2 className="text-lg font-bold text-zinc-900">{t("title")}</h2>
            <p className="text-sm text-zinc-600">{t("hint")}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
          >
            {t("close")}
          </button>
        </div>

        {loading || !profileA || !profileB ? (
          <p className="p-6 text-sm text-zinc-600">{t("loading")}</p>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto bg-zinc-50/80">
            <div className="sticky top-0 z-10 border-b border-zinc-200 bg-white/95 px-4 py-4 backdrop-blur">
              <div className="grid gap-4 sm:grid-cols-2">
                {(
                  [
                    {
                      label: memberA.label,
                      name: nameA,
                      photo: photoA,
                      profile: profileA,
                    },
                    {
                      label: memberB.label,
                      name: nameB,
                      photo: photoB,
                      profile: profileB,
                    },
                  ] as const
                ).map((side) => (
                  <div
                    key={side.label}
                    className="flex items-center gap-3 rounded-xl border border-rose-200 bg-gradient-to-r from-rose-50 to-white p-3 shadow-sm"
                  >
                    {side.photo && side.photo.mimeType.startsWith("image/") ? (
                      <AuthenticatedBlobImage
                        token={token}
                        path={officerPhotoUrl(
                          side.profile.profileId,
                          side.photo.id,
                          "display",
                        )}
                        alt={side.name}
                        fetchBlob={fetchVerificationBlob}
                        className="h-24 w-24 shrink-0 rounded-lg border border-rose-200 object-cover shadow-sm"
                      />
                    ) : (
                      <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-zinc-50 text-[10px] text-zinc-500">
                        {t("noPhoto")}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-rose-800">
                        {side.label}
                      </p>
                      <p className="truncate text-lg font-bold text-zinc-900">
                        {side.name}
                      </p>
                      {side.profile.profileCode ? (
                        <p className="text-xs font-medium text-zinc-600">
                          ID: {side.profile.profileCode}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-5 px-4 py-5">
              {sectionOrder.map(([section, sectionKind]) => {
                const theme = SECTION_THEMES[sectionKind];
                const palette = WEB_ROW_THEMES[theme];
                const sectionRows = rows.filter((row) => row.section === section);
                return (
                  <BiodataSectionShell key={section} title={section} theme={theme}>
                    <div className="flex flex-col gap-2.5">
                      <div className="grid grid-cols-[minmax(7rem,0.9fr)_1fr_1fr] gap-2 px-1 text-[10px] font-bold uppercase tracking-wide text-zinc-500 sm:grid-cols-[minmax(9rem,0.85fr)_1fr_1fr]">
                        <span>{t("attribute")}</span>
                        <span>{memberA.label}</span>
                        <span>{memberB.label}</span>
                      </div>
                      {sectionRows.map((row) => {
                        const differ =
                          row.valueA.trim() !== row.valueB.trim() &&
                          !(row.valueA === "—" && row.valueB === "—");
                        return (
                          <div
                            key={row.key}
                            className={`grid grid-cols-[minmax(7rem,0.9fr)_1fr_1fr] overflow-hidden rounded-lg border bg-white shadow-sm sm:grid-cols-[minmax(9rem,0.85fr)_1fr_1fr] ${palette.border} ${palette.accent} ${
                              differ ? "ring-1 ring-amber-300" : ""
                            }`}
                          >
                            <div
                              className={`border-r px-3 py-2.5 text-sm font-semibold sm:px-4 ${palette.border} ${palette.label}`}
                            >
                              {row.label}
                            </div>
                            <div className="min-w-0 whitespace-pre-wrap break-words border-r border-zinc-100 px-3 py-2.5 text-sm leading-relaxed text-zinc-900 sm:px-4">
                              {row.valueA}
                            </div>
                            <div className="min-w-0 whitespace-pre-wrap break-words px-3 py-2.5 text-sm leading-relaxed text-zinc-900 sm:px-4">
                              {row.valueB}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </BiodataSectionShell>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
