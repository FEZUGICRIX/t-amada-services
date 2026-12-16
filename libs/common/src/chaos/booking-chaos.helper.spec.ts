import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import {
  computeSimulatedPrice,
  readBookingChaosConfig,
  rollBookingChaos,
  throwSimulatedBookingError,
} from './booking-chaos.helper';

describe('booking-chaos.helper', () => {
  describe('readBookingChaosConfig', () => {
    it('returns default 10% + 10% probabilities and 5..15% delta when env is unset', () => {
      const config = readBookingChaosConfig({});
      assert.deepEqual(config, {
        priceChangeProbability: 0.1,
        errorProbability: 0.1,
        priceDeltaMinPercent: 5,
        priceDeltaMaxPercent: 15,
      });
    });

    it('reads explicit 0 probabilities to disable chaos deterministically', () => {
      const config = readBookingChaosConfig({
        BOOKING_PRICE_CHANGE_PROBABILITY: '0',
        BOOKING_ERROR_PROBABILITY: '0',
        BOOKING_PRICE_DELTA_MIN_PERCENT: '5',
        BOOKING_PRICE_DELTA_MAX_PERCENT: '15',
      });
      assert.equal(config.priceChangeProbability, 0);
      assert.equal(config.errorProbability, 0);
    });
  });

  describe('rollBookingChaos', () => {
    it('always returns NONE when probabilities are 0', () => {
      const config = {
        priceChangeProbability: 0,
        errorProbability: 0,
        priceDeltaMinPercent: 5,
        priceDeltaMaxPercent: 15,
      };
      assert.equal(
        rollBookingChaos(config, () => 0),
        'NONE',
      );
      assert.equal(
        rollBookingChaos(config, () => 0.99),
        'NONE',
      );
    });

    it('partitions [0, error) -> ERROR, [error, error+price) -> PRICE_CHANGE, rest -> NONE', () => {
      const config = {
        errorProbability: 0.1,
        priceChangeProbability: 0.1,
        priceDeltaMinPercent: 5,
        priceDeltaMaxPercent: 15,
      };
      assert.equal(
        rollBookingChaos(config, () => 0.05),
        'ERROR',
      );
      assert.equal(
        rollBookingChaos(config, () => 0.15),
        'PRICE_CHANGE',
      );
      assert.equal(
        rollBookingChaos(config, () => 0.25),
        'NONE',
      );
    });
  });

  describe('throwSimulatedBookingError', () => {
    it('throws ConflictException (409) or InternalServerErrorException (500)', () => {
      assert.throws(
        () =>
          throwSimulatedBookingError({
            serviceName: 'flight-service',
            bookingReference: 'ref-1',
            rng: () => 0.2,
          }),
        ConflictException,
      );

      assert.throws(
        () =>
          throwSimulatedBookingError({
            serviceName: 'hotel-service',
            bookingReference: 'ref-2',
            rng: () => 0.8,
          }),
        InternalServerErrorException,
      );
    });
  });

  describe('computeSimulatedPrice', () => {
    const config = {
      priceChangeProbability: 0.1,
      errorProbability: 0.1,
      priceDeltaMinPercent: 5,
      priceDeltaMaxPercent: 15,
    };

    it('returns formatted base price with priceChanged=false when shouldChangePrice=false', () => {
      const result = computeSimulatedPrice({
        basePrice: 12500,
        serviceName: 'flight-service',
        bookingReference: 'ref-1',
        config,
        shouldChangePrice: false,
      });
      assert.equal(result.price, '12500.00');
      assert.equal(result.priceChanged, false);
      assert.equal(result.outcome, 'NONE');
    });

    it('computes PRICE_UP and PRICE_DOWN strictly > 0 and different from base price', () => {
      const upCalls = [0.1, 0.5]; // direction >= 0.5 -> +1, delta = 5 + 0.5*10 = 10%
      let upIdx = 0;
      const up = computeSimulatedPrice({
        basePrice: 10000,
        serviceName: 'flight-service',
        bookingReference: 'ref-up',
        config,
        rng: () => upCalls[upIdx++],
        shouldChangePrice: true,
      });
      assert.equal(up.priceChanged, true);
      assert.equal(up.outcome, 'PRICE_UP');
      assert.equal(up.price, '11000.00');

      let downIdx = 0;
      const down = computeSimulatedPrice({
        basePrice: 10000,
        serviceName: 'hotel-service',
        bookingReference: 'ref-down',
        config,
        rng: () => [0.9, 0.5][downIdx++],
        shouldChangePrice: true,
      });
      assert.equal(down.priceChanged, true);
      assert.equal(down.outcome, 'PRICE_DOWN');
      assert.equal(down.price, '9000.00');
      assert.ok(Number(down.price) > 0);
      assert.notEqual(down.price, '10000.00');
    });
  });
});
