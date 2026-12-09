-- Guards that the schema definition cannot express: the btree_gist extension,
-- the exclusion constraint of enrollments, and the functions and triggers that
-- keep accepted history immutable.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
-- The enrollments of one participant in one Program never overlap.
ALTER TABLE "program_enrollment" ADD CONSTRAINT "program_enrollment_no_overlap" EXCLUDE USING gist ("project_id" WITH =, "participant_id" WITH =, "program_id" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&);
--> statement-breakpoint
-- Project boundary and environments. A Project keeps its Workspace, slug,
-- environment, and Live Project; a Sandbox links to a Live Project, and each
-- Live Project has its Sandbox.
CREATE FUNCTION guard_project_boundary() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.workspace_id, NEW.slug, NEW.environment, NEW.live_project_id)
    IS DISTINCT FROM ROW(OLD.workspace_id, OLD.slug, OLD.environment, OLD.live_project_id) THEN
    RAISE EXCEPTION 'Project Workspace, slug, environment, and Live Project are immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION guard_project_live_target() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A BEFORE trigger cannot see its own row, so a self link is checked apart.
  IF NEW.live_project_id = NEW.id OR (NEW.live_project_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM project WHERE id = NEW.live_project_id AND environment <> 'live'
  )) THEN
    RAISE EXCEPTION 'A Sandbox Project must link to a Live Project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION require_project_sandbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.environment = 'live' AND NOT EXISTS (
    SELECT 1 FROM project WHERE live_project_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'A Live Project requires its Sandbox Project' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' AND OLD.environment = 'sandbox' AND EXISTS (
    SELECT 1 FROM project WHERE id = OLD.live_project_id
  ) THEN
    RAISE EXCEPTION 'A Sandbox Project is deleted only with its Live Project' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Identity. An identity row keeps its ID and Project. A participant keeps its
-- kind, and its external ID changes only through a participant_rekey row; a
-- retired external ID never names another participant.
CREATE FUNCTION guard_referral_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id, NEW.project_id) IS DISTINCT FROM ROW(OLD.id, OLD.project_id) THEN
    RAISE EXCEPTION 'Identity and Project cannot be reassigned on %', TG_TABLE_NAME
      USING ERRCODE = '23514';
  END IF;

  CASE TG_TABLE_NAME
    -- The kind is fixed. The external ID changes only through its rekey.
    WHEN 'participant' THEN
      IF NEW.kind IS DISTINCT FROM OLD.kind
        OR (NEW.external_id IS DISTINCT FROM OLD.external_id
          AND NOT EXISTS (
            SELECT 1 FROM participant_rekey r
            WHERE r.project_id = OLD.project_id
              AND r.participant_id = OLD.id
              AND r.previous_external_id = OLD.external_id
              AND r.new_external_id = NEW.external_id
          )) THEN
        RAISE EXCEPTION 'Participant kind and external ID are immutable'
          USING ERRCODE = '23514';
      END IF;
    WHEN 'program_enrollment' THEN
      IF ROW(NEW.participant_id, NEW.program_id, NEW.starts_at) IS DISTINCT FROM ROW(OLD.participant_id, OLD.program_id, OLD.starts_at)
        OR (OLD.ends_at IS NOT NULL AND NEW.ends_at IS DISTINCT FROM OLD.ends_at) THEN
        RAISE EXCEPTION 'Enrollment identity, start, and closed end are immutable' USING ERRCODE = '23514';
      END IF;
    WHEN 'source_namespace' THEN
      IF ROW(NEW.provider, NEW.account_key) IS DISTINCT FROM ROW(OLD.provider, OLD.account_key) THEN
        RAISE EXCEPTION 'Source namespace identity is immutable' USING ERRCODE = '23514';
      END IF;
  END CASE;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION lock_participant_external_id(project_id text, kind text, external_id text) RETURNS void LANGUAGE sql AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('participant-external:' || project_id || ':' || kind || ':' || external_id, 0));
$$;
--> statement-breakpoint
CREATE FUNCTION participant_retired_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lock_participant_external_id(NEW.project_id, NEW.kind, NEW.external_id);
  IF EXISTS (
    SELECT 1 FROM participant_rekey r
    WHERE r.project_id = NEW.project_id AND r.kind = NEW.kind
      AND r.previous_external_id = NEW.external_id
  ) THEN
    RAISE EXCEPTION 'A participant rekey retired this external ID'
      USING ERRCODE = '23505', CONSTRAINT = 'participant_rekey_previous_unique';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_participant_rekey() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM lock_participant_external_id(NEW.project_id, NEW.kind, least(NEW.previous_external_id, NEW.new_external_id));
  PERFORM lock_participant_external_id(NEW.project_id, NEW.kind, greatest(NEW.previous_external_id, NEW.new_external_id));
  IF NOT EXISTS (
    SELECT 1 FROM participant p
    WHERE p.project_id = NEW.project_id AND p.id = NEW.participant_id
      AND p.external_id = NEW.previous_external_id
  ) THEN
    RAISE EXCEPTION 'A rekey renames a participant from its current external ID'
      USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM participant p
    WHERE p.project_id = NEW.project_id AND p.kind = NEW.kind
      AND p.external_id = NEW.new_external_id
  ) OR EXISTS (
    SELECT 1 FROM participant_rekey r
    WHERE r.project_id = NEW.project_id AND r.kind = NEW.kind
      AND r.previous_external_id = NEW.new_external_id
  ) THEN
    RAISE EXCEPTION 'A participant holds or retired the new external ID'
      USING ERRCODE = '23505', CONSTRAINT = 'participant_rekey_previous_unique';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Intake. Accepted facts are append-only; only their processing columns and
-- the label of a benefit rule change.
CREATE FUNCTION protect_intake_fact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE mutable_columns text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Accepted % history cannot be deleted', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  mutable_columns := CASE
    WHEN TG_TABLE_NAME IN ('event', 'subscription_fact')
      THEN ARRAY['processing_state', 'processing_reason', 'attempt_count', 'next_attempt_at', 'updated_at']
    WHEN TG_TABLE_NAME = 'benefit_rule' THEN ARRAY['name', 'updated_at']
    ELSE ARRAY[]::text[] END;
  IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
    RAISE EXCEPTION 'Accepted % facts are immutable', TG_TABLE_NAME USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_purchase_event_key() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM event e WHERE e.project_id = NEW.project_id AND e.id = NEW.event_id
    AND e.source_event_id = NEW.resource_type || '-paid:' || NEW.external_resource_id) THEN
    RAISE EXCEPTION 'Purchase requires its canonical invoice/order Event key' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_subscription_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.id, NEW.project_id, NEW.participant_id, NEW.external_subscription_id)
    IS DISTINCT FROM ROW(OLD.id, OLD.project_id, OLD.participant_id, OLD.external_subscription_id)
    OR (OLD.commenced_at IS NOT NULL AND NEW.commenced_at IS DISTINCT FROM OLD.commenced_at) THEN
    RAISE EXCEPTION 'Subscription identity and established commencement are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_subscription_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Subscription origin history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.origin_state <> 'unresolved'
    AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'Finalized Subscription origin is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.origin_state = 'attributed' AND NOT EXISTS (
    SELECT 1 FROM referral r
    WHERE r.project_id = NEW.project_id AND r.id = NEW.origin_referral_id
      AND r.referee_participant_id = NEW.participant_id AND r.binding_occurred_at <= NEW.commenced_at
  ) THEN
    RAISE EXCEPTION 'Subscription origin requires a Referral effective at commencement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_purchase_adjustment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Accepted PurchaseAdjustment history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['purchase_id', 'application_sequence', 'processing_state', 'processing_reason', 'attempt_count', 'next_attempt_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['purchase_id', 'application_sequence', 'processing_state', 'processing_reason', 'attempt_count', 'next_attempt_at', 'updated_at'])
      OR (OLD.purchase_id IS NOT NULL AND NEW.purchase_id IS DISTINCT FROM OLD.purchase_id)
      OR (OLD.processing_state = 'complete' AND ROW(NEW.processing_state, NEW.application_sequence) IS DISTINCT FROM ROW(OLD.processing_state, OLD.application_sequence)) THEN
      RAISE EXCEPTION 'Accepted adjustment input, established Purchase, and application order are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.kind = 'restoration' AND NOT EXISTS (
    SELECT 1 FROM purchase_adjustment debit WHERE debit.project_id = NEW.project_id
      AND debit.id = NEW.reverses_adjustment_id AND debit.kind IN ('refund', 'dispute_loss', 'cancellation')
      AND debit.eligible_base_delta_minor < 0
  ) THEN
    RAISE EXCEPTION 'Restoration must reference an original debit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Attribution. A touch attaches once to an open handle, a reference resolves
-- once, and a referral binds to a Subscription only at its commencement.
CREATE FUNCTION lock_identified_handle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM handle h
    WHERE h.project_id = NEW.project_id AND h.id = NEW.handle_id FOR UPDATE;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Touch history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.handle_id IS NOT NULL OR NEW.handle_id IS NULL
    OR (to_jsonb(NEW) - ARRAY['handle_id', 'attached_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['handle_id', 'attached_at', 'updated_at'])) THEN
    RAISE EXCEPTION 'A touch is immutable except for one attachment to a handle' USING ERRCODE = '23514';
  END IF;
  IF NEW.handle_id IS NOT NULL THEN
    PERFORM 1 FROM handle h
      WHERE h.project_id = NEW.project_id AND h.id = NEW.handle_id FOR SHARE;
    IF EXISTS (
      SELECT 1 FROM identification i
      WHERE i.project_id = NEW.project_id AND i.handle_id = NEW.handle_id
    ) THEN
      RAISE EXCEPTION 'An identified handle takes no more clicks' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Reference history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF OLD.resolved_at IS NOT NULL
    OR (to_jsonb(NEW) - ARRAY['participant_id', 'resolved_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['participant_id', 'resolved_at', 'updated_at'])
    OR NEW.resolved_at > OLD.expires_at THEN
    RAISE EXCEPTION 'A reference resolves once, before it expires, and is otherwise immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_referral_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.binding_subscription_fact_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM subscription_fact f
    WHERE f.project_id = NEW.project_id AND f.id = NEW.binding_subscription_fact_id
      AND f.kind = 'subscription.started'
  ) THEN
    RAISE EXCEPTION 'Referral binding requires Subscription commencement' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_acquisition_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Acquisition history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['conversion_attribution_id', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['conversion_attribution_id', 'updated_at'])
    OR (OLD.conversion_attribution_id IS NOT NULL AND NEW.conversion_attribution_id IS DISTINCT FROM OLD.conversion_attribution_id) THEN
    RAISE EXCEPTION 'Acquisition fact and finalized result are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Reward accounting. Terms, allowances, evaluations, Rewards, and their
-- adjustments keep the history that produced them.
CREATE FUNCTION protect_custom_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
    RAISE EXCEPTION 'A custom unit stays in its Project' USING ERRCODE = '23514';
  END IF;
  IF NEW.key IS DISTINCT FROM OLD.key AND EXISTS (
    SELECT 1 FROM reward_terms_version WHERE project_id = OLD.project_id AND custom_unit_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'The key of a custom unit that terms use is fixed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_reward_terms_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.custom_unit_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM custom_unit WHERE project_id = NEW.project_id AND id = NEW.custom_unit_id AND archived_at IS NOT NULL
  ) AND NOT EXISTS (
    SELECT 1 FROM reward_terms_version WHERE project_id = NEW.project_id AND rule_id = NEW.rule_id AND custom_unit_id = NEW.custom_unit_id
  ) THEN
    RAISE EXCEPTION 'New terms cannot use an archived custom unit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION protect_benefit_allowance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Benefit allowance history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF ROW(NEW.id, NEW.project_id, NEW.participant_id, NEW.program_id, NEW.rule_id, NEW.beneficiary_role, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id, OLD.project_id, OLD.participant_id, OLD.program_id, OLD.rule_id, OLD.beneficiary_role, OLD.created_at)
      OR (OLD.anchor_state = 'finalized' AND
        (to_jsonb(NEW) - ARRAY['once_claim_event_id', 'updated_at']) IS DISTINCT FROM
        (to_jsonb(OLD) - ARRAY['once_claim_event_id', 'updated_at']))
      OR (OLD.once_claim_event_id IS NOT NULL AND NEW.once_claim_event_id IS DISTINCT FROM OLD.once_claim_event_id) THEN
      RAISE EXCEPTION 'Allowance identity, finalized anchor, and existing claim are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  -- A referrer or referee allowance belongs to the referee of a Referral; a
  -- subject allowance needs none. The identity is frozen above, so an insert
  -- check holds.
  IF TG_OP = 'INSERT' AND NEW.beneficiary_role <> 'subject' AND NOT EXISTS (
    SELECT 1 FROM referral cr WHERE cr.project_id = NEW.project_id AND cr.referee_participant_id = NEW.participant_id
  ) THEN
    RAISE EXCEPTION 'Referral allowance requires the referee of a Referral' USING ERRCODE = '23514';
  END IF;
  IF NEW.anchor_state = 'finalized' AND NOT EXISTS (
    SELECT 1 FROM event e JOIN benefit_rule r ON r.project_id = e.project_id
    WHERE e.project_id = NEW.project_id AND e.id = NEW.anchor_event_id
      AND e.participant_id = NEW.participant_id
      AND (e.type = 'purchase') = (NEW.anchor_basis = 'purchase')
      AND r.id = NEW.rule_id AND r.event_type = e.type AND e.occurred_at >= r.initial_effective_at
  ) THEN
    RAISE EXCEPTION 'Allowance anchor must match its stable rule and Event kind' USING ERRCODE = '23514';
  END IF;
  -- A proof of the participant covers the lower bound through the anchor: the
  -- rule start, or for a referral role the later of the rule start and the
  -- binding time of the referee.
  IF NEW.anchor_basis = 'purchase' AND NOT EXISTS (
    SELECT 1 FROM paid_history_evidence h
      JOIN benefit_rule r ON r.project_id = h.project_id AND r.id = NEW.rule_id
      LEFT JOIN referral cr ON NEW.beneficiary_role <> 'subject'
        AND cr.project_id = h.project_id AND cr.referee_participant_id = h.participant_id
      CROSS JOIN LATERAL (SELECT greatest(r.initial_effective_at, cr.binding_occurred_at) AS lower_bound) b
    WHERE h.project_id = NEW.project_id
      AND h.id = NEW.anchor_history_evidence_id AND h.participant_id = NEW.participant_id AND h.complete
      AND h.covered_from <= b.lower_bound AND h.covered_through >= NEW.anchor_at
      AND NEW.anchor_at >= b.lower_bound
  ) THEN
    RAISE EXCEPTION 'Purchase anchor requires complete paid history of the participant from its lower bound' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_reward_evaluation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM event e JOIN benefit_rule r ON r.project_id = e.project_id
    JOIN reward_terms_version t ON t.project_id = r.project_id AND t.rule_id = r.id
    WHERE e.project_id = NEW.project_id AND e.id = NEW.event_id AND r.id = NEW.rule_id
      AND t.id = NEW.terms_version_id AND r.event_type = e.type AND t.effective_at <= e.occurred_at
      AND NOT EXISTS (
        SELECT 1 FROM reward_terms_version later
        WHERE later.project_id = t.project_id AND later.rule_id = t.rule_id
          AND later.effective_at > t.effective_at AND later.effective_at <= e.occurred_at)
  ) THEN
    RAISE EXCEPTION 'Reward evaluation requires the matching Event trigger and historical terms' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_earned_reward() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE evaluation reward_evaluation%ROWTYPE;
decision conversion_attribution%ROWTYPE;
BEGIN
  SELECT * INTO evaluation FROM reward_evaluation WHERE project_id = NEW.project_id AND id = NEW.evaluation_id;
  IF NOT FOUND OR evaluation.outcome <> 'earned' OR NEW.allowance_id IS DISTINCT FROM evaluation.allowance_id THEN
    RAISE EXCEPTION 'Reward requires its earned evaluation and exact allowance' USING ERRCODE = '23514';
  END IF;
  IF NEW.allowance_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM benefit_allowance a WHERE a.project_id = NEW.project_id AND a.id = NEW.allowance_id AND a.anchor_state = 'finalized'
  ) THEN
    RAISE EXCEPTION 'Earned Reward requires its allowance anchor to be finalized' USING ERRCODE = '23514';
  END IF;
  -- The composite foreign keys make the participant of the Event the referee
  -- of the Referral, and earned_reward_beneficiary_check gives a referee
  -- Reward to it. A referrer Reward goes to the referrer of the decision. A
  -- subject Reward has no decision; reward_evaluation_event_fk and
  -- earned_reward_beneficiary_check give it to the participant of the Event.
  IF NEW.beneficiary_role <> 'subject' THEN
    SELECT * INTO decision FROM conversion_attribution WHERE project_id = NEW.project_id AND id = evaluation.conversion_attribution_id;
    IF decision.outcome <> 'attributed' OR (NEW.beneficiary_role = 'referrer' AND NEW.beneficiary_participant_id IS DISTINCT FROM decision.referrer_participant_id) THEN
      RAISE EXCEPTION 'Reward beneficiary must match the credited source' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM event WHERE project_id = NEW.project_id AND id = evaluation.event_id AND type = 'purchase') THEN
    IF NOT EXISTS (SELECT 1 FROM purchase p WHERE p.project_id = NEW.project_id AND p.id = NEW.purchase_id
      AND p.event_id = evaluation.event_id AND p.participant_id = NEW.participant_id
      AND (NEW.benefit_kind IN ('discount', 'custom') OR (p.currency = NEW.currency AND p.currency_exponent = NEW.currency_exponent))) THEN
      RAISE EXCEPTION 'Purchase Reward requires the evaluated Purchase and matching currency' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.purchase_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only a purchase Reward refers to a Purchase' USING ERRCODE = '23514';
  END IF;
  IF NEW.benefit_kind = 'discount' AND NOT EXISTS (
    SELECT 1 FROM reward_terms_version t WHERE t.project_id = NEW.project_id AND t.id = NEW.terms_version_id
      AND NEW.typed_benefit_snapshot = jsonb_build_object('kind', 'percentage_discount', 'rateBps', t.rate_bps)
  ) THEN
    RAISE EXCEPTION 'A discount Reward must preserve its exact typed terms' USING ERRCODE = '23514';
  END IF;
  -- A custom Reward keeps its quantity and its unit at earning.
  IF NEW.benefit_kind = 'custom' AND NOT EXISTS (
    SELECT 1 FROM reward_terms_version t
      JOIN custom_unit u ON u.project_id = t.project_id AND u.id = t.custom_unit_id
    WHERE t.project_id = NEW.project_id AND t.id = NEW.terms_version_id
      AND NEW.typed_benefit_snapshot = jsonb_build_object('kind', 'fixed_quantity', 'quantity', t.quantity,
        'customUnitId', u.id, 'unitKey', u.key, 'unitName', u.name, 'unitNamePlural', u.name_plural,
        'validityDays', t.validity_days)
  ) THEN
    RAISE EXCEPTION 'Custom Reward must preserve its exact quantity and unit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_reward_adjustment_direction() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM purchase_adjustment a WHERE a.project_id = NEW.project_id AND a.id = NEW.purchase_adjustment_id
    AND a.processing_state = 'complete'
    AND ((a.eligible_base_delta_minor <= 0 AND NEW.signed_amount_minor <= 0)
      OR (a.eligible_base_delta_minor > 0 AND NEW.signed_amount_minor >= 0))) THEN
    RAISE EXCEPTION 'RewardAdjustment requires an applied operation with matching direction' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION check_reward_not_voided() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM earned_reward WHERE project_id = NEW.project_id AND id = NEW.reward_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM reward_void v WHERE v.project_id = NEW.project_id AND v.reward_id = NEW.reward_id) THEN
    RAISE EXCEPTION 'A voided Reward cannot receive an adjustment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Reward fulfillment. A fulfillment record keeps its Reward and a recorded
-- grant; a cancelled or revoked record is final.
CREATE FUNCTION guard_reward_fulfillment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A fulfillment record cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF ROW(NEW.id, NEW.project_id, NEW.reward_id, NEW.benefit_kind, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id, OLD.project_id, OLD.reward_id, OLD.benefit_kind, OLD.created_at) THEN
    RAISE EXCEPTION 'A fulfillment record keeps its Reward' USING ERRCODE = '23514';
  END IF;
  IF OLD.fulfilled_at IS NOT NULL AND ROW(NEW.method, NEW.fulfilled_at, NEW.fulfilled_by, NEW.external_reference)
    IS DISTINCT FROM ROW(OLD.method, OLD.fulfilled_at, OLD.fulfilled_by, OLD.external_reference) THEN
    RAISE EXCEPTION 'A recorded grant is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status IN ('cancelled', 'revoked') AND to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at' THEN
    RAISE EXCEPTION 'A % fulfillment record is final', OLD.status USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'revocation_pending' AND OLD.status <> 'revocation_pending' AND NOT EXISTS (
    SELECT 1 FROM reward_void WHERE project_id = NEW.project_id AND reward_id = NEW.reward_id
  ) AND NOT EXISTS (
    SELECT 1 FROM earned_reward reward
    JOIN purchase ON purchase.project_id = reward.project_id AND purchase.id = reward.purchase_id
    WHERE reward.project_id = NEW.project_id AND reward.id = NEW.reward_id
      AND purchase.commissionable_amount_minor > 0
      AND purchase.commissionable_amount_minor + coalesce((
        SELECT sum(adjustment.eligible_base_delta_minor) FROM purchase_adjustment adjustment
        WHERE adjustment.project_id = purchase.project_id AND adjustment.purchase_id = purchase.id
          AND adjustment.processing_state = 'complete'
      ), 0) <= 0
  ) THEN
    RAISE EXCEPTION 'A revocation needs a void or a full refund' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Triggers.
CREATE TRIGGER acquisition_guard BEFORE DELETE OR UPDATE ON acquisition FOR EACH ROW EXECUTE FUNCTION protect_acquisition_result();
--> statement-breakpoint
CREATE TRIGGER attribution_policy_guard BEFORE DELETE OR UPDATE ON attribution_policy_version FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER benefit_allowance_guard BEFORE INSERT OR DELETE OR UPDATE ON benefit_allowance FOR EACH ROW EXECUTE FUNCTION protect_benefit_allowance();
--> statement-breakpoint
CREATE TRIGGER benefit_rule_identity_guard BEFORE DELETE OR UPDATE ON benefit_rule FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER conversion_attribution_guard BEFORE DELETE OR UPDATE ON conversion_attribution FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER custom_unit_guard BEFORE UPDATE ON custom_unit FOR EACH ROW EXECUTE FUNCTION protect_custom_unit();
--> statement-breakpoint
CREATE TRIGGER earned_reward_admission_guard BEFORE INSERT ON earned_reward FOR EACH ROW EXECUTE FUNCTION check_earned_reward();
--> statement-breakpoint
CREATE TRIGGER earned_reward_guard BEFORE DELETE OR UPDATE ON earned_reward FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER event_fact_guard BEFORE DELETE OR UPDATE ON event FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER handle_guard BEFORE DELETE OR UPDATE ON handle FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER identification_admission_guard BEFORE INSERT ON identification FOR EACH ROW EXECUTE FUNCTION lock_identified_handle();
--> statement-breakpoint
CREATE TRIGGER identification_guard BEFORE DELETE OR UPDATE ON identification FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER intake_receipt_guard BEFORE DELETE OR UPDATE ON intake_receipt FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER paid_history_evidence_guard BEFORE DELETE OR UPDATE ON paid_history_evidence FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER paid_history_namespace_guard BEFORE DELETE OR UPDATE ON paid_history_namespace FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER participant_identity_guard BEFORE UPDATE ON participant FOR EACH ROW EXECUTE FUNCTION guard_referral_identity();
--> statement-breakpoint
CREATE TRIGGER participant_retired_id_guard BEFORE INSERT OR UPDATE OF external_id ON participant FOR EACH ROW EXECUTE FUNCTION participant_retired_id();
--> statement-breakpoint
CREATE TRIGGER participant_rekey_admission_guard BEFORE INSERT ON participant_rekey FOR EACH ROW EXECUTE FUNCTION check_participant_rekey();
--> statement-breakpoint
CREATE TRIGGER participant_rekey_guard BEFORE DELETE OR UPDATE ON participant_rekey FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER program_enrollment_identity_guard BEFORE UPDATE ON program_enrollment FOR EACH ROW EXECUTE FUNCTION guard_referral_identity();
--> statement-breakpoint
CREATE TRIGGER project_boundary_guard BEFORE UPDATE ON project FOR EACH ROW EXECUTE FUNCTION guard_project_boundary();
--> statement-breakpoint
CREATE TRIGGER project_live_target_guard BEFORE INSERT ON project FOR EACH ROW EXECUTE FUNCTION guard_project_live_target();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER project_sandbox_required AFTER INSERT OR DELETE ON project DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_project_sandbox();
--> statement-breakpoint
CREATE TRIGGER purchase_canonical_key_guard BEFORE INSERT ON purchase FOR EACH ROW EXECUTE FUNCTION check_purchase_event_key();
--> statement-breakpoint
CREATE TRIGGER purchase_fact_guard BEFORE DELETE OR UPDATE ON purchase FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER purchase_adjustment_guard BEFORE INSERT OR DELETE OR UPDATE ON purchase_adjustment FOR EACH ROW EXECUTE FUNCTION protect_purchase_adjustment();
--> statement-breakpoint
CREATE TRIGGER reference_guard BEFORE DELETE OR UPDATE ON reference FOR EACH ROW EXECUTE FUNCTION protect_reference();
--> statement-breakpoint
CREATE TRIGGER referral_binding_guard BEFORE INSERT ON referral FOR EACH ROW EXECUTE FUNCTION check_referral_binding();
--> statement-breakpoint
CREATE TRIGGER referral_guard BEFORE DELETE OR UPDATE ON referral FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER referral_code_guard BEFORE DELETE OR UPDATE ON referral_code FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER referral_void_guard BEFORE DELETE OR UPDATE ON referral_void FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER reward_adjustment_direction_guard BEFORE INSERT ON reward_adjustment FOR EACH ROW EXECUTE FUNCTION check_reward_adjustment_direction();
--> statement-breakpoint
CREATE TRIGGER reward_adjustment_guard BEFORE DELETE OR UPDATE ON reward_adjustment FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER reward_adjustment_void_guard BEFORE INSERT ON reward_adjustment FOR EACH ROW EXECUTE FUNCTION check_reward_not_voided();
--> statement-breakpoint
CREATE TRIGGER reward_evaluation_admission_guard BEFORE INSERT ON reward_evaluation FOR EACH ROW EXECUTE FUNCTION check_reward_evaluation();
--> statement-breakpoint
CREATE TRIGGER reward_evaluation_guard BEFORE DELETE OR UPDATE ON reward_evaluation FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER reward_fulfillment_guard BEFORE DELETE OR UPDATE ON reward_fulfillment FOR EACH ROW EXECUTE FUNCTION guard_reward_fulfillment();
--> statement-breakpoint
CREATE TRIGGER reward_fulfillment_change_guard BEFORE DELETE OR UPDATE ON reward_fulfillment_change FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER reward_terms_unit_guard BEFORE INSERT ON reward_terms_version FOR EACH ROW EXECUTE FUNCTION check_reward_terms_unit();
--> statement-breakpoint
CREATE TRIGGER reward_terms_version_guard BEFORE DELETE OR UPDATE ON reward_terms_version FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER reward_void_guard BEFORE DELETE OR UPDATE ON reward_void FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER source_namespace_identity_guard BEFORE UPDATE ON source_namespace FOR EACH ROW EXECUTE FUNCTION guard_referral_identity();
--> statement-breakpoint
CREATE TRIGGER subscription_identity_guard BEFORE UPDATE ON subscription FOR EACH ROW EXECUTE FUNCTION protect_subscription_identity();
--> statement-breakpoint
CREATE TRIGGER subscription_origin_guard BEFORE INSERT OR DELETE OR UPDATE ON subscription FOR EACH ROW EXECUTE FUNCTION protect_subscription_origin();
--> statement-breakpoint
CREATE TRIGGER subscription_fact_guard BEFORE DELETE OR UPDATE ON subscription_fact FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER subscription_fact_key_guard BEFORE DELETE OR UPDATE ON subscription_fact_key FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER subscription_resource_guard BEFORE DELETE OR UPDATE ON subscription_resource FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
--> statement-breakpoint
CREATE TRIGGER touch_guard BEFORE INSERT OR DELETE OR UPDATE ON touch FOR EACH ROW EXECUTE FUNCTION protect_touch();
--> statement-breakpoint
CREATE TRIGGER webhook_event_guard BEFORE DELETE OR UPDATE ON webhook_event FOR EACH ROW EXECUTE FUNCTION protect_intake_fact();
