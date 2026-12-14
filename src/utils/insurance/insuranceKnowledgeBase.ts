import type { InsurancePlan, InsuranceBenefit, InsuranceCost, CoverageDetails, NetworkInfo, InsuranceLimitation } from '../../types';
import type { ExtractedInsuranceData, ExtractedBenefit, ExtractedCost, ExtractedCoverage, NetworkInformation, LimitationInformation } from '../documents/documentParser';
import { todayDateOnly } from '../format';

// Normalized insurance data structures
export interface NormalizedInsurancePlan {
  id: string;
  planName: string;
  insurerName: string;
  planType: 'HMO' | 'PPO' | 'EPO' | 'POS' | 'HDHP' | 'Other';
  effectiveDate: string;
  /** Absent for a plan entered by hand rather than extracted from a document. */
  sourceDocument?: string;
  extractionConfidence?: number;
  normalizedBenefits: NormalizedBenefit[];
  normalizedCosts: NormalizedCost[];
  networkInfo: NormalizedNetwork;
  limitations: NormalizedLimitation[];
  keyMetrics: PlanMetrics;
  tags: string[];
  lastUpdated: string;
}

export interface NormalizedBenefit {
  id: string;
  serviceCode: string; // Standardized service identifier
  serviceName: string;
  category: BenefitCategory;
  subcategory?: string;
  inNetworkCoverage: NormalizedCoverage;
  outOfNetworkCoverage?: NormalizedCoverage;
  requirements: ServiceRequirement[];
  limitations: ServiceLimitation[];
  relatedServices: string[]; // Related service codes
  cptCodes?: string[]; // Medical procedure codes
  confidence: number;
  rawData: InsuranceBenefit | ExtractedBenefit; // Original extracted data
}

export interface NormalizedCoverage {
  covered: boolean;
  costStructure: CostStructure;
  deductibleApplies: boolean;
  coveragePercentage: number;
  annualLimit?: number;
  visitLimit?: number;
  notes?: string;
}

export interface CostStructure {
  type: 'copay' | 'coinsurance' | 'deductible' | 'flat_rate' | 'not_covered';
  amount?: number; // For copays and flat rates
  percentage?: number; // For coinsurance
  tier?: number; // For tiered structures (e.g., prescription drugs)
}

export interface NormalizedCost {
  id: string;
  costType: 'premium' | 'deductible' | 'out_of_pocket_max' | 'copay' | 'coinsurance';
  category: 'individual' | 'family' | 'in_network' | 'out_of_network';
  amount: number;
  frequency: 'monthly' | 'annual' | 'per_visit' | 'per_service';
  appliesTo: string[];
  tier?: number;
  confidence: number;
}

export interface NormalizedNetwork {
  networkName?: string;
  networkType: 'narrow' | 'standard' | 'broad' | 'national';
  providerCount?: number;
  geographicCoverage: string[];
  specialtyAccess: SpecialtyAccess[];
  pharmacyNetwork?: string;
}

export interface SpecialtyAccess {
  specialty: string;
  availability: 'excellent' | 'good' | 'limited' | 'poor';
  averageWaitTime?: number; // in days
  requiresReferral: boolean;
}

export interface ServiceRequirement {
  type: 'prior_authorization' | 'referral' | 'step_therapy' | 'quantity_limit';
  description: string;
  exceptions?: string[];
}

export interface ServiceLimitation {
  type: 'annual' | 'lifetime' | 'per_visit' | 'per_service' | 'age_based';
  value?: number;
  description: string;
  exceptions?: string[];
}

export interface NormalizedLimitation {
  id: string;
  serviceCode: string;
  limitationType: 'annual' | 'lifetime' | 'per_visit' | 'per_service';
  limitValue?: number;
  description: string;
  exceptions: string[];
}

export interface PlanMetrics {
  overallCostRating: number; // 1-10 scale
  coverageComprehensiveness: number; // 1-10 scale
  networkQuality: number; // 1-10 scale
  userFriendliness: number; // 1-10 scale
  estimatedAnnualCost: {
    lowUsage: number;
    mediumUsage: number;
    highUsage: number;
  };
  topBenefits: string[];
  potentialGaps: string[];
}

// Standardized benefit categories
export type BenefitCategory = 
  | 'primary_care'
  | 'specialist_care'
  | 'emergency_care'
  | 'urgent_care'
  | 'preventive_care'
  | 'diagnostic_imaging'
  | 'laboratory_tests'
  | 'prescription_drugs'
  | 'mental_health'
  | 'maternity'
  | 'surgery'
  | 'hospital_stay'
  | 'rehabilitation'
  | 'durable_medical_equipment'
  | 'home_health'
  | 'skilled_nursing'
  | 'vision'
  | 'dental'
  | 'alternative_medicine';

// Service code mappings for standardization
const SERVICE_CODE_MAPPINGS: Record<string, { code: string; category: BenefitCategory; subcategory?: string }> = {
  // Primary Care
  'primary care visit': { code: 'PC001', category: 'primary_care', subcategory: 'office_visit' },
  'family doctor': { code: 'PC001', category: 'primary_care', subcategory: 'office_visit' },
  'pcp visit': { code: 'PC001', category: 'primary_care', subcategory: 'office_visit' },
  'annual physical': { code: 'PC002', category: 'primary_care', subcategory: 'wellness_exam' },
  'wellness visit': { code: 'PC002', category: 'primary_care', subcategory: 'wellness_exam' },
  
  // Specialist Care
  'specialist visit': { code: 'SP001', category: 'specialist_care', subcategory: 'consultation' },
  'specialist consultation': { code: 'SP001', category: 'specialist_care', subcategory: 'consultation' },
  'cardiology': { code: 'SP002', category: 'specialist_care', subcategory: 'cardiology' },
  'endocrinology': { code: 'SP003', category: 'specialist_care', subcategory: 'endocrinology' },
  'dermatology': { code: 'SP004', category: 'specialist_care', subcategory: 'dermatology' },
  'orthopedics': { code: 'SP005', category: 'specialist_care', subcategory: 'orthopedics' },
  
  // Emergency Care
  'emergency room': { code: 'EM001', category: 'emergency_care', subcategory: 'er_visit' },
  'er visit': { code: 'EM001', category: 'emergency_care', subcategory: 'er_visit' },
  'emergency care': { code: 'EM001', category: 'emergency_care', subcategory: 'er_visit' },
  'ambulance': { code: 'EM002', category: 'emergency_care', subcategory: 'transport' },
  
  // Urgent Care
  'urgent care': { code: 'UC001', category: 'urgent_care', subcategory: 'clinic_visit' },
  'walk-in clinic': { code: 'UC001', category: 'urgent_care', subcategory: 'clinic_visit' },
  
  // Preventive Care
  'preventive care': { code: 'PR001', category: 'preventive_care', subcategory: 'general' },
  'mammogram': { code: 'PR002', category: 'preventive_care', subcategory: 'cancer_screening' },
  'colonoscopy': { code: 'PR003', category: 'preventive_care', subcategory: 'cancer_screening' },
  'pap smear': { code: 'PR004', category: 'preventive_care', subcategory: 'cancer_screening' },
  'immunizations': { code: 'PR005', category: 'preventive_care', subcategory: 'vaccinations' },
  
  // Diagnostic Imaging
  'x-ray': { code: 'DI001', category: 'diagnostic_imaging', subcategory: 'basic_imaging' },
  'mri': { code: 'DI002', category: 'diagnostic_imaging', subcategory: 'advanced_imaging' },
  'ct scan': { code: 'DI003', category: 'diagnostic_imaging', subcategory: 'advanced_imaging' },
  'ultrasound': { code: 'DI004', category: 'diagnostic_imaging', subcategory: 'basic_imaging' },
  'pet scan': { code: 'DI005', category: 'diagnostic_imaging', subcategory: 'advanced_imaging' },
  
  // Laboratory Tests
  'lab tests': { code: 'LB001', category: 'laboratory_tests', subcategory: 'routine' },
  'blood work': { code: 'LB001', category: 'laboratory_tests', subcategory: 'routine' },
  'blood tests': { code: 'LB001', category: 'laboratory_tests', subcategory: 'routine' },
  'diagnostic tests': { code: 'LB002', category: 'laboratory_tests', subcategory: 'specialized' },
  
  // Prescription Drugs
  'generic drugs': { code: 'RX001', category: 'prescription_drugs', subcategory: 'tier_1' },
  'brand name drugs': { code: 'RX002', category: 'prescription_drugs', subcategory: 'tier_2' },
  'specialty drugs': { code: 'RX003', category: 'prescription_drugs', subcategory: 'tier_3' },
  'prescription drugs': { code: 'RX000', category: 'prescription_drugs', subcategory: 'general' },
  
  // Mental Health
  'mental health': { code: 'MH001', category: 'mental_health', subcategory: 'therapy' },
  'behavioral health': { code: 'MH001', category: 'mental_health', subcategory: 'therapy' },
  'therapy': { code: 'MH001', category: 'mental_health', subcategory: 'therapy' },
  'psychiatry': { code: 'MH002', category: 'mental_health', subcategory: 'psychiatric_care' },
  
  // Surgery
  'surgery': { code: 'SG001', category: 'surgery', subcategory: 'general' },
  'outpatient surgery': { code: 'SG002', category: 'surgery', subcategory: 'outpatient' },
  'inpatient surgery': { code: 'SG003', category: 'surgery', subcategory: 'inpatient' },
  
  // Hospital Stay
  'hospital stay': { code: 'HS001', category: 'hospital_stay', subcategory: 'inpatient' },
  'inpatient care': { code: 'HS001', category: 'hospital_stay', subcategory: 'inpatient' },
  'hospitalization': { code: 'HS001', category: 'hospital_stay', subcategory: 'inpatient' },
  
  // Maternity
  'maternity': { code: 'MT001', category: 'maternity', subcategory: 'general' },
  'pregnancy': { code: 'MT001', category: 'maternity', subcategory: 'general' },
  'prenatal care': { code: 'MT002', category: 'maternity', subcategory: 'prenatal' },
  'delivery': { code: 'MT003', category: 'maternity', subcategory: 'delivery' }
};

// Insurance Knowledge Base Class
export class InsuranceKnowledgeBase {
  private plans: Map<string, NormalizedInsurancePlan> = new Map();
  private serviceIndex: Map<string, string[]> = new Map(); // service code -> plan IDs
  private costIndex: Map<string, string[]> = new Map(); // cost type -> plan IDs
  private networkIndex: Map<string, string[]> = new Map(); // network name -> plan IDs

  // Add a plan to the knowledge base
  addPlan(plan: InsurancePlan): NormalizedInsurancePlan {
    const normalizedPlan = this.normalizePlan(plan);
    this.plans.set(normalizedPlan.id, normalizedPlan);
    this.updateIndexes(normalizedPlan);
    return normalizedPlan;
  }

  // Add plan from extracted data
  addPlanFromExtractedData(extractedData: ExtractedInsuranceData, sourceFile: string): NormalizedInsurancePlan {
    const normalizedPlan = this.normalizeExtractedData(extractedData, sourceFile);
    this.plans.set(normalizedPlan.id, normalizedPlan);
    this.updateIndexes(normalizedPlan);
    return normalizedPlan;
  }

  // Get plan by ID
  getPlan(planId: string): NormalizedInsurancePlan | undefined {
    return this.plans.get(planId);
  }

  // Get all plans
  getAllPlans(): NormalizedInsurancePlan[] {
    return Array.from(this.plans.values());
  }

  // Search plans by criteria
  searchPlans(criteria: PlanSearchCriteria): PlanSearchResult[] {
    const results: PlanSearchResult[] = [];
    
    for (const plan of this.plans.values()) {
      const score = this.calculatePlanScore(plan, criteria);
      if (score > 0) {
        results.push({
          plan,
          score,
          matchedCriteria: this.getMatchedCriteria(plan, criteria),
          estimatedCosts: this.calculateEstimatedCosts(plan, criteria.expectedUsage)
        });
      }
    }

    return results.sort((a, b) => b.score - a.score);
  }

  // Compare plans
  comparePlans(planIds: string[]): PlanComparison {
    const plans = planIds.map(id => this.plans.get(id)).filter(Boolean) as NormalizedInsurancePlan[];
    
    return {
      plans,
      comparisonMatrix: this.generateComparisonMatrix(plans),
      recommendations: this.generateRecommendations(plans),
      costAnalysis: this.generateCostAnalysis(plans)
    };
  }

  // Get coverage for specific service
  getServiceCoverage(serviceCode: string): ServiceCoverageComparison[] {
    const planIds = this.serviceIndex.get(serviceCode) || [];
    const coverageData: ServiceCoverageComparison[] = [];

    for (const planId of planIds) {
      const plan = this.plans.get(planId);
      if (plan) {
        const benefit = plan.normalizedBenefits.find(b => b.serviceCode === serviceCode);
        if (benefit) {
          coverageData.push({
            planId: plan.id,
            planName: plan.planName,
            coverage: benefit.inNetworkCoverage,
            requirements: benefit.requirements,
            limitations: benefit.limitations
          });
        }
      }
    }

    return coverageData.sort((a, b) => b.coverage.coveragePercentage - a.coverage.coveragePercentage);
  }

  // Normalize a standard InsurancePlan
  private normalizePlan(plan: InsurancePlan): NormalizedInsurancePlan {
    return {
      id: plan.id,
      planName: plan.planName,
      insurerName: plan.insurerName,
      planType: plan.planType,
      effectiveDate: plan.effectiveDate,
      sourceDocument: plan.sourceFile,
      extractionConfidence: plan.extractionConfidence,
      normalizedBenefits: this.normalizeBenefits(plan.benefits),
      normalizedCosts: this.normalizeCosts(plan.costs),
      networkInfo: this.normalizeNetwork(plan.network),
      limitations: this.normalizeLimitations(plan.limitations),
      keyMetrics: this.calculatePlanMetrics(plan),
      tags: this.generateTags(plan),
      lastUpdated: new Date().toISOString()
    };
  }

  // Normalize extracted data
  private normalizeExtractedData(data: ExtractedInsuranceData, sourceFile: string): NormalizedInsurancePlan {
    const planId = crypto.randomUUID();
    
    return {
      id: planId,
      planName: data.planInformation?.planName || 'Extracted Plan',
      insurerName: data.planInformation?.insurerName || 'Unknown Insurer',
      planType: this.mapPlanType(data.planInformation?.planType),
      effectiveDate: data.planInformation?.effectiveDate || todayDateOnly(),
      sourceDocument: sourceFile,
      extractionConfidence: 0.8,
      normalizedBenefits: this.normalizeBenefits(data.benefits || []),
      normalizedCosts: this.normalizeCosts(data.costs || []),
      networkInfo: data.network ? this.normalizeNetwork(data.network) : {
        networkType: 'standard' as const,
        geographicCoverage: ['Unknown'],
        specialtyAccess: []
      },
      limitations: this.normalizeLimitations(data.limitations || []),
      keyMetrics: this.calculatePlanMetrics(data),
      tags: this.generateTags(data),
      lastUpdated: new Date().toISOString()
    };
  }

  // Normalize benefits from either InsuranceBenefit[] or ExtractedBenefit[]
  private normalizeBenefits(benefits: (InsuranceBenefit | ExtractedBenefit)[]): NormalizedBenefit[] {
    return benefits.map(benefit => {
      const serviceMapping = this.findServiceMapping(benefit.serviceName);

      // Determine ID: use existing or generate new
      const id = 'id' in benefit && benefit.id ? benefit.id : crypto.randomUUID();

      // Determine category fallback: use categorizeBenefit for extracted, else primary_care
      const categoryFallback = 'category' in benefit && benefit.category
        ? this.categorizeBenefit(benefit.category)
        : 'primary_care';

      // Determine confidence: use extracted confidence or default 0.9
      const confidence = 'confidence' in benefit && typeof benefit.confidence === 'number'
        ? benefit.confidence
        : 0.9;

      return {
        id,
        serviceCode: serviceMapping?.code || `CUSTOM_${crypto.randomUUID().substring(0, 8)}`,
        serviceName: benefit.serviceName,
        category: serviceMapping?.category || categoryFallback,
        subcategory: serviceMapping?.subcategory,
        inNetworkCoverage: this.normalizeCoverage(benefit.inNetworkCoverage),
        outOfNetworkCoverage: benefit.outOfNetworkCoverage ?
          this.normalizeCoverage(benefit.outOfNetworkCoverage) : undefined,
        requirements: this.extractRequirements(benefit),
        limitations: [],
        relatedServices: [],
        confidence,
        rawData: benefit
      };
    });
  }

  // Find service mapping
  private findServiceMapping(serviceName: string): { code: string; category: BenefitCategory; subcategory?: string } | undefined {
    const lowerName = serviceName.toLowerCase();
    
    // Direct match
    if (SERVICE_CODE_MAPPINGS[lowerName]) {
      return SERVICE_CODE_MAPPINGS[lowerName];
    }

    // Partial match
    for (const [key, mapping] of Object.entries(SERVICE_CODE_MAPPINGS)) {
      if (lowerName.includes(key) || key.includes(lowerName)) {
        return mapping;
      }
    }

    return undefined;
  }

  // Normalize coverage from either CoverageDetails or ExtractedCoverage
  private normalizeCoverage(coverage: CoverageDetails | ExtractedCoverage): NormalizedCoverage {
    let costStructure: CostStructure;

    if (!coverage.covered) {
      costStructure = { type: 'not_covered' };
    } else if (coverage.copay !== undefined) {
      costStructure = { type: 'copay', amount: coverage.copay };
    } else if (coverage.coinsurance !== undefined) {
      costStructure = { type: 'coinsurance', percentage: coverage.coinsurance };
    } else if ('deductible' in coverage && coverage.deductible !== undefined) {
      costStructure = { type: 'deductible', amount: coverage.deductible };
    } else {
      costStructure = { type: 'flat_rate', amount: 0 };
    }

    // Determine deductibleApplies based on input type
    const deductibleApplies = 'deductible' in coverage
      ? coverage.deductible !== undefined
      : ('deductibleApplies' in coverage ? coverage.deductibleApplies || false : false);

    // Determine notes based on input type
    const notes = 'limitations' in coverage && coverage.limitations
      ? coverage.limitations.join('; ')
      : ('notes' in coverage ? coverage.notes : undefined);

    return {
      covered: coverage.covered,
      costStructure,
      deductibleApplies,
      coveragePercentage: coverage.coveragePercentage || (coverage.covered ? 100 : 0),
      notes
    };
  }

  // Normalize costs from either InsuranceCost[] or ExtractedCost[]
  private normalizeCosts(costs: (InsuranceCost | ExtractedCost)[]): NormalizedCost[] {
    return costs.map(cost => {
      // Check if this is an InsuranceCost (has appliesTo) or ExtractedCost (has category directly typed)
      const isInsuranceCost = 'appliesTo' in cost;

      const id = 'id' in cost && cost.id ? cost.id : crypto.randomUUID();
      const costType = isInsuranceCost
        ? this.mapCostType(cost.type as string)
        : (cost as ExtractedCost).type;
      const category = isInsuranceCost
        ? this.mapCostCategory((cost as InsuranceCost).appliesTo)
        : (cost as ExtractedCost).category;
      const appliesTo = isInsuranceCost
        ? [(cost as InsuranceCost).appliesTo]
        : [(cost as ExtractedCost).category];
      const confidence = 'confidence' in cost && typeof cost.confidence === 'number'
        ? cost.confidence
        : 0.9;

      return {
        id,
        costType,
        category,
        amount: cost.amount || 0,
        frequency: this.mapFrequency(cost.frequency),
        appliesTo,
        confidence
      };
    });
  }

  // Helper methods for mapping and categorization
  private mapCostType(type: string): 'premium' | 'deductible' | 'out_of_pocket_max' | 'copay' | 'coinsurance' {
    const lowerType = type.toLowerCase();
    if (lowerType.includes('premium')) return 'premium';
    if (lowerType.includes('deductible')) return 'deductible';
    if (lowerType.includes('out-of-pocket') || lowerType.includes('maximum')) return 'out_of_pocket_max';
    if (lowerType.includes('copay')) return 'copay';
    if (lowerType.includes('coinsurance')) return 'coinsurance';
    return 'premium';
  }

  private mapCostCategory(appliesTo: string): 'individual' | 'family' | 'in_network' | 'out_of_network' {
    const lower = appliesTo.toLowerCase();
    if (lower.includes('family')) return 'family';
    if (lower.includes('out-of-network') || lower.includes('out of network')) return 'out_of_network';
    if (lower.includes('in-network') || lower.includes('in network')) return 'in_network';
    return 'individual';
  }

  private mapFrequency(frequency?: string): 'monthly' | 'annual' | 'per_visit' | 'per_service' {
    if (!frequency) return 'annual';
    const lower = frequency.toLowerCase();
    if (lower.includes('monthly')) return 'monthly';
    if (lower.includes('visit')) return 'per_visit';
    if (lower.includes('service')) return 'per_service';
    return 'annual';
  }

  private mapPlanType(planType?: string): 'HMO' | 'PPO' | 'EPO' | 'POS' | 'HDHP' | 'Other' {
    if (!planType) return 'Other';
    const upper = planType.toUpperCase();
    if (upper.includes('HMO')) return 'HMO';
    if (upper.includes('PPO')) return 'PPO';
    if (upper.includes('EPO')) return 'EPO';
    if (upper.includes('POS')) return 'POS';
    if (upper.includes('HDHP') || upper.includes('HIGH DEDUCTIBLE')) return 'HDHP';
    return 'Other';
  }

  private categorizeBenefit(category: string): BenefitCategory {
    const lower = category.toLowerCase();
    if (lower.includes('primary')) return 'primary_care';
    if (lower.includes('specialist')) return 'specialist_care';
    if (lower.includes('emergency')) return 'emergency_care';
    if (lower.includes('urgent')) return 'urgent_care';
    if (lower.includes('preventive')) return 'preventive_care';
    if (lower.includes('imaging')) return 'diagnostic_imaging';
    if (lower.includes('lab')) return 'laboratory_tests';
    if (lower.includes('prescription') || lower.includes('drug')) return 'prescription_drugs';
    if (lower.includes('mental')) return 'mental_health';
    if (lower.includes('maternity')) return 'maternity';
    if (lower.includes('surgery')) return 'surgery';
    if (lower.includes('hospital')) return 'hospital_stay';
    return 'primary_care';
  }

  // Extract requirements from benefit (works with both InsuranceBenefit and ExtractedBenefit)
  private extractRequirements(benefit: { priorAuthRequired?: boolean; referralRequired?: boolean }): ServiceRequirement[] {
    const requirements: ServiceRequirement[] = [];

    if (benefit.priorAuthRequired) {
      requirements.push({
        type: 'prior_authorization',
        description: 'Prior authorization required before service'
      });
    }

    if (benefit.referralRequired) {
      requirements.push({
        type: 'referral',
        description: 'Referral from primary care provider required'
      });
    }

    return requirements;
  }

  /**
   * Determine network type based on provider count
   * - Narrow: < 5,000 providers
   * - Standard: 5,000 - 50,000 providers
   * - Broad: 50,000 - 200,000 providers
   * - National: > 200,000 providers or multi-state coverage
   */
  private determineNetworkType(
    providerCount?: number,
    geographicCoverage?: string[]
  ): 'narrow' | 'standard' | 'broad' | 'national' {
    // Check for national coverage indicators
    const hasNationalCoverage = geographicCoverage?.some(area =>
      area.toLowerCase().includes('nationwide') ||
      area.toLowerCase().includes('national') ||
      area.toLowerCase().includes('all states')
    );

    if (hasNationalCoverage || (providerCount && providerCount > 200000)) {
      return 'national';
    }

    if (!providerCount) {
      return 'standard'; // Default when no data available
    }

    if (providerCount < 5000) return 'narrow';
    if (providerCount < 50000) return 'standard';
    return 'broad';
  }

  /**
   * Generate specialty access information based on available data
   */
  private generateSpecialtyAccess(
    specialtyCount?: number,
    planType?: string
  ): SpecialtyAccess[] {
    const commonSpecialties = [
      'Cardiology', 'Dermatology', 'Endocrinology', 'Gastroenterology',
      'Neurology', 'Orthopedics', 'Psychiatry', 'Rheumatology'
    ];

    // Determine base availability based on specialty count and plan type
    let baseAvailability: 'excellent' | 'good' | 'limited' | 'poor' = 'good';
    if (specialtyCount && specialtyCount > 100) baseAvailability = 'excellent';
    else if (specialtyCount && specialtyCount < 20) baseAvailability = 'limited';

    // HMO plans typically require referrals
    const requiresReferral = planType?.toUpperCase() === 'HMO';

    return commonSpecialties.map(specialty => ({
      specialty,
      availability: baseAvailability,
      requiresReferral
    }));
  }

  // Normalize network information from either NetworkInfo or NetworkInformation
  private normalizeNetwork(network: NetworkInfo | NetworkInformation): NormalizedNetwork {
    if (!network) {
      return {
        networkType: 'standard',
        geographicCoverage: ['Unknown'],
        specialtyAccess: []
      };
    }

    const networkType = this.determineNetworkType(
      network.providerCount,
      network.geographicCoverage
    );

    // Check if this is NetworkInfo (has networkName) or NetworkInformation (has providerNetworkName)
    const isNetworkInfo = 'networkName' in network;

    const networkName = isNetworkInfo
      ? (network as NetworkInfo).networkName
      : (network as NetworkInformation).providerNetworkName;

    const specialtyAccess = isNetworkInfo
      ? this.generateSpecialtyAccess((network as NetworkInfo).specialtyCount)
      : this.generateSpecialtyAccess();

    const pharmacyNetwork = !isNetworkInfo
      ? (network as NetworkInformation).pharmacyNetwork
      : undefined;

    return {
      networkName,
      networkType,
      providerCount: network.providerCount,
      geographicCoverage: network.geographicCoverage?.length
        ? network.geographicCoverage
        : ['Unknown'],
      specialtyAccess,
      pharmacyNetwork
    };
  }

  /**
   * Map service description to standardized service code
   */
  private mapServiceToCode(serviceDescription: string): string {
    const desc = serviceDescription.toLowerCase();

    // Map common service descriptions to codes
    if (desc.includes('primary care') || desc.includes('pcp')) return 'PC001';
    if (desc.includes('specialist') || desc.includes('specialty')) return 'SP001';
    if (desc.includes('emergency')) return 'ER001';
    if (desc.includes('urgent care')) return 'UC001';
    if (desc.includes('preventive') || desc.includes('wellness')) return 'PV001';
    if (desc.includes('mental health') || desc.includes('behavioral')) return 'MH001';
    if (desc.includes('prescription') || desc.includes('pharmacy')) return 'RX001';
    if (desc.includes('hospital') || desc.includes('inpatient')) return 'HO001';
    if (desc.includes('surgery') || desc.includes('surgical')) return 'SU001';
    if (desc.includes('lab') || desc.includes('diagnostic')) return 'DI001';
    if (desc.includes('imaging') || desc.includes('x-ray') || desc.includes('mri')) return 'IM001';
    if (desc.includes('rehabilitation') || desc.includes('therapy')) return 'RH001';
    if (desc.includes('dental')) return 'DE001';
    if (desc.includes('vision') || desc.includes('eye')) return 'VI001';

    return 'GENERAL';
  }

  // Normalize limitations from either InsuranceLimitation[] or LimitationInformation[]
  private normalizeLimitations(limitations: (InsuranceLimitation | LimitationInformation)[]): NormalizedLimitation[] {
    if (!limitations?.length) return [];

    return limitations.map(limitation => {
      // Check if this is InsuranceLimitation (has limitType) or LimitationInformation (has type)
      const isInsuranceLimitation = 'limitType' in limitation;

      const id = 'id' in limitation && limitation.id ? limitation.id : crypto.randomUUID();
      const serviceSource = isInsuranceLimitation
        ? ((limitation as InsuranceLimitation).category || limitation.description || '')
        : ((limitation as LimitationInformation).service || limitation.description || '');
      const limitationType = isInsuranceLimitation
        ? this.mapLimitationType((limitation as InsuranceLimitation).limitType)
        : (limitation as LimitationInformation).type;
      const limitValue = isInsuranceLimitation
        ? (limitation as InsuranceLimitation).limitValue
        : (limitation as LimitationInformation).value;
      const exceptions = 'exceptions' in limitation ? limitation.exceptions || [] : [];

      return {
        id,
        serviceCode: this.mapServiceToCode(serviceSource),
        limitationType,
        limitValue,
        description: limitation.description,
        exceptions
      };
    });
  }

  private mapLimitationType(limitType: string): 'annual' | 'lifetime' | 'per_visit' | 'per_service' {
    const lower = limitType.toLowerCase().replace(' ', '_');
    if (lower.includes('lifetime')) return 'lifetime';
    if (lower.includes('per_visit') || lower.includes('per visit')) return 'per_visit';
    if (lower.includes('per_service') || lower.includes('per service')) return 'per_service';
    return 'annual';
  }

  // Calculate plan metrics from either InsurancePlan or ExtractedInsuranceData
  private calculatePlanMetrics(planOrData: InsurancePlan | ExtractedInsuranceData): PlanMetrics {
    // Check if this is InsurancePlan (has benefits array with different structure) or ExtractedInsuranceData
    const isInsurancePlan = 'planName' in planOrData && 'benefits' in planOrData &&
      Array.isArray(planOrData.benefits) && planOrData.benefits.length > 0 &&
      'serviceName' in planOrData.benefits[0] && 'inNetworkCoverage' in planOrData.benefits[0];

    const topBenefits = isInsurancePlan
      ? ['Primary Care', 'Preventive Care']
      : ((planOrData as ExtractedInsuranceData).benefits?.slice(0, 3).map(b => b.serviceName) || []);

    const potentialGaps = isInsurancePlan ? ['Dental', 'Vision'] : [];

    return {
      overallCostRating: 7,
      coverageComprehensiveness: 8,
      networkQuality: 7,
      userFriendliness: 6,
      estimatedAnnualCost: {
        lowUsage: 2000,
        mediumUsage: 4000,
        highUsage: 8000
      },
      topBenefits,
      potentialGaps
    };
  }

  // Generate tags from either InsurancePlan or ExtractedInsuranceData
  private generateTags(planOrData: InsurancePlan | ExtractedInsuranceData): string[] {
    // Check if this is InsurancePlan (has planType directly) or ExtractedInsuranceData
    const isInsurancePlan = 'planType' in planOrData && 'planName' in planOrData;

    if (isInsurancePlan) {
      const plan = planOrData as InsurancePlan;
      const tags = [plan.planType.toLowerCase()];
      const planNameLower = plan.planName.toLowerCase();
      if (planNameLower.includes('high deductible')) tags.push('hdhp');
      if (planNameLower.includes('bronze')) tags.push('bronze');
      if (planNameLower.includes('silver')) tags.push('silver');
      if (planNameLower.includes('gold')) tags.push('gold');
      if (planNameLower.includes('platinum')) tags.push('platinum');
      return tags;
    }

    const data = planOrData as ExtractedInsuranceData;
    const tags: string[] = [];
    if (data.planInformation?.planType) {
      tags.push(data.planInformation.planType.toLowerCase());
    }
    return tags;
  }

  // Update search indexes
  private updateIndexes(plan: NormalizedInsurancePlan): void {
    // Update service index
    plan.normalizedBenefits.forEach(benefit => {
      if (!this.serviceIndex.has(benefit.serviceCode)) {
        this.serviceIndex.set(benefit.serviceCode, []);
      }
      this.serviceIndex.get(benefit.serviceCode)!.push(plan.id);
    });

    // Update cost index
    plan.normalizedCosts.forEach(cost => {
      if (!this.costIndex.has(cost.costType)) {
        this.costIndex.set(cost.costType, []);
      }
      this.costIndex.get(cost.costType)!.push(plan.id);
    });

    // Update network index
    if (plan.networkInfo.networkName) {
      if (!this.networkIndex.has(plan.networkInfo.networkName)) {
        this.networkIndex.set(plan.networkInfo.networkName, []);
      }
      this.networkIndex.get(plan.networkInfo.networkName)!.push(plan.id);
    }
  }

  // Calculate plan score based on criteria
  private calculatePlanScore(plan: NormalizedInsurancePlan, criteria: PlanSearchCriteria): number {
    let score = 0;

    // Plan type preference. 'Other' is excluded — preferredPlanTypes only covers
    // the five standard plan types, so 'Other' can never match.
    if (plan.planType !== 'Other' && criteria.preferredPlanTypes?.includes(plan.planType)) {
      score += 20;
    }

    // Cost preferences
    if (criteria.maxPremium && plan.normalizedCosts.some(c => 
      c.costType === 'premium' && c.amount <= criteria.maxPremium!
    )) {
      score += 15;
    }

    // Service requirements
    if (criteria.requiredServices) {
      const coveredServices = criteria.requiredServices.filter(serviceCode =>
        plan.normalizedBenefits.some(b => b.serviceCode === serviceCode && b.inNetworkCoverage.covered)
      );
      score += (coveredServices.length / criteria.requiredServices.length) * 30;
    }

    // Network preferences
    if (criteria.preferredNetworks?.some(network => 
      plan.networkInfo.networkName?.includes(network)
    )) {
      score += 10;
    }

    return score;
  }

  // Get matched criteria
  private getMatchedCriteria(plan: NormalizedInsurancePlan, criteria: PlanSearchCriteria): string[] {
    const matched: string[] = [];

    if (plan.planType !== 'Other' && criteria.preferredPlanTypes?.includes(plan.planType)) {
      matched.push(`Plan Type: ${plan.planType}`);
    }

    if (criteria.requiredServices) {
      criteria.requiredServices.forEach(serviceCode => {
        const benefit = plan.normalizedBenefits.find(b => b.serviceCode === serviceCode);
        if (benefit?.inNetworkCoverage.covered) {
          matched.push(`Service: ${benefit.serviceName}`);
        }
      });
    }

    return matched;
  }

  // Calculate estimated costs
  private calculateEstimatedCosts(plan: NormalizedInsurancePlan, usage?: 'low' | 'medium' | 'high'): EstimatedCosts {
    const usageKeys = { low: 'lowUsage', medium: 'mediumUsage', high: 'highUsage' } as const;
    const key = usageKeys[usage || 'medium'];
    const annual = plan.keyMetrics.estimatedAnnualCost[key];
    return {
      annual,
      monthly: annual / 12,
      breakdown: {
        premium: plan.normalizedCosts.find(c => c.costType === 'premium')?.amount || 0,
        deductible: plan.normalizedCosts.find(c => c.costType === 'deductible')?.amount || 0,
        estimatedOutOfPocket: annual * 0.3
      }
    };
  }

  // Generate comparison matrix
  private generateComparisonMatrix(plans: NormalizedInsurancePlan[]): ComparisonMatrix {
    const categories = ['Cost', 'Coverage', 'Network', 'User Experience'];
    const matrix: ComparisonMatrix = {
      categories,
      planScores: plans.map(plan => ({
        planId: plan.id,
        planName: plan.planName,
        scores: {
          'Cost': plan.keyMetrics.overallCostRating,
          'Coverage': plan.keyMetrics.coverageComprehensiveness,
          'Network': plan.keyMetrics.networkQuality,
          'User Experience': plan.keyMetrics.userFriendliness
        }
      }))
    };

    return matrix;
  }

  // Generate recommendations
  private generateRecommendations(plans: NormalizedInsurancePlan[]): PlanRecommendation[] {
    return plans.map(plan => ({
      planId: plan.id,
      recommendation: 'good_fit',
      reasons: plan.keyMetrics.topBenefits,
      concerns: plan.keyMetrics.potentialGaps,
      bestFor: ['General healthcare needs']
    }));
  }

  // Generate cost analysis
  private generateCostAnalysis(plans: NormalizedInsurancePlan[]): CostAnalysis {
    return {
      lowestPremium: plans.reduce((min, plan) => {
        const premium = plan.normalizedCosts.find(c => c.costType === 'premium')?.amount || Infinity;
        return premium < min.amount ? { planId: plan.id, amount: premium } : min;
      }, { planId: '', amount: Infinity }),
      lowestDeductible: plans.reduce((min, plan) => {
        const deductible = plan.normalizedCosts.find(c => c.costType === 'deductible')?.amount || Infinity;
        return deductible < min.amount ? { planId: plan.id, amount: deductible } : min;
      }, { planId: '', amount: Infinity }),
      bestValue: plans[0] ? { planId: plans[0].id, score: plans[0].keyMetrics.overallCostRating } : { planId: '', score: 0 }
    };
  }
}

// Search and comparison interfaces
export interface PlanSearchCriteria {
  preferredPlanTypes?: ('HMO' | 'PPO' | 'EPO' | 'POS' | 'HDHP')[];
  maxPremium?: number;
  maxDeductible?: number;
  requiredServices?: string[]; // Service codes
  preferredNetworks?: string[];
  geographicArea?: string;
  expectedUsage?: 'low' | 'medium' | 'high';
  specialNeeds?: string[];
}

export interface PlanSearchResult {
  plan: NormalizedInsurancePlan;
  score: number;
  matchedCriteria: string[];
  estimatedCosts: EstimatedCosts;
}

export interface EstimatedCosts {
  annual: number;
  monthly: number;
  breakdown: {
    premium: number;
    deductible: number;
    estimatedOutOfPocket: number;
  };
}

export interface ServiceCoverageComparison {
  planId: string;
  planName: string;
  coverage: NormalizedCoverage;
  requirements: ServiceRequirement[];
  limitations: ServiceLimitation[];
}

export interface PlanComparison {
  plans: NormalizedInsurancePlan[];
  comparisonMatrix: ComparisonMatrix;
  recommendations: PlanRecommendation[];
  costAnalysis: CostAnalysis;
}

export interface ComparisonMatrix {
  categories: string[];
  planScores: {
    planId: string;
    planName: string;
    scores: Record<string, number>;
  }[];
}

export interface PlanRecommendation {
  planId: string;
  recommendation: 'excellent_fit' | 'good_fit' | 'fair_fit' | 'poor_fit';
  reasons: string[];
  concerns: string[];
  bestFor: string[];
}

export interface CostAnalysis {
  lowestPremium: { planId: string; amount: number };
  lowestDeductible: { planId: string; amount: number };
  bestValue: { planId: string; score: number };
}

// Create singleton instance
export const insuranceKB = new InsuranceKnowledgeBase();