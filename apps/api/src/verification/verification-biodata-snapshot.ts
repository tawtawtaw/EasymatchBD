import { HeightUnit, type Prisma } from '@prisma/client';
import type { VerificationBiodataSnapshot } from '@easymatch/shared';

type ProfileWithBiodataRelations = {
  fullName: string | null;
  gender: string | null;
  dateOfBirth: Date | null;
  maritalStatus: string | null;
  divorceDetails: string | null;
  childrenCount: number | null;
  heightUnit: string | null;
  heightCm: number | null;
  weightKg: number | null;
  complexion: string | null;
  hasDisability: boolean;
  disabilityInfo: string | null;
  religion: string | null;
  hasBeard: string | null;
  prayerPractice: string | null;
  hijabPractice: string | null;
  smokingHabit: string | null;
  educationMedium: string | null;
  highestDegree: string | null;
  additionalEducationQualifications: string | null;
  institution: string | null;
  educationYear: number | null;
  educationSubject: string | null;
  occupation: string | null;
  company: string | null;
  designation: string | null;
  monthlyIncomeRange: string | null;
  currentCountry: string | null;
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
  expectedMarriageTimeline: string | null;
  dowryExpectation: string | null;
  weddingCeremonyPreference: string | null;
  expectedParenthoodTimeline: string | null;
  livingArrangements: string | null;
  livingArrangementsOther: string | null;
  expectedKabinAmountMinBdt: number | null;
  expectedKabinAmountMaxBdt: number | null;
  familyInfo: {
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
  } | null;
  siblings: Array<{
    relationship: string | null;
    name: string | null;
    education: string | null;
    profession: string | null;
    maritalStatus: string | null;
    spouseName: string | null;
    spouseEducation: string | null;
    spouseProfession: string | null;
  }>;
  paternalRelatives: Array<{
    relation: string | null;
    name: string | null;
    education: string | null;
    profession: string | null;
  }>;
  maternalRelatives: Array<{
    relation: string | null;
    name: string | null;
    education: string | null;
    profession: string | null;
  }>;
  partnerPreference: {
    ageMin: number | null;
    ageMax: number | null;
    heightUnit: string | null;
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
  } | null;
};

export function buildVerificationBiodataSnapshotFromProfile(
  profile: ProfileWithBiodataRelations,
): VerificationBiodataSnapshot {
  return {
    personal: {
      fullName: profile.fullName,
      gender: profile.gender,
      dateOfBirth: profile.dateOfBirth?.toISOString() ?? null,
      maritalStatus: profile.maritalStatus,
      divorceDetails: profile.divorceDetails,
      childrenCount: profile.childrenCount,
      heightUnit: profile.heightUnit,
      heightCm: profile.heightCm,
      weightKg: profile.weightKg,
      complexion: profile.complexion,
      hasDisability: profile.hasDisability,
      disabilityInfo: profile.disabilityInfo,
      religion: profile.religion,
      hasBeard: profile.hasBeard,
      prayerPractice: profile.prayerPractice,
      hijabPractice: profile.hijabPractice,
      smokingHabit: profile.smokingHabit,
      educationMedium: profile.educationMedium,
      highestDegree: profile.highestDegree,
      additionalEducationQualifications:
        profile.additionalEducationQualifications,
      institution: profile.institution,
      educationYear: profile.educationYear,
      educationSubject: profile.educationSubject,
      occupation: profile.occupation,
      company: profile.company,
      designation: profile.designation,
      monthlyIncomeRange: profile.monthlyIncomeRange,
      currentCountry: profile.currentCountry,
      currentDivision: profile.currentDivision,
      currentDistrict: profile.currentDistrict,
      currentUpazila: profile.currentUpazila,
      currentCityTown: profile.currentCityTown,
      currentAddressLine: profile.currentAddressLine,
      permanentCountry: profile.permanentCountry,
      permanentDivision: profile.permanentDivision,
      permanentDistrict: profile.permanentDistrict,
      permanentUpazila: profile.permanentUpazila,
      permanentCityTown: profile.permanentCityTown,
      permanentAddressLine: profile.permanentAddressLine,
      permanentSameAsCurrent: profile.permanentSameAsCurrent,
      biography: profile.biography,
      hobbies: profile.hobbies ?? [],
      interests: profile.interests,
      introduction: profile.introduction,
    },
    marital: {
      expectedMarriageTimeline: profile.expectedMarriageTimeline,
      dowryExpectation: profile.dowryExpectation,
      weddingCeremonyPreference: profile.weddingCeremonyPreference,
      expectedParenthoodTimeline: profile.expectedParenthoodTimeline,
      livingArrangements: profile.livingArrangements,
      livingArrangementsOther: profile.livingArrangementsOther,
      expectedKabinAmountMinBdt: profile.expectedKabinAmountMinBdt,
      expectedKabinAmountMaxBdt: profile.expectedKabinAmountMaxBdt,
    },
    familyInfo: profile.familyInfo
      ? {
          fatherName: profile.familyInfo.fatherName,
          fatherIsAlive: profile.familyInfo.fatherIsAlive,
          fatherEducation: profile.familyInfo.fatherEducation,
          fatherProfession: profile.familyInfo.fatherProfession,
          motherName: profile.familyInfo.motherName,
          motherIsAlive: profile.familyInfo.motherIsAlive,
          motherEducation: profile.familyInfo.motherEducation,
          motherProfession: profile.familyInfo.motherProfession,
          familyType: profile.familyInfo.familyType,
          familyStatus: profile.familyInfo.familyStatus,
          familyValues: profile.familyInfo.familyValues,
          familyAssets: profile.familyInfo.familyAssets,
        }
      : null,
    siblings: profile.siblings.map((sibling) => ({
      relationship: sibling.relationship,
      name: sibling.name,
      education: sibling.education,
      profession: sibling.profession,
      maritalStatus: sibling.maritalStatus,
      spouseName: sibling.spouseName,
      spouseEducation: sibling.spouseEducation,
      spouseProfession: sibling.spouseProfession,
    })),
    paternalRelatives: profile.paternalRelatives.map((relative) => ({
      relation: relative.relation,
      name: relative.name,
      education: relative.education,
      profession: relative.profession,
    })),
    maternalRelatives: profile.maternalRelatives.map((relative) => ({
      relation: relative.relation,
      name: relative.name,
      education: relative.education,
      profession: relative.profession,
    })),
    partnerPreference: profile.partnerPreference
      ? {
          ageMin: profile.partnerPreference.ageMin,
          ageMax: profile.partnerPreference.ageMax,
          heightUnit: profile.partnerPreference.heightUnit,
          heightMinCm: profile.partnerPreference.heightMinCm,
          heightMaxCm: profile.partnerPreference.heightMaxCm,
          weightMinKg: profile.partnerPreference.weightMinKg,
          weightMaxKg: profile.partnerPreference.weightMaxKg,
          preferredDistricts: profile.partnerPreference.preferredDistricts ?? [],
          minimumEducation: profile.partnerPreference.minimumEducation,
          preferredProfession:
            profile.partnerPreference.preferredProfession ?? [],
          beardPreference: profile.partnerPreference.beardPreference,
          prayerPreference: profile.partnerPreference.prayerPreference,
          hijabPreference: profile.partnerPreference.hijabPreference,
          maritalStatusPref: profile.partnerPreference.maritalStatusPref ?? [],
          additionalNotes: profile.partnerPreference.additionalNotes,
        }
      : null,
  };
}

export function parseStoredVerificationBiodataSnapshot(
  value: Prisma.JsonValue | null | undefined,
): VerificationBiodataSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as VerificationBiodataSnapshot;
}

/** Approved snapshot that can replace a declined biodata amendment. */
export function approvedBiodataSnapshotForRejectRestore(
  value: Prisma.JsonValue | null | undefined,
): VerificationBiodataSnapshot | null {
  const snapshot = parseStoredVerificationBiodataSnapshot(value);
  if (!snapshot?.personal || !snapshot.marital) return null;
  if (
    !Array.isArray(snapshot.siblings) ||
    !Array.isArray(snapshot.paternalRelatives) ||
    !Array.isArray(snapshot.maternalRelatives)
  ) {
    return null;
  }
  return snapshot;
}

function heightUnitFromSnapshot(value: string | null | undefined): HeightUnit {
  return value === HeightUnit.ft_in ? HeightUnit.ft_in : HeightUnit.cm;
}

function dateFromSnapshot(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function profileScalarsFromApprovedBiodataSnapshot(
  snapshot: VerificationBiodataSnapshot,
): Prisma.ProfileUpdateInput {
  const personal = snapshot.personal;
  const marital = snapshot.marital;
  return {
    fullName: personal.fullName,
    gender: personal.gender,
    dateOfBirth: dateFromSnapshot(personal.dateOfBirth),
    maritalStatus: personal.maritalStatus,
    divorceDetails: personal.divorceDetails,
    childrenCount: personal.childrenCount,
    heightUnit: heightUnitFromSnapshot(personal.heightUnit),
    heightCm: personal.heightCm,
    weightKg: personal.weightKg,
    complexion: personal.complexion,
    hasDisability: personal.hasDisability === true,
    disabilityInfo: personal.disabilityInfo,
    religion: personal.religion,
    hasBeard: personal.hasBeard,
    prayerPractice: personal.prayerPractice,
    hijabPractice: personal.hijabPractice,
    smokingHabit: personal.smokingHabit,
    educationMedium: personal.educationMedium,
    highestDegree: personal.highestDegree,
    additionalEducationQualifications:
      personal.additionalEducationQualifications,
    institution: personal.institution,
    educationYear: personal.educationYear,
    educationSubject: personal.educationSubject,
    occupation: personal.occupation,
    company: personal.company,
    designation: personal.designation,
    monthlyIncomeRange: personal.monthlyIncomeRange,
    currentCountry: personal.currentCountry ?? 'Bangladesh',
    currentDivision: personal.currentDivision,
    currentDistrict: personal.currentDistrict,
    currentUpazila: personal.currentUpazila,
    currentCityTown: personal.currentCityTown,
    currentAddressLine: personal.currentAddressLine,
    permanentCountry: personal.permanentCountry,
    permanentDivision: personal.permanentDivision,
    permanentDistrict: personal.permanentDistrict,
    permanentUpazila: personal.permanentUpazila,
    permanentCityTown: personal.permanentCityTown,
    permanentAddressLine: personal.permanentAddressLine,
    permanentSameAsCurrent: personal.permanentSameAsCurrent === true,
    biography: personal.biography,
    hobbies: personal.hobbies ?? [],
    interests: personal.interests,
    introduction: personal.introduction,
    expectedMarriageTimeline: marital.expectedMarriageTimeline,
    dowryExpectation: marital.dowryExpectation,
    weddingCeremonyPreference: marital.weddingCeremonyPreference,
    expectedParenthoodTimeline: marital.expectedParenthoodTimeline,
    livingArrangements: marital.livingArrangements,
    livingArrangementsOther: marital.livingArrangementsOther,
    expectedKabinAmountMinBdt: marital.expectedKabinAmountMinBdt,
    expectedKabinAmountMaxBdt: marital.expectedKabinAmountMaxBdt,
  };
}

/**
 * Put the last approved biodata back after an officer declines an amendment.
 * The rejected edit must not stay on the live profile.
 */
export async function restoreApprovedBiodataSnapshot(
  tx: Prisma.TransactionClient,
  profileId: string,
  snapshot: VerificationBiodataSnapshot,
) {
  await tx.profile.update({
    where: { id: profileId },
    data: profileScalarsFromApprovedBiodataSnapshot(snapshot),
  });

  if (snapshot.familyInfo) {
    const family = snapshot.familyInfo;
    await tx.familyInfo.upsert({
      where: { profileId },
      create: { profileId, ...family },
      update: family,
    });
  } else {
    await tx.familyInfo.deleteMany({ where: { profileId } });
  }

  await tx.sibling.deleteMany({ where: { profileId } });
  if (snapshot.siblings.length > 0) {
    await tx.sibling.createMany({
      data: snapshot.siblings.map((sibling) => ({
        profileId,
        relationship: sibling.relationship,
        name: sibling.name,
        education: sibling.education,
        profession: sibling.profession,
        maritalStatus: sibling.maritalStatus,
        spouseName: sibling.spouseName,
        spouseEducation: sibling.spouseEducation,
        spouseProfession: sibling.spouseProfession,
      })),
    });
  }

  await tx.paternalRelative.deleteMany({ where: { profileId } });
  if (snapshot.paternalRelatives.length > 0) {
    await tx.paternalRelative.createMany({
      data: snapshot.paternalRelatives.map((relative) => ({
        profileId,
        relation: relative.relation,
        name: relative.name,
        education: relative.education,
        profession: relative.profession,
      })),
    });
  }

  await tx.maternalRelative.deleteMany({ where: { profileId } });
  if (snapshot.maternalRelatives.length > 0) {
    await tx.maternalRelative.createMany({
      data: snapshot.maternalRelatives.map((relative) => ({
        profileId,
        relation: relative.relation,
        name: relative.name,
        education: relative.education,
        profession: relative.profession,
      })),
    });
  }

  if (snapshot.partnerPreference) {
    const preference = snapshot.partnerPreference;
    const partnerData = {
      ageMin: preference.ageMin,
      ageMax: preference.ageMax,
      heightUnit: heightUnitFromSnapshot(preference.heightUnit),
      heightMinCm: preference.heightMinCm,
      heightMaxCm: preference.heightMaxCm,
      weightMinKg: preference.weightMinKg,
      weightMaxKg: preference.weightMaxKg,
      preferredDistricts: preference.preferredDistricts ?? [],
      minimumEducation: preference.minimumEducation,
      preferredProfession: preference.preferredProfession ?? [],
      beardPreference: preference.beardPreference,
      prayerPreference: preference.prayerPreference,
      hijabPreference: preference.hijabPreference,
      maritalStatusPref: preference.maritalStatusPref ?? [],
      additionalNotes: preference.additionalNotes,
    };
    await tx.partnerPreference.upsert({
      where: { profileId },
      create: { profileId, ...partnerData },
      update: partnerData,
    });
  } else {
    await tx.partnerPreference.deleteMany({ where: { profileId } });
  }
}
