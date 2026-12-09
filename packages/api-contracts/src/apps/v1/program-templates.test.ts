import { programTemplates } from "@refref/types";
import { describe, expect, it } from "vitest";
import { createBenefitRuleSchema } from "../../v1/rewards";
import { programTemplate, templateTermsInput } from "./program-templates";

describe("program templates", () => {
  it("match the template contract", () => {
    for (const template of programTemplates)
      expect(programTemplate.safeParse(template).error, template.id).toBe(
        undefined,
      );
  });

  it("have unique IDs", () => {
    const ids = programTemplates.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("only make rules that the reward model accepts for their kind", () => {
    for (const template of programTemplates)
      for (const rule of template.rules) {
        const result = createBenefitRuleSchema.safeParse({
          projectId: "prj_template",
          programId: "prg_template",
          eventType: rule.eventType,
          beneficiaryRole: rule.beneficiaryRole,
          purpose: rule.purpose,
          name: rule.name,
          terms: templateTermsInput(rule.terms, "From a template"),
        });
        expect(result.error, `${template.id}: ${rule.name}`).toBe(undefined);
        const roles =
          template.kind === "loyalty" ? ["subject"] : ["referrer", "referee"];
        expect(roles, `${template.id}: ${rule.name}`).toContain(
          rule.beneficiaryRole,
        );
      }
  });

  it("give each event and role at most one primary rule", () => {
    for (const template of programTemplates) {
      const primary = template.rules
        .filter((rule) => rule.purpose === "primary")
        .map((rule) => `${rule.eventType}/${rule.beneficiaryRole}`);
      expect(new Set(primary).size, template.id).toBe(primary.length);
    }
  });
});
