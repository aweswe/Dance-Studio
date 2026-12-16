/**
 * Shared authoritative programme & plan pricing helper.
 * Used identically by EnrolForm (client preview) and /api/phonepe/initiate (server truth).
 */

export interface PricedProgramme {
  slug?: string | null;
  name?: string | null;
  fees_monthly?: number | null;
  fees_quarterly?: number | null;
}

export const SUPPORTED_PLANS = [
  'monthly',
  'quarterly',
  'half-yearly',
  'annual',
  'drop-in',
  'all-access',
  'sibling',
  'zumba',
  'yoga',
] as const;

export type SupportedPlan = (typeof SUPPORTED_PLANS)[number];

export function isSupportedPlan(value: unknown): value is SupportedPlan {
  return typeof value === 'string' && (SUPPORTED_PLANS as readonly string[]).includes(value);
}

export function planCoverageMonthsCount(planType: string): number {
  switch (planType) {
    case 'quarterly':
      return 3;
    case 'half-yearly':
      return 6;
    case 'annual':
      return 12;
    default:
      return 1;
  }
}

export function formatPlanLabel(planType: string): string {
  switch (planType) {
    case 'zumba':
      return 'Zumba (2 Days/Wk)';
    case 'yoga':
      return 'Yoga (1 Day/Wk)';
    case 'half-yearly':
      return '6-Month Plan';
    case 'all-access':
      return 'All-Access Pass';
    case 'drop-in':
      return 'Drop-in Single Class';
    case 'sibling':
      return 'Sibling Plan';
    case 'annual':
      return 'Annual Plan';
    case 'quarterly':
      return 'Quarterly Plan';
    case 'custom':
      return 'Custom / Discounted Fee';
    default:
      return 'Monthly Plan';
  }
}

export function computeProgrammeFee(
  prog: PricedProgramme | undefined | null,
  planType: string,
): number {
  const slug = prog?.slug || '';
  const name = prog?.name?.toLowerCase() || '';

  const isGymnastics =
    slug === 'gymnastics' ||
    slug === 'gymnastic' ||
    slug.includes('gymnastic') ||
    name.includes('gymnastic');
  const isAdults = slug === 'adults-dance' || slug.includes('adult') || name.includes('adult');

  // Special Studio Plans
  if (planType === 'all-access') {
    return isAdults || slug.includes('kuchipudi') || slug.includes('classical') ? 5000 : 2500;
  }
  if (planType === 'sibling') return isGymnastics ? 1500 : 3500;
  if (planType === 'zumba') return 1500;
  if (planType === 'yoga') return 1000;

  // 1. Kids Dance
  if (slug === 'kids-dance' || slug.includes('kids') || name.includes('kids')) {
    if (planType === 'monthly') return 2000;
    if (planType === 'quarterly') return 5000;
    if (planType === 'half-yearly') return 9500;
    if (planType === 'annual') return 18000;
    if (planType === 'drop-in') return 300;
  }

  // 2. Classical Dance (Kuchipudi / Kathak)
  if (
    slug === 'classical-dance' ||
    slug.includes('kuchipudi') ||
    slug.includes('kathak') ||
    name.includes('kuchipudi') ||
    name.includes('kathak')
  ) {
    if (planType === 'monthly') return 2000;
    if (planType === 'quarterly') return 5000;
    if (planType === 'half-yearly') return 9500;
    if (planType === 'annual') return 18000;
    if (planType === 'drop-in') return 300;
  }

  // 2.5 Gymnastics
  if (isGymnastics) {
    if (planType === 'monthly') return 1000;
    if (planType === 'quarterly') return 2500;
    if (planType === 'half-yearly') return 4500;
    if (planType === 'annual') return 8000;
    if (planType === 'sibling') return 1500;
    if (planType === 'drop-in') return 300;
  }

  // 3. Adults Dance & Mind & Body Fitness
  if (
    slug === 'adults-dance' ||
    slug === 'mind-body-fitness' ||
    slug.includes('adult') ||
    name.includes('adult') ||
    name.includes('fitness')
  ) {
    if (planType === 'monthly') return 2500;
    if (planType === 'quarterly') return 6000;
    if (planType === 'half-yearly') return 11000;
    if (planType === 'annual') return 20000;
    if (planType === 'drop-in') return 300;
  }

  // 4. Database fallback
  const baseMonthly = prog?.fees_monthly ?? 2000;
  const baseQuarterly =
    prog?.fees_quarterly ?? (baseMonthly * 3 > 5000 ? 5000 : baseMonthly * 3);
  if (planType === 'quarterly') return baseQuarterly;
  if (planType === 'half-yearly') return Math.round(baseQuarterly * 1.9);
  if (planType === 'annual') return Math.round(baseQuarterly * 3.6);
  if (planType === 'drop-in') return 300;
  return baseMonthly;
}
