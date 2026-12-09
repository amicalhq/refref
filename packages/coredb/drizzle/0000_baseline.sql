CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	CONSTRAINT "account_provider_identity_unique" UNIQUE("provider_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "acquisition" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"event_id" text NOT NULL,
	"conversion_attribution_id" text,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "acquisition_participant_unique" UNIQUE("project_id","participant_id")
);
--> statement-breakpoint
CREATE TABLE "apikey" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" text,
	"start" text,
	"prefix" text,
	"key" text NOT NULL,
	"reference_id" text NOT NULL,
	"config_id" text NOT NULL,
	"refill_interval" integer,
	"refill_amount" integer,
	"last_refill_at" timestamp,
	"enabled" boolean,
	"rate_limit_enabled" boolean,
	"rate_limit_time_window" integer,
	"rate_limit_max" integer,
	"request_count" integer,
	"remaining" integer,
	"last_request" timestamp,
	"expires_at" timestamp,
	"permissions" text,
	"metadata" text,
	CONSTRAINT "apikey_config_id_check" CHECK ("apikey"."config_id" IN ('sandbox', 'live'))
);
--> statement-breakpoint
CREATE TABLE "attribution_policy_version" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"version" integer NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"window_days" integer DEFAULT 90 NOT NULL,
	"referee_must_be_new" boolean DEFAULT false NOT NULL,
	"selection_mode" text DEFAULT 'last_touch' NOT NULL,
	"preservation_mode" text DEFAULT 'preserve_recorded_lead' NOT NULL,
	"author" text NOT NULL,
	"change_note" text NOT NULL,
	CONSTRAINT "attribution_policy_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "attribution_policy_version_unique" UNIQUE("project_id","version"),
	CONSTRAINT "attribution_policy_effective_unique" UNIQUE("project_id","effective_at"),
	CONSTRAINT "attribution_policy_version_check" CHECK ("attribution_policy_version"."version" >= 1),
	CONSTRAINT "attribution_policy_effective_check" CHECK ("attribution_policy_version"."effective_at" >= "attribution_policy_version"."published_at"),
	CONSTRAINT "attribution_policy_launch_check" CHECK ("attribution_policy_version"."window_days" = 90 AND "attribution_policy_version"."selection_mode" = 'last_touch' AND "attribution_policy_version"."preservation_mode" = 'preserve_recorded_lead'),
	CONSTRAINT "attribution_policy_author_check" CHECK ("attribution_policy_version"."author" ~ '^(user|api_key):\S+$|^system:[a-z_]+$' AND length(btrim("attribution_policy_version"."change_note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "benefit_allowance" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"beneficiary_role" text NOT NULL,
	"period_key" text DEFAULT '' NOT NULL,
	"anchor_state" text DEFAULT 'unresolved' NOT NULL,
	"anchor_event_id" text,
	"anchor_at" timestamp with time zone,
	"anchor_basis" text,
	"anchor_history_evidence_id" text,
	"anchor_evidence" jsonb,
	"once_claim_event_id" text,
	CONSTRAINT "benefit_allowance_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "benefit_allowance_rule_role_unique" UNIQUE("project_id","participant_id","rule_id","beneficiary_role","period_key"),
	CONSTRAINT "benefit_allowance_evaluation_unique" UNIQUE("project_id","id","participant_id","program_id","rule_id","beneficiary_role"),
	CONSTRAINT "benefit_allowance_anchor_check" CHECK (("benefit_allowance"."anchor_state" = 'unresolved' AND num_nonnulls("benefit_allowance"."anchor_event_id", "benefit_allowance"."anchor_at", "benefit_allowance"."anchor_basis", "benefit_allowance"."anchor_history_evidence_id", "benefit_allowance"."anchor_evidence", "benefit_allowance"."once_claim_event_id") = 0) OR ("benefit_allowance"."anchor_state" = 'finalized' AND "benefit_allowance"."anchor_event_id" IS NOT NULL AND "benefit_allowance"."anchor_at" IS NOT NULL AND "benefit_allowance"."anchor_basis" IS NOT NULL AND "benefit_allowance"."anchor_evidence" IS NOT NULL AND (("benefit_allowance"."anchor_basis" = 'event' AND "benefit_allowance"."anchor_history_evidence_id" IS NULL) OR ("benefit_allowance"."anchor_basis" = 'purchase' AND "benefit_allowance"."anchor_history_evidence_id" IS NOT NULL)))),
	CONSTRAINT "benefit_allowance_claim_check" CHECK ("benefit_allowance"."once_claim_event_id" IS NULL OR "benefit_allowance"."once_claim_event_id" = "benefit_allowance"."anchor_event_id")
);
--> statement-breakpoint
CREATE TABLE "benefit_cap_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"beneficiary_participant_id" text NOT NULL,
	"reward_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "benefit_cap_usage_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "benefit_cap_usage_beneficiary_unique" UNIQUE("project_id","rule_id","beneficiary_participant_id"),
	CONSTRAINT "benefit_cap_usage_count_check" CHECK ("benefit_cap_usage"."reward_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "benefit_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"program_id" text NOT NULL,
	"program_kind" text DEFAULT 'referral' NOT NULL,
	"event_type" text NOT NULL,
	"beneficiary_role" text NOT NULL,
	"purpose" text NOT NULL,
	"name" text NOT NULL,
	"initial_effective_at" timestamp with time zone NOT NULL,
	CONSTRAINT "benefit_rule_role_unique" UNIQUE("project_id","id","program_id","beneficiary_role"),
	CONSTRAINT "benefit_rule_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "benefit_rule_program_unique" UNIQUE("project_id","id","program_id"),
	CONSTRAINT "benefit_rule_event_type_check" CHECK ("benefit_rule"."event_type" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "benefit_rule_role_kind_check" CHECK (("benefit_rule"."program_kind" = 'loyalty') = ("benefit_rule"."beneficiary_role" = 'subject')),
	CONSTRAINT "benefit_rule_name_check" CHECK (length(btrim("benefit_rule"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "conversion_attribution" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"event_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"outcome" text NOT NULL,
	"referral_id" text,
	"subscription_id" text,
	"program_id" text,
	"referrer_participant_id" text,
	"enrollment_id" text,
	"policy_version_id" text,
	"method" text NOT NULL,
	"reason" text NOT NULL,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"inputs" jsonb NOT NULL,
	CONSTRAINT "conversion_attribution_reward_unique" UNIQUE("project_id","id","event_id","participant_id","program_id"),
	CONSTRAINT "conversion_attribution_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "conversion_attribution_event_unique" UNIQUE("project_id","event_id"),
	CONSTRAINT "conversion_attribution_event_target_unique" UNIQUE("project_id","id","event_id","participant_id"),
	CONSTRAINT "conversion_attribution_outcome_check" CHECK (("conversion_attribution"."outcome" = 'attributed' AND num_nonnulls("conversion_attribution"."referral_id", "conversion_attribution"."program_id", "conversion_attribution"."referrer_participant_id", "conversion_attribution"."enrollment_id") = 4) OR ("conversion_attribution"."outcome" = 'unattributed' AND num_nonnulls("conversion_attribution"."referral_id", "conversion_attribution"."program_id", "conversion_attribution"."referrer_participant_id", "conversion_attribution"."enrollment_id") = 0)),
	CONSTRAINT "conversion_attribution_policy_check" CHECK ("conversion_attribution"."policy_version_id" IS NOT NULL OR "conversion_attribution"."outcome" = 'unattributed')
);
--> statement-breakpoint
CREATE TABLE "custom_unit" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"name_plural" text NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "custom_unit_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "custom_unit_key_unique" UNIQUE("project_id","key"),
	CONSTRAINT "custom_unit_key_check" CHECK ("custom_unit"."key" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "custom_unit_name_check" CHECK (length(btrim("custom_unit"."name")) > 0 AND char_length("custom_unit"."name") <= 64 AND length(btrim("custom_unit"."name_plural")) > 0 AND char_length("custom_unit"."name_plural") <= 64)
);
--> statement-breakpoint
CREATE TABLE "earned_reward" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"evaluation_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"terms_version_id" text NOT NULL,
	"allowance_id" text,
	"beneficiary_role" text NOT NULL,
	"beneficiary_participant_id" text NOT NULL,
	"benefit_kind" text NOT NULL,
	"amount_minor" bigint,
	"currency" text,
	"currency_exponent" integer,
	"typed_benefit_snapshot" jsonb,
	"purchase_id" text,
	CONSTRAINT "earned_reward_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "earned_reward_evaluation_unique" UNIQUE("project_id","evaluation_id"),
	CONSTRAINT "earned_reward_kind_unique" UNIQUE("project_id","id","benefit_kind"),
	CONSTRAINT "earned_reward_adjustment_unique" UNIQUE("project_id","id","purchase_id","currency"),
	CONSTRAINT "earned_reward_beneficiary_check" CHECK ("earned_reward"."beneficiary_role" = 'referrer' OR "earned_reward"."beneficiary_participant_id" = "earned_reward"."participant_id"),
	CONSTRAINT "earned_reward_benefit_check" CHECK (("earned_reward"."benefit_kind" IN ('cash', 'credit') AND "earned_reward"."amount_minor" IS NOT NULL AND "earned_reward"."amount_minor" > 0 AND "earned_reward"."currency" IS NOT NULL AND "earned_reward"."currency" ~ '^[A-Z]{3}$' AND "earned_reward"."currency_exponent" IS NOT NULL AND "earned_reward"."currency_exponent" BETWEEN 0 AND 6 AND "earned_reward"."typed_benefit_snapshot" IS NULL) OR ("earned_reward"."benefit_kind" IN ('discount', 'custom') AND "earned_reward"."amount_minor" IS NULL AND "earned_reward"."currency" IS NULL AND "earned_reward"."currency_exponent" IS NULL AND "earned_reward"."typed_benefit_snapshot" IS NOT NULL AND jsonb_typeof("earned_reward"."typed_benefit_snapshot") = 'object'))
);
--> statement-breakpoint
CREATE TABLE "event" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"type" text NOT NULL,
	"actor_participant_id" text,
	"source_namespace_id" text NOT NULL,
	"source_event_id" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"normalized_facts" jsonb NOT NULL,
	"facts_hash" text NOT NULL,
	"qualifying" boolean NOT NULL,
	"processing_state" text DEFAULT 'pending' NOT NULL,
	"processing_reason" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "event_binding_unique" UNIQUE("project_id","id","participant_id","occurred_at"),
	CONSTRAINT "event_participant_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "event_purchase_target_unique" UNIQUE("project_id","id","participant_id","source_namespace_id","type","occurred_at"),
	CONSTRAINT "event_source_unique" UNIQUE("project_id","source_namespace_id","source_event_id"),
	CONSTRAINT "event_type_check" CHECK ("event"."type" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "event_processing_check" CHECK ("event"."attempt_count" >= 0),
	CONSTRAINT "event_processing_reason_check" CHECK (("event"."processing_state" = 'complete' AND "event"."processing_reason" IS NULL) OR ("event"."processing_state" = 'pending' AND "event"."processing_reason" IS NOT NULL AND "event"."processing_reason" IN ('awaiting_attribution', 'fact_in_future', 'subscription_origin_unresolved', 'reward_evaluation_pending', 'historical_attribution_pending', 'paid_history_incomplete', 'paid_history_requires_reconciliation', 'paid_anchor_unresolved', 'processing_error')))
);
--> statement-breakpoint
CREATE TABLE "handle" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"replaces_handle_id" text,
	CONSTRAINT "handle_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "handle_replaces_check" CHECK ("handle"."replaces_handle_id" IS NULL OR "handle"."replaces_handle_id" <> "handle"."id")
);
--> statement-breakpoint
CREATE TABLE "identification" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"handle_id" text NOT NULL,
	"participant_id" text,
	"reference_id" text,
	"identified_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT statement_timestamp() NOT NULL,
	"principal" text NOT NULL,
	CONSTRAINT "identification_handle_unique" UNIQUE("project_id","handle_id"),
	CONSTRAINT "identification_target_check" CHECK (num_nonnulls("identification"."participant_id", "identification"."reference_id") = 1),
	CONSTRAINT "identification_time_check" CHECK ("identification"."identified_at" <= "identification"."received_at"),
	CONSTRAINT "identification_principal_check" CHECK ("identification"."principal" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "intake_receipt" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"source_delivery_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload_hash" text NOT NULL,
	"event_id" text,
	"subscription_fact_id" text,
	CONSTRAINT "intake_receipt_source_unique" UNIQUE("project_id","source_namespace_id","source_delivery_id"),
	CONSTRAINT "intake_receipt_target_check" CHECK (num_nonnulls("intake_receipt"."event_id", "intake_receipt"."subscription_fact_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"organization_id" text,
	"email" text NOT NULL,
	"role" text,
	"status" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"inviter_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "paid_history_evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"source_evidence_id" text NOT NULL,
	"covered_from" timestamp with time zone NOT NULL,
	"covered_through" timestamp with time zone NOT NULL,
	"purchase_keys" jsonb NOT NULL,
	"complete" boolean NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_snapshot" jsonb NOT NULL,
	"supersedes_evidence_id" text,
	"facts_hash" text NOT NULL,
	CONSTRAINT "paid_history_evidence_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "paid_history_evidence_participant_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "paid_history_evidence_source_unique" UNIQUE("project_id","source_namespace_id","source_evidence_id"),
	CONSTRAINT "paid_history_evidence_coverage_check" CHECK ("paid_history_evidence"."covered_from" <= "paid_history_evidence"."covered_through"),
	CONSTRAINT "paid_history_evidence_supersedes_check" CHECK ("paid_history_evidence"."supersedes_evidence_id" IS NULL OR "paid_history_evidence"."supersedes_evidence_id" <> "paid_history_evidence"."id")
);
--> statement-breakpoint
CREATE TABLE "paid_history_namespace" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"evidence_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	CONSTRAINT "paid_history_namespace_unique" UNIQUE("project_id","evidence_id","source_namespace_id")
);
--> statement-breakpoint
CREATE TABLE "participant" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text,
	"email" text,
	"provenance" jsonb NOT NULL,
	CONSTRAINT "participant_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "participant_project_id_id_kind_unique" UNIQUE("project_id","id","kind")
);
--> statement-breakpoint
CREATE TABLE "participant_rekey" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"kind" text NOT NULL,
	"previous_external_id" text NOT NULL,
	"new_external_id" text NOT NULL,
	"principal" text NOT NULL,
	CONSTRAINT "participant_rekey_previous_unique" UNIQUE("project_id","kind","previous_external_id"),
	CONSTRAINT "participant_rekey_ids_check" CHECK ("participant_rekey"."previous_external_id" <> "participant_rekey"."new_external_id" AND length(btrim("participant_rekey"."new_external_id")) > 0),
	CONSTRAINT "participant_rekey_principal_check" CHECK ("participant_rekey"."principal" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "program" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"kind" text DEFAULT 'referral' NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"start_date" timestamp,
	"end_date" timestamp,
	"config" jsonb,
	CONSTRAINT "program_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "program_project_id_id_kind_unique" UNIQUE("project_id","id","kind")
);
--> statement-breakpoint
CREATE TABLE "program_delivery_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"program_id" text NOT NULL,
	"cash_method" text DEFAULT 'manual' NOT NULL,
	"credit_method" text DEFAULT 'operator' NOT NULL,
	"discount_method" text DEFAULT 'operator' NOT NULL,
	"custom_method" text DEFAULT 'operator' NOT NULL,
	CONSTRAINT "program_delivery_settings_program_unique" UNIQUE("project_id","program_id"),
	CONSTRAINT "program_delivery_settings_method_check" CHECK ("program_delivery_settings"."cash_method" IN ('manual') AND "program_delivery_settings"."credit_method" IN ('operator', 'manual') AND "program_delivery_settings"."discount_method" IN ('operator', 'manual') AND "program_delivery_settings"."custom_method" IN ('operator', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "program_enrollment" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	CONSTRAINT "program_enrollment_source_unique" UNIQUE("project_id","id","participant_id","program_id"),
	CONSTRAINT "program_enrollment_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "program_enrollment_interval_check" CHECK ("program_enrollment"."ends_at" IS NULL OR "program_enrollment"."ends_at" > "program_enrollment"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"workspace_id" text NOT NULL,
	"environment" text NOT NULL,
	"live_project_id" text,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"logo_dark" text,
	"icon" text,
	"brand_color" text,
	"url" text,
	"play_package_name" text,
	"app_store_id" text,
	"android_redirect" boolean DEFAULT false NOT NULL,
	"ios_interstitial" boolean DEFAULT false NOT NULL,
	"metadata" text,
	"qualifying_event_types" text[] DEFAULT ARRAY['signup', 'purchase']::text[] NOT NULL,
	CONSTRAINT "project_live_project_id_unique" UNIQUE("live_project_id"),
	CONSTRAINT "project_slug_unique" UNIQUE("slug"),
	CONSTRAINT "project_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "project_slug_check" CHECK ("project"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND length("project"."slug") <= 128),
	CONSTRAINT "project_url_check" CHECK ("project"."url" ~ '^https?://[^/?#[:space:]]+'),
	CONSTRAINT "project_brand_color_check" CHECK ("project"."brand_color" ~ '^#[0-9A-Fa-f]{6}$'),
	CONSTRAINT "project_play_package_name_check" CHECK ("project"."play_package_name" ~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$' AND length("project"."play_package_name") <= 255),
	CONSTRAINT "project_app_store_id_check" CHECK ("project"."app_store_id" ~ '^[0-9]{1,20}$'),
	CONSTRAINT "project_android_redirect_check" CHECK (NOT "project"."android_redirect" OR "project"."play_package_name" IS NOT NULL),
	CONSTRAINT "project_ios_interstitial_check" CHECK (NOT "project"."ios_interstitial" OR "project"."app_store_id" IS NOT NULL),
	CONSTRAINT "project_live_project_check" CHECK (("project"."environment" = 'sandbox') = ("project"."live_project_id" IS NOT NULL)),
	CONSTRAINT "project_qualifying_event_types_check" CHECK (cardinality("project"."qualifying_event_types") > 0 AND array_position("project"."qualifying_event_types", NULL) IS NULL AND strpos(array_to_string("project"."qualifying_event_types", ''), ',') = 0 AND array_to_string("project"."qualifying_event_types", ',') ~ '^[a-z][a-z0-9_]{0,63}(,[a-z][a-z0-9_]{0,63})*$')
);
--> statement-breakpoint
CREATE TABLE "project_secret" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text DEFAULT 'purchase' NOT NULL,
	"participant_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"resource_type" text NOT NULL,
	"external_resource_id" text NOT NULL,
	"subscription_id" text,
	"paid_at" timestamp with time zone NOT NULL,
	"currency" text NOT NULL,
	"currency_exponent" integer NOT NULL,
	"paid_amount_minor" bigint NOT NULL,
	"tax_minor" bigint NOT NULL,
	"commissionable_amount_minor" bigint NOT NULL,
	CONSTRAINT "purchase_adjustment_target_unique" UNIQUE("project_id","id","source_namespace_id","resource_type","external_resource_id","currency"),
	CONSTRAINT "purchase_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "purchase_participant_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "purchase_event_unique" UNIQUE("project_id","event_id"),
	CONSTRAINT "purchase_resource_unique" UNIQUE("project_id","source_namespace_id","resource_type","external_resource_id"),
	CONSTRAINT "purchase_event_type_check" CHECK ("purchase"."event_type" = 'purchase'),
	CONSTRAINT "purchase_currency_check" CHECK ("purchase"."currency" ~ '^[A-Z]{3}$' AND "purchase"."currency_exponent" BETWEEN 0 AND 6),
	CONSTRAINT "purchase_amount_check" CHECK ("purchase"."paid_amount_minor" >= 0 AND "purchase"."tax_minor" >= 0 AND "purchase"."commissionable_amount_minor" >= 0 AND "purchase"."tax_minor" <= "purchase"."paid_amount_minor" AND "purchase"."commissionable_amount_minor" <= "purchase"."paid_amount_minor" - "purchase"."tax_minor")
);
--> statement-breakpoint
CREATE TABLE "purchase_adjustment" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"external_operation_id" text NOT NULL,
	"resource_type" text NOT NULL,
	"external_resource_id" text NOT NULL,
	"purchase_id" text,
	"application_sequence" integer,
	"kind" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text NOT NULL,
	"eligible_base_delta_minor" bigint NOT NULL,
	"reverses_adjustment_id" text,
	"actor" text NOT NULL,
	"reason" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"facts_hash" text NOT NULL,
	"processing_state" text DEFAULT 'pending' NOT NULL,
	"processing_reason" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_adjustment_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "purchase_adjustment_sequence_unique" UNIQUE("project_id","purchase_id","application_sequence"),
	CONSTRAINT "purchase_adjustment_operation_unique" UNIQUE("project_id","source_namespace_id","external_operation_id"),
	CONSTRAINT "purchase_adjustment_economic_unique" UNIQUE("project_id","id","source_namespace_id","resource_type","external_resource_id","currency"),
	CONSTRAINT "purchase_adjustment_reward_unique" UNIQUE("project_id","id","purchase_id","currency"),
	CONSTRAINT "purchase_adjustment_kind_check" CHECK (("purchase_adjustment"."kind" IN ('refund', 'dispute_loss', 'cancellation') AND "purchase_adjustment"."eligible_base_delta_minor" <= 0 AND "purchase_adjustment"."reverses_adjustment_id" IS NULL) OR ("purchase_adjustment"."kind" = 'restoration' AND "purchase_adjustment"."eligible_base_delta_minor" > 0 AND "purchase_adjustment"."reverses_adjustment_id" IS NOT NULL AND "purchase_adjustment"."reverses_adjustment_id" <> "purchase_adjustment"."id")),
	CONSTRAINT "purchase_adjustment_currency_check" CHECK ("purchase_adjustment"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "purchase_adjustment_processing_check" CHECK ("purchase_adjustment"."attempt_count" >= 0 AND (("purchase_adjustment"."processing_state" = 'pending' AND "purchase_adjustment"."application_sequence" IS NULL) OR ("purchase_adjustment"."processing_state" = 'complete' AND "purchase_adjustment"."purchase_id" IS NOT NULL AND "purchase_adjustment"."application_sequence" IS NOT NULL AND "purchase_adjustment"."application_sequence" > 0))),
	CONSTRAINT "purchase_adjustment_processing_reason_check" CHECK (("purchase_adjustment"."processing_state" = 'complete' AND "purchase_adjustment"."processing_reason" IS NULL) OR ("purchase_adjustment"."processing_state" = 'pending' AND "purchase_adjustment"."processing_reason" IS NOT NULL AND "purchase_adjustment"."processing_reason" IN ('adjustment_evaluation_pending', 'purchase_not_found', 'adjustment_in_future', 'restoration_debit_pending', 'adjustment_requires_reconciliation', 'processing_error'))),
	CONSTRAINT "purchase_adjustment_actor_check" CHECK ("purchase_adjustment"."actor" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "reference" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"key" text NOT NULL,
	"participant_id" text,
	"resolved_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reference_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reference_key_unique" UNIQUE("project_id","key"),
	CONSTRAINT "reference_resolution_check" CHECK (("reference"."participant_id" IS NULL) = ("reference"."resolved_at" IS NULL)),
	CONSTRAINT "reference_expiry_check" CHECK ("reference"."expires_at" > "reference"."created_at"),
	CONSTRAINT "reference_key_check" CHECK (length(btrim("reference"."key")) > 0 AND char_length("reference"."key") <= 512)
);
--> statement-breakpoint
CREATE TABLE "referral" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"program_id" text NOT NULL,
	"enrollment_id" text NOT NULL,
	"referrer_participant_id" text NOT NULL,
	"referee_participant_id" text NOT NULL,
	"touch_id" text NOT NULL,
	"touch_kind" text NOT NULL,
	"binding_event_id" text,
	"binding_subscription_fact_id" text,
	"binding_occurred_at" timestamp with time zone NOT NULL,
	"selected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"policy_version_id" text NOT NULL,
	CONSTRAINT "referral_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "referral_referee_unique" UNIQUE("project_id","referee_participant_id"),
	CONSTRAINT "referral_referee_target_unique" UNIQUE("project_id","id","referee_participant_id"),
	CONSTRAINT "referral_source_unique" UNIQUE("project_id","id","referee_participant_id","referrer_participant_id","enrollment_id","program_id"),
	CONSTRAINT "referral_touch_unique" UNIQUE("project_id","touch_id"),
	CONSTRAINT "referral_binding_check" CHECK (num_nonnulls("referral"."binding_event_id", "referral"."binding_subscription_fact_id") = 1 OR ("referral"."touch_kind" = 'recorded' AND num_nonnulls("referral"."binding_event_id", "referral"."binding_subscription_fact_id") = 0)),
	CONSTRAINT "referral_parties_check" CHECK ("referral"."referrer_participant_id" <> "referral"."referee_participant_id")
);
--> statement-breakpoint
CREATE TABLE "referral_code" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"program_kind" text DEFAULT 'referral' NOT NULL,
	CONSTRAINT "referral_code_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "referral_code_code_unique" UNIQUE("code"),
	CONSTRAINT "referral_code_participant_program_unique" UNIQUE("project_id","participant_id","program_id"),
	CONSTRAINT "referral_code_owner_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "referral_code_program_unique" UNIQUE("project_id","id","program_id"),
	CONSTRAINT "referral_code_program_kind_check" CHECK ("referral_code"."program_kind" <> 'loyalty'),
	CONSTRAINT "referral_code_value_check" CHECK (length(btrim("referral_code"."code")) > 0)
);
--> statement-breakpoint
CREATE TABLE "referral_link" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"slug" text NOT NULL,
	"ref_code_id" text NOT NULL,
	"destination_url" text,
	CONSTRAINT "referral_link_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "referral_link_slug_unique" UNIQUE("project_id","slug"),
	CONSTRAINT "referral_link_code_unique" UNIQUE("project_id","id","ref_code_id"),
	CONSTRAINT "referral_link_slug_check" CHECK (length(btrim("referral_link"."slug")) > 0),
	CONSTRAINT "referral_link_destination_check" CHECK ("referral_link"."destination_url" ~ '^https?://[^/?#[:space:]]+')
);
--> statement-breakpoint
CREATE TABLE "referral_void" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"referral_id" text NOT NULL,
	"reason_code" text NOT NULL,
	"reason" text NOT NULL,
	"actor" text NOT NULL,
	"operation_key" text NOT NULL,
	CONSTRAINT "referral_void_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "referral_void_referral_unique" UNIQUE("project_id","referral_id"),
	CONSTRAINT "referral_void_operation_unique" UNIQUE("project_id","operation_key"),
	CONSTRAINT "referral_void_reason_check" CHECK (length(btrim("referral_void"."reason")) > 0),
	CONSTRAINT "referral_void_actor_check" CHECK ("referral_void"."actor" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "request_limit" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reward_adjustment" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"purchase_adjustment_id" text NOT NULL,
	"reward_id" text NOT NULL,
	"purchase_id" text NOT NULL,
	"currency" text NOT NULL,
	"signed_amount_minor" bigint NOT NULL,
	"calculation_snapshot" jsonb NOT NULL,
	CONSTRAINT "reward_adjustment_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reward_adjustment_operation_reward_unique" UNIQUE("project_id","purchase_adjustment_id","reward_id")
);
--> statement-breakpoint
CREATE TABLE "reward_evaluation" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"event_id" text NOT NULL,
	"conversion_attribution_id" text,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"terms_version_id" text NOT NULL,
	"beneficiary_role" text NOT NULL,
	"allowance_id" text,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"calculation_snapshot" jsonb NOT NULL,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_evaluation_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reward_evaluation_event_rule_unique" UNIQUE("project_id","event_id","rule_id","beneficiary_role"),
	CONSTRAINT "reward_evaluation_reward_unique" UNIQUE("project_id","id","participant_id","program_id","rule_id","terms_version_id","beneficiary_role"),
	CONSTRAINT "reward_evaluation_allowance_unique" UNIQUE("project_id","id","allowance_id"),
	CONSTRAINT "reward_evaluation_subject_check" CHECK (("reward_evaluation"."beneficiary_role" = 'subject') = ("reward_evaluation"."conversion_attribution_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "reward_fulfillment" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"reward_id" text NOT NULL,
	"benefit_kind" text NOT NULL,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"external_reference" text,
	"fulfilled_at" timestamp with time zone,
	"fulfilled_by" text,
	"revocation_reference" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "reward_fulfillment_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reward_fulfillment_reward_unique" UNIQUE("project_id","reward_id"),
	CONSTRAINT "reward_fulfillment_change_target_unique" UNIQUE("project_id","id","reward_id"),
	CONSTRAINT "reward_fulfillment_method_check" CHECK (("reward_fulfillment"."benefit_kind" = 'cash' AND "reward_fulfillment"."method" IN ('manual')) OR ("reward_fulfillment"."benefit_kind" = 'credit' AND "reward_fulfillment"."method" IN ('operator', 'manual')) OR ("reward_fulfillment"."benefit_kind" = 'discount' AND "reward_fulfillment"."method" IN ('operator', 'manual')) OR ("reward_fulfillment"."benefit_kind" = 'custom' AND "reward_fulfillment"."method" IN ('operator', 'manual'))),
	CONSTRAINT "reward_fulfillment_grant_check" CHECK (("reward_fulfillment"."status" IN ('fulfilled', 'revocation_pending', 'revoked')) = ("reward_fulfillment"."fulfilled_at" IS NOT NULL) AND ("reward_fulfillment"."fulfilled_at" IS NULL) = ("reward_fulfillment"."fulfilled_by" IS NULL)),
	CONSTRAINT "reward_fulfillment_revocation_check" CHECK (("reward_fulfillment"."status" = 'revoked') = ("reward_fulfillment"."revoked_at" IS NOT NULL) AND ("reward_fulfillment"."revoked_at" IS NULL) = ("reward_fulfillment"."revoked_by" IS NULL) AND ("reward_fulfillment"."revoked_at" IS NOT NULL OR "reward_fulfillment"."revocation_reference" IS NULL)),
	CONSTRAINT "reward_fulfillment_cash_check" CHECK ("reward_fulfillment"."benefit_kind" <> 'cash' OR "reward_fulfillment"."status" NOT IN ('revocation_pending', 'revoked')),
	CONSTRAINT "reward_fulfillment_reason_check" CHECK ("reward_fulfillment"."reason" IS NULL OR "reward_fulfillment"."status" IN ('pending', 'revocation_pending')),
	CONSTRAINT "reward_fulfillment_reference_check" CHECK (("reward_fulfillment"."external_reference" IS NULL OR (length(btrim("reward_fulfillment"."external_reference")) > 0 AND char_length("reward_fulfillment"."external_reference") <= 512)) AND ("reward_fulfillment"."revocation_reference" IS NULL OR (length(btrim("reward_fulfillment"."revocation_reference")) > 0 AND char_length("reward_fulfillment"."revocation_reference") <= 512))),
	CONSTRAINT "reward_fulfillment_actor_check" CHECK (("reward_fulfillment"."fulfilled_by" IS NULL OR "reward_fulfillment"."fulfilled_by" ~ '^(user|api_key):\S+$|^system:[a-z_]+$') AND ("reward_fulfillment"."revoked_by" IS NULL OR "reward_fulfillment"."revoked_by" ~ '^(user|api_key):\S+$|^system:[a-z_]+$'))
);
--> statement-breakpoint
CREATE TABLE "reward_fulfillment_change" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"fulfillment_id" text NOT NULL,
	"reward_id" text NOT NULL,
	"method" text NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"reference" text,
	"actor" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "reward_fulfillment_change_reference_check" CHECK ("reward_fulfillment_change"."reference" IS NULL OR (length(btrim("reward_fulfillment_change"."reference")) > 0 AND char_length("reward_fulfillment_change"."reference") <= 512)),
	CONSTRAINT "reward_fulfillment_change_actor_check" CHECK ("reward_fulfillment_change"."actor" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "reward_terms_version" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"program_id" text NOT NULL,
	"beneficiary_role" text NOT NULL,
	"benefit_kind" text NOT NULL,
	"version" integer NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"enabled" boolean NOT NULL,
	"calculation" text NOT NULL,
	"fixed_amount_minor" bigint,
	"currency" text,
	"currency_exponent" integer,
	"rate_bps" integer,
	"duration_mode" text NOT NULL,
	"duration_months" integer,
	"custom_unit_id" text,
	"quantity" integer,
	"validity_days" integer,
	"max_rewards_per_beneficiary" integer,
	"rounding_policy" text DEFAULT 'half_up' NOT NULL,
	"refund_policy" text DEFAULT 'proportional' NOT NULL,
	"author" text NOT NULL,
	"change_note" text NOT NULL,
	CONSTRAINT "reward_terms_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reward_terms_version_unique" UNIQUE("project_id","rule_id","version"),
	CONSTRAINT "reward_terms_effective_unique" UNIQUE("project_id","rule_id","effective_at"),
	CONSTRAINT "reward_terms_rule_unique" UNIQUE("project_id","id","rule_id","program_id","beneficiary_role"),
	CONSTRAINT "reward_terms_benefit_unique" UNIQUE("project_id","id","rule_id","program_id","beneficiary_role","benefit_kind"),
	CONSTRAINT "reward_terms_publication_check" CHECK ("reward_terms_version"."version" >= 1 AND "reward_terms_version"."effective_at" = "reward_terms_version"."published_at"),
	CONSTRAINT "reward_terms_cash_referrer_check" CHECK ("reward_terms_version"."benefit_kind" <> 'cash' OR "reward_terms_version"."beneficiary_role" IN ('referrer', 'subject')),
	CONSTRAINT "reward_terms_calculation_check" CHECK (("reward_terms_version"."calculation" = 'fixed' AND "reward_terms_version"."fixed_amount_minor" >= 0 AND "reward_terms_version"."fixed_amount_minor" IS NOT NULL AND "reward_terms_version"."currency" IS NOT NULL AND "reward_terms_version"."currency" ~ '^[A-Z]{3}$' AND "reward_terms_version"."currency_exponent" IS NOT NULL AND "reward_terms_version"."currency_exponent" BETWEEN 0 AND 6 AND "reward_terms_version"."rate_bps" IS NULL AND "reward_terms_version"."benefit_kind" IN ('cash', 'credit')) OR ("reward_terms_version"."calculation" IN ('percentage', 'percentage_discount') AND "reward_terms_version"."fixed_amount_minor" IS NULL AND "reward_terms_version"."currency" IS NULL AND "reward_terms_version"."currency_exponent" IS NULL AND "reward_terms_version"."rate_bps" IS NOT NULL AND "reward_terms_version"."rate_bps" BETWEEN 0 AND 10000 AND (("reward_terms_version"."calculation" = 'percentage' AND "reward_terms_version"."benefit_kind" IN ('cash', 'credit')) OR ("reward_terms_version"."calculation" = 'percentage_discount' AND "reward_terms_version"."benefit_kind" = 'discount'))) OR ("reward_terms_version"."calculation" = 'fixed_quantity' AND "reward_terms_version"."benefit_kind" = 'custom' AND "reward_terms_version"."fixed_amount_minor" IS NULL AND "reward_terms_version"."currency" IS NULL AND "reward_terms_version"."currency_exponent" IS NULL AND "reward_terms_version"."rate_bps" IS NULL)),
	CONSTRAINT "reward_terms_custom_check" CHECK (("reward_terms_version"."benefit_kind" = 'custom') = ("reward_terms_version"."custom_unit_id" IS NOT NULL) AND ("reward_terms_version"."benefit_kind" = 'custom') = ("reward_terms_version"."quantity" IS NOT NULL) AND ("reward_terms_version"."quantity" IS NULL OR "reward_terms_version"."quantity" BETWEEN 1 AND 1000000000) AND ("reward_terms_version"."validity_days" IS NULL OR ("reward_terms_version"."benefit_kind" = 'custom' AND "reward_terms_version"."validity_days" BETWEEN 1 AND 3650))),
	CONSTRAINT "reward_terms_cap_check" CHECK ("reward_terms_version"."max_rewards_per_beneficiary" IS NULL OR "reward_terms_version"."max_rewards_per_beneficiary" BETWEEN 1 AND 1000000),
	CONSTRAINT "reward_terms_duration_check" CHECK (("reward_terms_version"."duration_mode" = 'fixed' AND "reward_terms_version"."duration_months" IS NOT NULL AND "reward_terms_version"."duration_months" > 0) OR ("reward_terms_version"."duration_mode" IN ('once', 'lifetime') AND "reward_terms_version"."duration_months" IS NULL)),
	CONSTRAINT "reward_terms_policy_check" CHECK ("reward_terms_version"."rounding_policy" = 'half_up' AND "reward_terms_version"."refund_policy" = 'proportional' AND "reward_terms_version"."author" ~ '^(user|api_key):\S+$|^system:[a-z_]+$' AND length(btrim("reward_terms_version"."change_note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "reward_void" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"reward_id" text NOT NULL,
	"reason_code" text NOT NULL,
	"reason" text NOT NULL,
	"actor" text NOT NULL,
	"referral_void_id" text,
	"operation_key" text NOT NULL,
	CONSTRAINT "reward_void_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "reward_void_reward_unique" UNIQUE("project_id","reward_id"),
	CONSTRAINT "reward_void_operation_unique" UNIQUE("project_id","operation_key"),
	CONSTRAINT "reward_void_reason_check" CHECK (length(btrim("reward_void"."reason")) > 0),
	CONSTRAINT "reward_void_actor_check" CHECK ("reward_void"."actor" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"active_organization_id" text,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "source_namespace" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"provider" text NOT NULL,
	"account_key" text NOT NULL,
	CONSTRAINT "source_namespace_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "source_namespace_business_source_unique" UNIQUE("project_id","provider","account_key")
);
--> statement-breakpoint
CREATE TABLE "subscription" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"external_subscription_id" text NOT NULL,
	"commenced_at" timestamp with time zone,
	"start_fact_id" text,
	"start_fact_kind" text DEFAULT 'subscription.started' NOT NULL,
	"origin_referral_id" text,
	"origin_policy_version_id" text,
	"origin_reason" text,
	"origin_inputs" jsonb,
	"origin_state" text DEFAULT 'unresolved' NOT NULL,
	CONSTRAINT "subscription_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "subscription_participant_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "subscription_external_unique" UNIQUE("project_id","source_namespace_id","external_subscription_id"),
	CONSTRAINT "subscription_start_kind_check" CHECK ("subscription"."start_fact_kind" = 'subscription.started'),
	CONSTRAINT "subscription_origin_check" CHECK (("subscription"."origin_state" = 'unresolved' AND "subscription"."start_fact_id" IS NULL AND "subscription"."commenced_at" IS NULL AND "subscription"."origin_referral_id" IS NULL AND "subscription"."origin_policy_version_id" IS NULL AND "subscription"."origin_reason" IS NULL AND "subscription"."origin_inputs" IS NULL)
        OR ("subscription"."origin_state" IN ('attributed', 'unattributed') AND "subscription"."start_fact_id" IS NOT NULL AND "subscription"."commenced_at" IS NOT NULL AND "subscription"."origin_reason" IS NOT NULL AND "subscription"."origin_inputs" IS NOT NULL
          AND (("subscription"."origin_state" = 'attributed' AND "subscription"."origin_referral_id" IS NOT NULL AND "subscription"."origin_policy_version_id" IS NOT NULL) OR ("subscription"."origin_state" = 'unattributed' AND "subscription"."origin_referral_id" IS NULL))))
);
--> statement-breakpoint
CREATE TABLE "subscription_fact" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"subscription_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"source_fact_id" text NOT NULL,
	"kind" text NOT NULL,
	"commencement_phase" text,
	"actor_participant_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"normalized_facts" jsonb NOT NULL,
	"facts_hash" text NOT NULL,
	"qualifying" boolean NOT NULL,
	"processing_state" text DEFAULT 'pending' NOT NULL,
	"processing_reason" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_fact_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "subscription_fact_binding_unique" UNIQUE("project_id","id","participant_id","occurred_at"),
	CONSTRAINT "subscription_fact_start_target_unique" UNIQUE("project_id","id","participant_id","subscription_id","kind","occurred_at"),
	CONSTRAINT "subscription_fact_participant_unique" UNIQUE("project_id","id","participant_id"),
	CONSTRAINT "subscription_fact_subscription_unique" UNIQUE("project_id","id","participant_id","subscription_id"),
	CONSTRAINT "subscription_fact_source_unique" UNIQUE("project_id","source_namespace_id","source_fact_id"),
	CONSTRAINT "subscription_fact_commencement_check" CHECK (("subscription_fact"."kind" = 'subscription.started' AND "subscription_fact"."commencement_phase" IS NOT NULL AND "subscription_fact"."commencement_phase" IN ('trial', 'active')) OR ("subscription_fact"."kind" <> 'subscription.started' AND "subscription_fact"."commencement_phase" IS NULL)),
	CONSTRAINT "subscription_fact_processing_check" CHECK ("subscription_fact"."attempt_count" >= 0),
	CONSTRAINT "subscription_fact_processing_reason_check" CHECK (("subscription_fact"."processing_state" = 'complete' AND "subscription_fact"."processing_reason" IS NULL) OR ("subscription_fact"."processing_state" = 'pending' AND "subscription_fact"."processing_reason" IS NOT NULL AND "subscription_fact"."processing_reason" IN ('awaiting_attribution', 'fact_in_future', 'processing_error')))
);
--> statement-breakpoint
CREATE TABLE "subscription_fact_key" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"source_fact_id" text NOT NULL,
	"subscription_fact_id" text NOT NULL,
	"facts_hash" text NOT NULL,
	CONSTRAINT "subscription_fact_key_source_unique" UNIQUE("project_id","source_namespace_id","source_fact_id")
);
--> statement-breakpoint
CREATE TABLE "subscription_resource" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"subscription_id" text NOT NULL,
	"source_namespace_id" text NOT NULL,
	"external_provider_subscription_id" text NOT NULL,
	"mapping_fact_id" text NOT NULL,
	CONSTRAINT "subscription_resource_source_unique" UNIQUE("project_id","source_namespace_id","external_provider_subscription_id")
);
--> statement-breakpoint
CREATE TABLE "touch" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref_code_id" text NOT NULL,
	"enrollment_id" text NOT NULL,
	"participant_id" text NOT NULL,
	"program_id" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_key" text,
	"handoff_digest" text,
	"handle_id" text,
	"attached_at" timestamp with time zone,
	"event_id" text,
	"principal" text,
	"referral_link_id" text,
	CONSTRAINT "touch_program_unique" UNIQUE("project_id","id","program_id"),
	CONSTRAINT "touch_referral_target_unique" UNIQUE("project_id","id","kind","enrollment_id"),
	CONSTRAINT "touch_handle_touch_unique" UNIQUE("project_id","handle_id","id"),
	CONSTRAINT "touch_source_unique" UNIQUE("project_id","source_key"),
	CONSTRAINT "touch_handoff_unique" UNIQUE("project_id","handoff_digest"),
	CONSTRAINT "touch_kind_check" CHECK (("touch"."kind" = 'click') = ("touch"."source_key" IS NOT NULL) AND ("touch"."kind" = 'click') = ("touch"."handoff_digest" IS NOT NULL) AND ("touch"."kind" = 'click' OR "touch"."handle_id" IS NULL) AND ("touch"."handle_id" IS NULL) = ("touch"."attached_at" IS NULL) AND ("touch"."kind" = 'code') = ("touch"."event_id" IS NOT NULL) AND ("touch"."kind" = 'recorded') = ("touch"."principal" IS NOT NULL) AND ("touch"."kind" = 'click' OR "touch"."referral_link_id" IS NULL)),
	CONSTRAINT "touch_source_check" CHECK (("touch"."source_key" IS NULL OR length(btrim("touch"."source_key")) > 0) AND ("touch"."handoff_digest" IS NULL OR length(btrim("touch"."handoff_digest")) > 0)),
	CONSTRAINT "touch_principal_check" CHECK ("touch"."principal" IS NULL OR "touch"."principal" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean NOT NULL,
	"image" text,
	"last_active_organization_id" text,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_delivery" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"endpoint_id" text NOT NULL,
	"event_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_status_code" integer,
	"last_error" text,
	CONSTRAINT "webhook_delivery_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "webhook_delivery_event_unique" UNIQUE("project_id","endpoint_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "webhook_delivery_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"delivery_id" text NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"status_code" integer,
	"error" text,
	CONSTRAINT "webhook_delivery_attempt_duration_check" CHECK ("webhook_delivery_attempt"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoint" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"secret" text NOT NULL,
	"previous_secret" text,
	"previous_secret_expires_at" timestamp with time zone,
	"event_types" text[] NOT NULL,
	"api_version" text NOT NULL,
	"fulfillment_mode" text DEFAULT 'on_delivery' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "webhook_endpoint_project_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "webhook_endpoint_event_types_check" CHECK (cardinality("webhook_endpoint"."event_types") > 0),
	CONSTRAINT "webhook_endpoint_creator_check" CHECK ("webhook_endpoint"."created_by" ~ '^(user|api_key):\S+$|^system:[a-z_]+$')
);
--> statement-breakpoint
CREATE TABLE "webhook_event" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"project_id" text NOT NULL,
	"type" text NOT NULL,
	"api_version" text NOT NULL,
	"subject_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"transaction_id" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"sequence" bigint GENERATED ALWAYS AS IDENTITY (sequence name "webhook_event_sequence_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "webhook_event_project_id_unique" UNIQUE("project_id","id")
);
--> statement-breakpoint
CREATE TABLE "workspace" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"slug" text,
	"logo" text,
	"metadata" text,
	CONSTRAINT "workspace_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "workspace_member" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition" ADD CONSTRAINT "acquisition_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition" ADD CONSTRAINT "acquisition_attribution_fk" FOREIGN KEY ("project_id","conversion_attribution_id","event_id","participant_id") REFERENCES "public"."conversion_attribution"("project_id","id","event_id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition" ADD CONSTRAINT "acquisition_event_fk" FOREIGN KEY ("project_id","event_id","participant_id") REFERENCES "public"."event"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apikey" ADD CONSTRAINT "apikey_reference_id_workspace_id_fk" FOREIGN KEY ("reference_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribution_policy_version" ADD CONSTRAINT "attribution_policy_version_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_rule_fk" FOREIGN KEY ("project_id","rule_id","program_id","beneficiary_role") REFERENCES "public"."benefit_rule"("project_id","id","program_id","beneficiary_role") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_anchor_event_fk" FOREIGN KEY ("project_id","anchor_event_id","participant_id","anchor_at") REFERENCES "public"."event"("project_id","id","participant_id","occurred_at") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_claim_event_fk" FOREIGN KEY ("project_id","once_claim_event_id","participant_id") REFERENCES "public"."event"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_allowance" ADD CONSTRAINT "benefit_allowance_history_fk" FOREIGN KEY ("project_id","anchor_history_evidence_id","participant_id") REFERENCES "public"."paid_history_evidence"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_cap_usage" ADD CONSTRAINT "benefit_cap_usage_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_cap_usage" ADD CONSTRAINT "benefit_cap_usage_rule_fk" FOREIGN KEY ("project_id","rule_id") REFERENCES "public"."benefit_rule"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_cap_usage" ADD CONSTRAINT "benefit_cap_usage_participant_fk" FOREIGN KEY ("project_id","beneficiary_participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_rule" ADD CONSTRAINT "benefit_rule_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_rule" ADD CONSTRAINT "benefit_rule_program_fk" FOREIGN KEY ("project_id","program_id") REFERENCES "public"."program"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "benefit_rule" ADD CONSTRAINT "benefit_rule_program_kind_fk" FOREIGN KEY ("project_id","program_id","program_kind") REFERENCES "public"."program"("project_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_attribution" ADD CONSTRAINT "conversion_attribution_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_attribution" ADD CONSTRAINT "conversion_attribution_event_fk" FOREIGN KEY ("project_id","event_id","participant_id") REFERENCES "public"."event"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_attribution" ADD CONSTRAINT "conversion_attribution_referral_fk" FOREIGN KEY ("project_id","referral_id","participant_id","referrer_participant_id","enrollment_id","program_id") REFERENCES "public"."referral"("project_id","id","referee_participant_id","referrer_participant_id","enrollment_id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_attribution" ADD CONSTRAINT "conversion_attribution_subscription_fk" FOREIGN KEY ("project_id","subscription_id","participant_id") REFERENCES "public"."subscription"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_attribution" ADD CONSTRAINT "conversion_attribution_policy_fk" FOREIGN KEY ("project_id","policy_version_id") REFERENCES "public"."attribution_policy_version"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_unit" ADD CONSTRAINT "custom_unit_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_evaluation_fk" FOREIGN KEY ("project_id","evaluation_id","participant_id","program_id","rule_id","terms_version_id","beneficiary_role") REFERENCES "public"."reward_evaluation"("project_id","id","participant_id","program_id","rule_id","terms_version_id","beneficiary_role") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_evaluation_allowance_fk" FOREIGN KEY ("project_id","evaluation_id","allowance_id") REFERENCES "public"."reward_evaluation"("project_id","id","allowance_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_terms_fk" FOREIGN KEY ("project_id","terms_version_id","rule_id","program_id","beneficiary_role","benefit_kind") REFERENCES "public"."reward_terms_version"("project_id","id","rule_id","program_id","beneficiary_role","benefit_kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_beneficiary_fk" FOREIGN KEY ("project_id","beneficiary_participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earned_reward" ADD CONSTRAINT "earned_reward_purchase_fk" FOREIGN KEY ("project_id","purchase_id","participant_id") REFERENCES "public"."purchase"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_actor_fk" FOREIGN KEY ("project_id","actor_participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handle" ADD CONSTRAINT "handle_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handle" ADD CONSTRAINT "handle_replaces_fk" FOREIGN KEY ("project_id","replaces_handle_id") REFERENCES "public"."handle"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identification" ADD CONSTRAINT "identification_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identification" ADD CONSTRAINT "identification_handle_fk" FOREIGN KEY ("project_id","handle_id") REFERENCES "public"."handle"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identification" ADD CONSTRAINT "identification_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identification" ADD CONSTRAINT "identification_reference_fk" FOREIGN KEY ("project_id","reference_id") REFERENCES "public"."reference"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_receipt" ADD CONSTRAINT "intake_receipt_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_receipt" ADD CONSTRAINT "intake_receipt_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_receipt" ADD CONSTRAINT "intake_receipt_event_fk" FOREIGN KEY ("project_id","event_id","participant_id") REFERENCES "public"."event"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_receipt" ADD CONSTRAINT "intake_receipt_subscription_fact_fk" FOREIGN KEY ("project_id","subscription_fact_id","participant_id") REFERENCES "public"."subscription_fact"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organization_id_workspace_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_evidence" ADD CONSTRAINT "paid_history_evidence_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_evidence" ADD CONSTRAINT "paid_history_evidence_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_evidence" ADD CONSTRAINT "paid_history_evidence_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_evidence" ADD CONSTRAINT "paid_history_evidence_supersedes_fk" FOREIGN KEY ("project_id","supersedes_evidence_id","participant_id") REFERENCES "public"."paid_history_evidence"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_namespace" ADD CONSTRAINT "paid_history_namespace_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_namespace" ADD CONSTRAINT "paid_history_namespace_evidence_fk" FOREIGN KEY ("project_id","evidence_id") REFERENCES "public"."paid_history_evidence"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_history_namespace" ADD CONSTRAINT "paid_history_namespace_source_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participant" ADD CONSTRAINT "participant_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participant_rekey" ADD CONSTRAINT "participant_rekey_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participant_rekey" ADD CONSTRAINT "participant_rekey_participant_fk" FOREIGN KEY ("project_id","participant_id","kind") REFERENCES "public"."participant"("project_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program" ADD CONSTRAINT "program_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_delivery_settings" ADD CONSTRAINT "program_delivery_settings_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_delivery_settings" ADD CONSTRAINT "program_delivery_settings_program_fk" FOREIGN KEY ("project_id","program_id") REFERENCES "public"."program"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_enrollment" ADD CONSTRAINT "program_enrollment_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_enrollment" ADD CONSTRAINT "program_enrollment_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_enrollment" ADD CONSTRAINT "program_enrollment_program_fk" FOREIGN KEY ("project_id","program_id") REFERENCES "public"."program"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_live_project_fk" FOREIGN KEY ("workspace_id","live_project_id") REFERENCES "public"."project"("workspace_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_secret" ADD CONSTRAINT "project_secret_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_event_fk" FOREIGN KEY ("project_id","event_id","participant_id","source_namespace_id","event_type","paid_at") REFERENCES "public"."event"("project_id","id","participant_id","source_namespace_id","type","occurred_at") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_subscription_fk" FOREIGN KEY ("project_id","subscription_id","participant_id") REFERENCES "public"."subscription"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_adjustment" ADD CONSTRAINT "purchase_adjustment_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_adjustment" ADD CONSTRAINT "purchase_adjustment_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_adjustment" ADD CONSTRAINT "purchase_adjustment_purchase_fk" FOREIGN KEY ("project_id","purchase_id","source_namespace_id","resource_type","external_resource_id","currency") REFERENCES "public"."purchase"("project_id","id","source_namespace_id","resource_type","external_resource_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_adjustment" ADD CONSTRAINT "purchase_adjustment_reversal_fk" FOREIGN KEY ("project_id","reverses_adjustment_id","source_namespace_id","resource_type","external_resource_id","currency") REFERENCES "public"."purchase_adjustment"("project_id","id","source_namespace_id","resource_type","external_resource_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference" ADD CONSTRAINT "reference_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reference" ADD CONSTRAINT "reference_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_referee_fk" FOREIGN KEY ("project_id","referee_participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_enrollment_fk" FOREIGN KEY ("project_id","enrollment_id","referrer_participant_id","program_id") REFERENCES "public"."program_enrollment"("project_id","id","participant_id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_touch_fk" FOREIGN KEY ("project_id","touch_id","touch_kind","enrollment_id") REFERENCES "public"."touch"("project_id","id","kind","enrollment_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_event_fk" FOREIGN KEY ("project_id","binding_event_id","referee_participant_id","binding_occurred_at") REFERENCES "public"."event"("project_id","id","participant_id","occurred_at") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_fact_fk" FOREIGN KEY ("project_id","binding_subscription_fact_id","referee_participant_id","binding_occurred_at") REFERENCES "public"."subscription_fact"("project_id","id","participant_id","occurred_at") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_policy_fk" FOREIGN KEY ("project_id","policy_version_id") REFERENCES "public"."attribution_policy_version"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_program_fk" FOREIGN KEY ("project_id","program_id","program_kind") REFERENCES "public"."program"("project_id","id","kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_link" ADD CONSTRAINT "referral_link_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_link" ADD CONSTRAINT "referral_link_ref_code_fk" FOREIGN KEY ("project_id","ref_code_id") REFERENCES "public"."referral_code"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_void" ADD CONSTRAINT "referral_void_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_void" ADD CONSTRAINT "referral_void_referral_fk" FOREIGN KEY ("project_id","referral_id") REFERENCES "public"."referral"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_adjustment" ADD CONSTRAINT "reward_adjustment_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_adjustment" ADD CONSTRAINT "reward_adjustment_operation_fk" FOREIGN KEY ("project_id","purchase_adjustment_id","purchase_id","currency") REFERENCES "public"."purchase_adjustment"("project_id","id","purchase_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_adjustment" ADD CONSTRAINT "reward_adjustment_reward_fk" FOREIGN KEY ("project_id","reward_id","purchase_id","currency") REFERENCES "public"."earned_reward"("project_id","id","purchase_id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_evaluation" ADD CONSTRAINT "reward_evaluation_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_evaluation" ADD CONSTRAINT "reward_evaluation_event_fk" FOREIGN KEY ("project_id","event_id","participant_id") REFERENCES "public"."event"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_evaluation" ADD CONSTRAINT "reward_evaluation_decision_fk" FOREIGN KEY ("project_id","conversion_attribution_id","event_id","participant_id","program_id") REFERENCES "public"."conversion_attribution"("project_id","id","event_id","participant_id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_evaluation" ADD CONSTRAINT "reward_evaluation_terms_fk" FOREIGN KEY ("project_id","terms_version_id","rule_id","program_id","beneficiary_role") REFERENCES "public"."reward_terms_version"("project_id","id","rule_id","program_id","beneficiary_role") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_evaluation" ADD CONSTRAINT "reward_evaluation_allowance_fk" FOREIGN KEY ("project_id","allowance_id","participant_id","program_id","rule_id","beneficiary_role") REFERENCES "public"."benefit_allowance"("project_id","id","participant_id","program_id","rule_id","beneficiary_role") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_fulfillment" ADD CONSTRAINT "reward_fulfillment_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_fulfillment" ADD CONSTRAINT "reward_fulfillment_reward_fk" FOREIGN KEY ("project_id","reward_id","benefit_kind") REFERENCES "public"."earned_reward"("project_id","id","benefit_kind") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_fulfillment_change" ADD CONSTRAINT "reward_fulfillment_change_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_fulfillment_change" ADD CONSTRAINT "reward_fulfillment_change_fulfillment_fk" FOREIGN KEY ("project_id","fulfillment_id","reward_id") REFERENCES "public"."reward_fulfillment"("project_id","id","reward_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_terms_version" ADD CONSTRAINT "reward_terms_version_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_terms_version" ADD CONSTRAINT "reward_terms_rule_fk" FOREIGN KEY ("project_id","rule_id","program_id","beneficiary_role") REFERENCES "public"."benefit_rule"("project_id","id","program_id","beneficiary_role") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_terms_version" ADD CONSTRAINT "reward_terms_custom_unit_fk" FOREIGN KEY ("project_id","custom_unit_id") REFERENCES "public"."custom_unit"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_void" ADD CONSTRAINT "reward_void_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_void" ADD CONSTRAINT "reward_void_reward_fk" FOREIGN KEY ("project_id","reward_id") REFERENCES "public"."earned_reward"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward_void" ADD CONSTRAINT "reward_void_referral_void_fk" FOREIGN KEY ("project_id","referral_void_id") REFERENCES "public"."referral_void"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_namespace" ADD CONSTRAINT "source_namespace_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_source_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_participant_fk" FOREIGN KEY ("project_id","participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_start_fact_fk" FOREIGN KEY ("project_id","start_fact_id","participant_id","id","start_fact_kind","commenced_at") REFERENCES "public"."subscription_fact"("project_id","id","participant_id","subscription_id","kind","occurred_at") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_origin_referral_fk" FOREIGN KEY ("project_id","origin_referral_id","participant_id") REFERENCES "public"."referral"("project_id","id","referee_participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_origin_policy_fk" FOREIGN KEY ("project_id","origin_policy_version_id") REFERENCES "public"."attribution_policy_version"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact" ADD CONSTRAINT "subscription_fact_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact" ADD CONSTRAINT "subscription_fact_subscription_fk" FOREIGN KEY ("project_id","subscription_id","participant_id") REFERENCES "public"."subscription"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact" ADD CONSTRAINT "subscription_fact_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact" ADD CONSTRAINT "subscription_fact_actor_fk" FOREIGN KEY ("project_id","actor_participant_id") REFERENCES "public"."participant"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact_key" ADD CONSTRAINT "subscription_fact_key_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact_key" ADD CONSTRAINT "subscription_fact_key_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_fact_key" ADD CONSTRAINT "subscription_fact_key_target_fk" FOREIGN KEY ("project_id","subscription_fact_id","participant_id") REFERENCES "public"."subscription_fact"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_resource" ADD CONSTRAINT "subscription_resource_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_resource" ADD CONSTRAINT "subscription_resource_namespace_fk" FOREIGN KEY ("project_id","source_namespace_id") REFERENCES "public"."source_namespace"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_resource" ADD CONSTRAINT "subscription_resource_subscription_fk" FOREIGN KEY ("project_id","subscription_id","participant_id") REFERENCES "public"."subscription"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_resource" ADD CONSTRAINT "subscription_resource_mapping_fact_fk" FOREIGN KEY ("project_id","mapping_fact_id","participant_id","subscription_id") REFERENCES "public"."subscription_fact"("project_id","id","participant_id","subscription_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_ref_code_fk" FOREIGN KEY ("project_id","ref_code_id","participant_id") REFERENCES "public"."referral_code"("project_id","id","participant_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_ref_code_program_fk" FOREIGN KEY ("project_id","ref_code_id","program_id") REFERENCES "public"."referral_code"("project_id","id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_enrollment_fk" FOREIGN KEY ("project_id","enrollment_id","participant_id","program_id") REFERENCES "public"."program_enrollment"("project_id","id","participant_id","program_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_handle_fk" FOREIGN KEY ("project_id","handle_id") REFERENCES "public"."handle"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_event_fk" FOREIGN KEY ("project_id","event_id") REFERENCES "public"."event"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "touch" ADD CONSTRAINT "touch_referral_link_fk" FOREIGN KEY ("project_id","referral_link_id","ref_code_id") REFERENCES "public"."referral_link"("project_id","id","ref_code_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_endpoint_fk" FOREIGN KEY ("project_id","endpoint_id") REFERENCES "public"."webhook_endpoint"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery" ADD CONSTRAINT "webhook_delivery_event_fk" FOREIGN KEY ("project_id","event_id") REFERENCES "public"."webhook_event"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery_attempt" ADD CONSTRAINT "webhook_delivery_attempt_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_delivery_attempt" ADD CONSTRAINT "webhook_delivery_attempt_delivery_fk" FOREIGN KEY ("project_id","delivery_id") REFERENCES "public"."webhook_delivery"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoint" ADD CONSTRAINT "webhook_endpoint_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member" ADD CONSTRAINT "workspace_member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apikey_key_idx" ON "apikey" USING btree ("key");--> statement-breakpoint
CREATE INDEX "apikey_reference_id_idx" ON "apikey" USING btree ("reference_id");--> statement-breakpoint
CREATE UNIQUE INDEX "benefit_rule_primary_slot" ON "benefit_rule" USING btree ("project_id","program_id","event_type","beneficiary_role") WHERE "benefit_rule"."purpose" = 'primary';--> statement-breakpoint
CREATE INDEX "earned_reward_purchase_idx" ON "earned_reward" USING btree ("project_id","purchase_id");--> statement-breakpoint
CREATE INDEX "earned_reward_created_idx" ON "earned_reward" USING btree ("project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "earned_reward_program_idx" ON "earned_reward" USING btree ("project_id","program_id","benefit_kind");--> statement-breakpoint
CREATE INDEX "earned_reward_beneficiary_created_idx" ON "earned_reward" USING btree ("project_id","beneficiary_participant_id","program_id","created_at" DESC NULLS FIRST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "event_signup_unique" ON "event" USING btree ("project_id","participant_id") WHERE "event"."type" = 'signup';--> statement-breakpoint
CREATE INDEX "event_pending_idx" ON "event" USING btree ("next_attempt_at","id") WHERE "event"."processing_state" = 'pending';--> statement-breakpoint
CREATE INDEX "event_participant_pending_idx" ON "event" USING btree ("project_id","participant_id") WHERE "event"."processing_state" = 'pending';--> statement-breakpoint
CREATE INDEX "event_participant_created_idx" ON "event" USING btree ("project_id","participant_id","created_at" DESC NULLS FIRST,"id");--> statement-breakpoint
CREATE INDEX "event_provider_subscription_idx" ON "event" USING btree (("normalized_facts"->'purchase'->>'externalProviderSubscriptionId')) WHERE ("event"."normalized_facts"->'purchase'->>'externalProviderSubscriptionId') IS NOT NULL;--> statement-breakpoint
CREATE INDEX "identification_participant_idx" ON "identification" USING btree ("project_id","participant_id") WHERE "identification"."participant_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "identification_reference_idx" ON "identification" USING btree ("project_id","reference_id") WHERE "identification"."reference_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "paid_history_evidence_participant_idx" ON "paid_history_evidence" USING btree ("project_id","participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participant_external_unique" ON "participant" USING btree ("project_id","kind","external_id") WHERE "participant"."external_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "participant_project_created_idx" ON "participant" USING btree ("project_id","created_at" DESC NULLS FIRST,"id");--> statement-breakpoint
CREATE INDEX "participant_rekey_participant_idx" ON "participant_rekey" USING btree ("project_id","participant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "program_enrollment_one_open_unique" ON "program_enrollment" USING btree ("project_id","participant_id","program_id") WHERE "program_enrollment"."ends_at" IS NULL;--> statement-breakpoint
CREATE INDEX "project_workspace_id_idx" ON "project" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "project_secret_project_id_idx" ON "project_secret" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "purchase_participant_paid_idx" ON "purchase" USING btree ("project_id","participant_id","paid_at");--> statement-breakpoint
CREATE INDEX "purchase_adjustment_pending_idx" ON "purchase_adjustment" USING btree ("next_attempt_at","id") WHERE "purchase_adjustment"."processing_state" = 'pending';--> statement-breakpoint
CREATE INDEX "purchase_adjustment_target_idx" ON "purchase_adjustment" USING btree ("project_id","source_namespace_id","resource_type","external_resource_id");--> statement-breakpoint
CREATE INDEX "rate_limit_last_request_idx" ON "rate_limit" USING btree ("last_request");--> statement-breakpoint
CREATE INDEX "reference_participant_idx" ON "reference" USING btree ("project_id","participant_id") WHERE "reference"."participant_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "referral_program_bound_idx" ON "referral" USING btree ("project_id","program_id","binding_occurred_at");--> statement-breakpoint
CREATE INDEX "referral_referrer_created_idx" ON "referral" USING btree ("project_id","referrer_participant_id","created_at" DESC NULLS FIRST,"id");--> statement-breakpoint
CREATE INDEX "request_limit_reset_at_idx" ON "request_limit" USING btree ("reset_at");--> statement-breakpoint
CREATE INDEX "reward_adjustment_purchase_idx" ON "reward_adjustment" USING btree ("project_id","purchase_id");--> statement-breakpoint
CREATE INDEX "reward_adjustment_reward_idx" ON "reward_adjustment" USING btree ("project_id","reward_id");--> statement-breakpoint
CREATE INDEX "reward_fulfillment_method_idx" ON "reward_fulfillment" USING btree ("project_id","method","status");--> statement-breakpoint
CREATE INDEX "reward_fulfillment_change_reward_idx" ON "reward_fulfillment_change" USING btree ("project_id","reward_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_fact_commencement_unique" ON "subscription_fact" USING btree ("project_id","subscription_id") WHERE "subscription_fact"."kind" = 'subscription.started';--> statement-breakpoint
CREATE INDEX "subscription_fact_pending_idx" ON "subscription_fact" USING btree ("next_attempt_at","id") WHERE "subscription_fact"."processing_state" = 'pending';--> statement-breakpoint
CREATE INDEX "subscription_fact_participant_pending_idx" ON "subscription_fact" USING btree ("project_id","participant_id") WHERE "subscription_fact"."processing_state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "touch_ref_code_event_unique" ON "touch" USING btree ("project_id","event_id") WHERE "touch"."kind" = 'code';--> statement-breakpoint
CREATE INDEX "touch_participant_click_idx" ON "touch" USING btree ("project_id","participant_id","program_id") WHERE "touch"."kind" = 'click';--> statement-breakpoint
CREATE INDEX "touch_referral_link_idx" ON "touch" USING btree ("project_id","referral_link_id") WHERE "touch"."referral_link_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "webhook_delivery_due_idx" ON "webhook_delivery" USING btree ("next_attempt_at") WHERE "webhook_delivery"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "webhook_delivery_project_idx" ON "webhook_delivery" USING btree ("project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "webhook_delivery_attempt_delivery_idx" ON "webhook_delivery_attempt" USING btree ("project_id","delivery_id","attempted_at");--> statement-breakpoint
CREATE INDEX "webhook_event_feed_idx" ON "webhook_event" USING btree ("project_id","transaction_id","sequence");--> statement-breakpoint
CREATE INDEX "webhook_event_subject_idx" ON "webhook_event" USING btree ("project_id","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_member_workspace_id_user_id_unique" ON "workspace_member" USING btree ("workspace_id","user_id");