import { HeightUnit } from '@prisma/client';
import type { VerificationBiodataSnapshot } from '@easymatch/shared';
import {
  approvedBiodataSnapshotForRejectRestore,
  profileScalarsFromApprovedBiodataSnapshot,
} from './verification-biodata-snapshot';

function snapshot(
  overrides: Partial<VerificationBiodataSnapshot> = {},
): VerificationBiodataSnapshot {
  return {
    personal: {
      fullName: 'Approved Name',
      gender: 'male',
      dateOfBirth: '1994-05-01T00:00:00.000Z',
      maritalStatus: 'single',
      divorceDetails: null,
      childrenCount: null,
      heightUnit: 'ft_in',
      heightCm: 170,
      weightKg: 68,
      complexion: 'fair',
      hasDisability: false,
      disabilityInfo: null,
      religion: 'islam',
      hasBeard: null,
      prayerPractice: null,
      hijabPractice: null,
      smokingHabit: null,
      educationMedium: null,
      highestDegree: 'bachelor',
      additionalEducationQualifications: null,
      institution: 'DU',
      educationYear: 2016,
      educationSubject: 'CSE',
      occupation: 'teacher',
      company: 'School',
      designation: 'Lecturer',
      monthlyIncomeRange: null,
      currentCountry: null,
      currentDivision: 'dhaka',
      currentDistrict: 'dhaka',
      currentUpazila: null,
      currentCityTown: null,
      currentAddressLine: null,
      permanentCountry: null,
      permanentDivision: null,
      permanentDistrict: null,
      permanentUpazila: null,
      permanentCityTown: null,
      permanentAddressLine: null,
      permanentSameAsCurrent: true,
      biography: null,
      hobbies: ['reading'],
      interests: null,
      introduction: 'Approved introduction',
    },
    marital: {
      expectedMarriageTimeline: 'within_1_year',
      dowryExpectation: null,
      weddingCeremonyPreference: null,
      expectedParenthoodTimeline: null,
      livingArrangements: null,
      livingArrangementsOther: null,
      expectedKabinAmountMinBdt: null,
      expectedKabinAmountMaxBdt: null,
    },
    familyInfo: null,
    siblings: [],
    paternalRelatives: [],
    maternalRelatives: [],
    partnerPreference: null,
    ...overrides,
  };
}

describe('approved biodata reject restore', () => {
  it('accepts a stored approved snapshot and rejects incomplete json', () => {
    const stored = snapshot();
    expect(approvedBiodataSnapshotForRejectRestore(stored)).toEqual(stored);
    expect(approvedBiodataSnapshotForRejectRestore(null)).toBeNull();
    expect(
      approvedBiodataSnapshotForRejectRestore({ personal: stored.personal }),
    ).toBeNull();
  });

  it('maps the approved snapshot back onto live profile fields', () => {
    const restored = profileScalarsFromApprovedBiodataSnapshot(snapshot());
    expect(restored.occupation).toBe('teacher');
    expect(restored.designation).toBe('Lecturer');
    expect(restored.introduction).toBe('Approved introduction');
    expect(restored.heightUnit).toBe(HeightUnit.ft_in);
    expect(restored.currentCountry).toBe('Bangladesh');
    expect(restored.dateOfBirth).toEqual(new Date('1994-05-01T00:00:00.000Z'));
    expect(restored.hobbies).toEqual(['reading']);
  });
});
