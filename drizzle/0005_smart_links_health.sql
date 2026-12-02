CREATE TYPE "public"."link_health" AS ENUM('unknown', 'healthy', 'broken');--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "health" "link_health" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "health_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "health_checked_at" timestamp with time zone;