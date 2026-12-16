import { describe, it, expect } from 'vitest';
import { buildOrderLookupFilter, extractOrderMeta } from './fulfill-order';

describe('buildOrderLookupFilter', () => {
  it('excludes id.eq.* when targetOrderId is a PhonePe or PAYLNK string (avoids Postgres 22P02 UUID error)', () => {
    const ppFilter = buildOrderLookupFilter('PP_1776246768678_9ec92109');
    expect(ppFilter).toBe(
      'razorpay_order_id.eq.PP_1776246768678_9ec92109,phonepe_transaction_id.eq.PP_1776246768678_9ec92109',
    );
    expect(ppFilter).not.toContain(',id.eq.');

    const linkFilter = buildOrderLookupFilter('PAYLNK_1776246768678_abcd1234');
    expect(linkFilter).not.toContain(',id.eq.');
  });

  it('includes id.eq.* ONLY when targetOrderId is a valid UUID', () => {
    const uuid = 'a1b2c3d4-4001-4000-8000-000000000001';
    const filter = buildOrderLookupFilter(uuid);
    expect(filter).toBe(
      `razorpay_order_id.eq.${uuid},phonepe_transaction_id.eq.${uuid},id.eq.${uuid}`,
    );
  });
});

describe('extractOrderMeta', () => {
  it('returns orderMeta cleanly when present and empty object otherwise', () => {
    expect(extractOrderMeta(null)).toEqual({});
    expect(extractOrderMeta({})).toEqual({});
    expect(
      extractOrderMeta({
        orderMeta: {
          kind: 'studio_rental',
          rentalId: 'ren-1',
          isPartial: true,
        },
      }),
    ).toEqual({
      kind: 'studio_rental',
      rentalId: 'ren-1',
      isPartial: true,
    });
  });
});
