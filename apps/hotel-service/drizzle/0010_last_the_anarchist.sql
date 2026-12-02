CREATE TYPE "public"."hotel_room_category" AS ENUM('STANDARD', 'SUITE');--> statement-breakpoint
ALTER TABLE "hotel_rooms" ADD COLUMN "category" "hotel_room_category" DEFAULT 'STANDARD' NOT NULL;