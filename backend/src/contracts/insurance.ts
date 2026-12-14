/**
 * Insurance-plan contract (analysis F4 — Tier 2, item 8).
 *
 * Request schemas moved verbatim from middleware/validation.ts; the response
 * schema describes what insuranceController.toResponse sends. This is the
 * domain where the hand-mirrored frontend type had drifted furthest (a
 * `premiumMonthly` the server never sends, benefits and identifiers it does).
 */

import { z } from 'zod';
import { dateOnly, dateString, finiteNumber, optionalSanitizedString, sanitizedString, timestamp } from './common.js';

export const planType = z.enum(['HMO', 'PPO', 'EPO', 'POS', 'HDHP']);

const money = finiteNumber.pipe(z.number().min(0));
const percent = finiteNumber.pipe(z.number().min(0).max(100));

const coverageInput = z.object({
  covered: z.boolean(),
  copay: money.optional(),
  coinsurance: percent.optional(),
  deductibleApplies: z.boolean().optional(),
});

const planCostFields = {
  premium: money.optional(),
  deductibleFamily: money.optional(),
  outOfPocketMaxFamily: money.optional(),
  deductibleMetIndividual: money.optional(),
  deductibleMetFamily: money.optional(),
  oopMetIndividual: money.optional(),
  oopMetFamily: money.optional(),
  copayPrimaryCare: money.optional(),
  copaySpecialist: money.optional(),
  copayUrgentCare: money.optional(),
  copayEmergency: money.optional(),
  coinsuranceRate: percent.optional(),
  isActive: z.boolean().optional(),
  isPrimary: z.boolean().optional(),
};

// ---------------------------------------------------------------- requests --

export const insurancePlanRequests = {
  create: z.object({
    planName: sanitizedString(1, 200),
    insurerName: sanitizedString(1, 200),
    planType,
    planIdNumber: optionalSanitizedString(100),
    memberId: optionalSanitizedString(100),
    groupNumber: optionalSanitizedString(100),
    effectiveDate: dateString,
    terminationDate: dateString.optional(),
    deductible: money,
    outOfPocketMax: money,
    ...planCostFields,
    benefits: z
      .array(
        z.object({
          serviceName: sanitizedString(1, 200),
          serviceCategory: sanitizedString(1, 100),
          inNetworkCoverage: coverageInput,
          outNetworkCoverage: coverageInput.optional(),
          limitations: optionalSanitizedString(500),
          preAuthRequired: z.boolean().optional(),
        })
      )
      .optional(),
  }),

  update: z.object({
    planName: sanitizedString(1, 200).optional(),
    insurerName: sanitizedString(1, 200).optional(),
    planType: planType.optional(),
    planIdNumber: optionalSanitizedString(100),
    memberId: optionalSanitizedString(100),
    groupNumber: optionalSanitizedString(100),
    effectiveDate: dateString.optional(),
    terminationDate: dateString.optional(),
    deductible: money.optional(),
    outOfPocketMax: money.optional(),
    ...planCostFields,
  }),
};

export type CreateInsurancePlan = z.input<typeof insurancePlanRequests.create>;
export type UpdateInsurancePlan = z.input<typeof insurancePlanRequests.update>;

// --------------------------------------------------------------- responses --

const optNum = z.number().optional();

export const benefitCoverage = z.object({
  covered: z.boolean(),
  copay: optNum,
  coinsurance: optNum,
  deductibleApplies: z.boolean(),
});

export const insuranceBenefit = z.object({
  id: z.string(),
  serviceName: z.string(),
  serviceCategory: z.string(),
  inNetworkCoverage: benefitCoverage,
  outNetworkCoverage: benefitCoverage,
  limitations: z.string().optional(),
  preAuthRequired: z.boolean(),
});

export const serviceLimit = z.object({
  service: z.string(),
  limit: z.number(),
  limitType: z.enum(['visits', 'days', 'dollars', 'lifetime']),
  period: z.enum(['per year', 'per admission', 'lifetime', 'per occurrence']),
});

export const insurancePlan = z.object({
  id: z.string(),
  userId: z.string(),
  planName: z.string(),
  insurerName: z.string(),
  planType: z.string(),
  planIdNumber: z.string().optional(),
  memberId: z.string().optional(),
  groupNumber: z.string().optional(),
  effectiveDate: dateOnly,
  terminationDate: dateOnly.optional(),
  premium: optNum,
  deductibleIndividual: z.number(),
  deductibleFamily: z.number(),
  oopMaxIndividual: z.number(),
  oopMaxFamily: z.number(),
  deductibleMetIndividual: optNum,
  deductibleMetFamily: optNum,
  oopMetIndividual: optNum,
  oopMetFamily: optNum,
  copayPrimaryCare: optNum,
  copaySpecialist: optNum,
  copayUrgentCare: optNum,
  copayEmergency: optNum,
  copayTelehealth: optNum,
  copayLabWork: optNum,
  copayXray: optNum,
  copayAdvancedImaging: optNum,
  coinsuranceRate: optNum,
  coinsurancePrimaryCare: optNum,
  coinsuranceSpecialist: optNum,
  coinsuranceUrgentCare: optNum,
  coinsuranceEmergency: optNum,
  coinsuranceTelehealth: optNum,
  coinsuranceLabWork: optNum,
  coinsuranceXray: optNum,
  coinsuranceAdvancedImaging: optNum,
  inpatientHospitalCopay: optNum,
  inpatientHospitalCoinsurance: optNum,
  inpatientMentalHealthCopay: optNum,
  inpatientMentalCoinsurance: optNum,
  maternityCopay: optNum,
  maternityCoinsurance: optNum,
  skilledNursingCopay: optNum,
  skilledNursingCoinsurance: optNum,
  skilledNursingDaysLimit: optNum,
  outpatientSurgeryCopay: optNum,
  outpatientSurgeryCoinsurance: optNum,
  outpatientMentalHealthCopay: optNum,
  outpatientMentalCoinsurance: optNum,
  physicalTherapyCopay: optNum,
  physicalTherapyVisitsLimit: optNum,
  occupationalTherapyCopay: optNum,
  occupationalTherapyVisitsLimit: optNum,
  speechTherapyCopay: optNum,
  speechTherapyVisitsLimit: optNum,
  chiropracticCopay: optNum,
  chiropracticVisitsLimit: optNum,
  acupunctureCopay: optNum,
  acupunctureVisitsLimit: optNum,
  cardiacRehabCopay: optNum,
  cardiacRehabVisitsLimit: optNum,
  pulmonaryRehabCopay: optNum,
  pulmonaryRehabVisitsLimit: optNum,
  rxTier1Copay: optNum,
  rxTier2Copay: optNum,
  rxTier3Copay: optNum,
  rxTier4Copay: optNum,
  rxTier1Coinsurance: optNum,
  rxTier2Coinsurance: optNum,
  rxTier3Coinsurance: optNum,
  rxTier4Coinsurance: optNum,
  rxRetailDaysSupply: optNum,
  rxMailOrderDaysSupply: optNum,
  rxDeductibleIndividual: optNum,
  rxDeductibleFamily: optNum,
  rxOopMaxIndividual: optNum,
  rxOopMaxFamily: optNum,
  ambulanceGroundCopay: optNum,
  ambulanceGroundCoinsurance: optNum,
  ambulanceAirCopay: optNum,
  ambulanceAirCoinsurance: optNum,
  visionExamCopay: optNum,
  visionExamFrequency: z.string().optional(),
  visionLensesAllowance: optNum,
  visionFramesAllowance: optNum,
  visionContactsAllowance: optNum,
  dentalPreventiveCoinsurance: optNum,
  dentalBasicCoinsurance: optNum,
  dentalMajorCoinsurance: optNum,
  dentalAnnualMax: optNum,
  dentalDeductible: optNum,
  dentalOrthodontiaCoinsurance: optNum,
  dentalOrthodontiaLifetimeMax: optNum,
  dmeCopay: optNum,
  dmeCoinsurance: optNum,
  homeHealthVisitCopay: optNum,
  homeHealthVisitCoinsurance: optNum,
  homeHealthVisitLimit: optNum,
  hospiceInpatientCopay: optNum,
  hospiceInpatientCoinsurance: optNum,
  hospiceRespiteCopay: optNum,
  hospiceRespiteCoinsurance: optNum,
  hospiceRespiteDayLimit: optNum,
  preventiveServicesList: z.array(z.string()).optional(),
  exclusionsList: z.array(z.string()).optional(),
  priorAuthRequirements: z.array(z.string()).optional(),
  servicesWithLimits: z.array(serviceLimit).optional(),
  extractedFromSbc: z.boolean(),
  sbcExtractionConfidence: optNum,
  isActive: z.boolean(),
  isPrimary: z.boolean(),
  benefits: z.array(insuranceBenefit),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export type InsurancePlan = z.infer<typeof insurancePlan>;
export type InsuranceBenefit = z.infer<typeof insuranceBenefit>;
export type BenefitCoverage = z.infer<typeof benefitCoverage>;
export type ServiceLimit = z.infer<typeof serviceLimit>;
export type PlanType = z.infer<typeof planType>;
