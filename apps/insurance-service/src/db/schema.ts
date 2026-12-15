import {
  pgTable,
  uuid,
  varchar,
  integer,
  numeric,
  timestamp,
  pgEnum,
  jsonb,
  text,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import type { BookingStatus } from '@t-amada/common';
import { InsurancePlanType } from '../enums/insurance-plan-type.enum';

export const insuranceBookingStatusEnum = pgEnum('insurance_booking_status', [
  'PENDING',
  'PROCESSING',
  'CONFIRMED',
  'FAILED',
  'CANCELLING',
  'CANCELLED',
]);

export const insurancePlanTypeEnum = pgEnum('insurance_plan_type', [
  InsurancePlanType.BASIC,
  InsurancePlanType.EXTENDED,
]);

export const insurancePolicies = pgTable('insurance_policies', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: varchar('title', { length: 255 }).notNull().unique(),
  planType: insurancePlanTypeEnum('plan_type')
    .$type<InsurancePlanType>()
    .notNull()
    .default(InsurancePlanType.BASIC),
  coverageAmount: numeric('coverage_amount', { precision: 12, scale: 2 }).notNull(),
  coveredRisks: jsonb('covered_risks').notNull().$type<string[]>(),
  exclusions: text('exclusions'),
  price: numeric('price', { precision: 10, scale: 2 }).notNull(),
});

export const insuranceBookings = pgTable('insurance_bookings', {
  id: uuid('id').defaultRandom().primaryKey(),
  bookingReference: varchar('booking_reference', { length: 100 }).notNull(),
  policyId: uuid('policy_id')
    .notNull()
    .references(() => insurancePolicies.id, { onDelete: 'cascade' }),
  status: insuranceBookingStatusEnum('status')
    .$type<BookingStatus>()
    .default('PENDING' as BookingStatus)
    .notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const insurancePoliciesRelations = relations(insurancePolicies, ({ many }) => ({
  bookings: many(insuranceBookings),
}));

export const insuranceBookingsRelations = relations(insuranceBookings, ({ one }) => ({
  policy: one(insurancePolicies, {
    fields: [insuranceBookings.policyId],
    references: [insurancePolicies.id],
  }),
}));

export type InsurancePolicy = typeof insurancePolicies.$inferSelect;
export type NewInsurancePolicy = typeof insurancePolicies.$inferInsert;
export type InsuranceBooking = typeof insuranceBookings.$inferSelect;
export type NewInsuranceBooking = typeof insuranceBookings.$inferInsert;

export const idempotencyKeys = pgTable('idempotency_keys', {
  key: varchar('key', { length: 100 }).primaryKey(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  responseStatus: integer('response_status').notNull(),
  responseBody: jsonb('response_body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type NewIdempotencyKey = typeof idempotencyKeys.$inferInsert;
