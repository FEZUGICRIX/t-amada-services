ALTER TABLE "vehicles" DROP CONSTRAINT "vehicles_model_unique";--> statement-breakpoint
ALTER TABLE "transfer_bookings" ADD COLUMN "destination_address" varchar(255) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer_bookings" ALTER COLUMN "destination_address" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "transfer_bookings" ADD COLUMN "outbound_time" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer_bookings" ALTER COLUMN "outbound_time" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "transfer_bookings" ADD COLUMN "return_time" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "city" varchar(100) DEFAULT 'Сочи' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "vehicles_model_city_route_uidx" ON "vehicles" USING btree ("model","city","transfer_route_type");