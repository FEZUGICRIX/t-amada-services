ALTER TABLE "hotels" ADD COLUMN "has_free_cancellation" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hotels" ADD COLUMN "cancellation_policy" varchar(255);