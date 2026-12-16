import { describe, it, expect } from 'vitest';
import { computeProgrammeFee, isSupportedPlan, planCoverageMonthsCount } from './pricing';

describe('computeProgrammeFee & plan helpers', () => {
  it('computes Kids Dance and Classical prices accurately across all tiers', () => {
    const kids = { slug: 'kids-dance', name: 'Kids Dance', fees_monthly: 2000, fees_quarterly: 5000 };
    expect(computeProgrammeFee(kids, 'monthly')).toBe(2000);
    expect(computeProgrammeFee(kids, 'quarterly')).toBe(5000);
    expect(computeProgrammeFee(kids, 'half-yearly')).toBe(9500);
    expect(computeProgrammeFee(kids, 'annual')).toBe(18000);
    expect(computeProgrammeFee(kids, 'drop-in')).toBe(300);
    expect(computeProgrammeFee(kids, 'sibling')).toBe(3500);
    expect(computeProgrammeFee(kids, 'all-access')).toBe(2500);
  });

  it('computes Adults Dance and Mind & Body Fitness standalone Yoga/Zumba accurately', () => {
    const adults = { slug: 'adults-dance', name: 'Adults Dance', fees_monthly: 2500, fees_quarterly: 6000 };
    expect(computeProgrammeFee(adults, 'monthly')).toBe(2500);
    expect(computeProgrammeFee(adults, 'quarterly')).toBe(6000);
    expect(computeProgrammeFee(adults, 'half-yearly')).toBe(11000);
    expect(computeProgrammeFee(adults, 'annual')).toBe(20000);
    expect(computeProgrammeFee(adults, 'all-access')).toBe(5000);
    expect(computeProgrammeFee(adults, 'yoga')).toBe(1000);
    expect(computeProgrammeFee(adults, 'zumba')).toBe(1500);
  });

  it('computes Gymnastics pricing correctly', () => {
    const gym = { slug: 'gymnastics', name: 'Gymnastics & Tumbling' };
    expect(computeProgrammeFee(gym, 'monthly')).toBe(1000);
    expect(computeProgrammeFee(gym, 'quarterly')).toBe(2500);
    expect(computeProgrammeFee(gym, 'half-yearly')).toBe(4500);
    expect(computeProgrammeFee(gym, 'annual')).toBe(8000);
    expect(computeProgrammeFee(gym, 'sibling')).toBe(1500);
  });

  it('maps plan coverage durations and validates plan identifiers', () => {
    expect(planCoverageMonthsCount('monthly')).toBe(1);
    expect(planCoverageMonthsCount('quarterly')).toBe(3);
    expect(planCoverageMonthsCount('half-yearly')).toBe(6);
    expect(planCoverageMonthsCount('annual')).toBe(12);
    expect(isSupportedPlan('zumba')).toBe(true);
    expect(isSupportedPlan('unknown-tier')).toBe(false);
  });
});
