import {
  brandConfigSchema,
  programConfigV1Schema,
  programKinds,
  programReadinessProblems,
  programStatuses,
  widgetConfigSchema,
  widgetConfigPatchSchema,
  widgetLauncherSchema,
  widgetShareSchema,
  widgetThemeSchema,
} from "@refref/types";
import { z } from "zod";
import {
  byId,
  type ConsoleContract,
  count,
  consoleDateSchema as date,
  id,
  noInput,
  projectRecord,
  text,
} from "./common";

const programName = z.string().min(1).max(100);

/** A request refuses an unknown field of the config at each level. */
const programConfigRequest = z.strictObject({
  ...programConfigV1Schema.shape,
  brandConfig: z.strictObject(brandConfigSchema.shape).optional(),
  widgetConfig: z.strictObject({
    ...widgetConfigSchema.shape,
    theme: z.strictObject({
      ...widgetThemeSchema.shape,
      overrides: z.strictObject(widgetThemeSchema.shape.overrides.shape),
    }),
    launcher: z.strictObject(widgetLauncherSchema.shape),
    share: z.strictObject(widgetShareSchema.shape),
  }),
});

const program = z.object({
  ...projectRecord,
  // A referral Program credits a referrer and a referee; a loyalty Program
  // credits the subject of each Event.
  kind: z.enum(programKinds),
  name: text,
  // The lifecycle: draft, active ("Live"), paused, or ended.
  status: z.enum(programStatuses),
  startDate: date.nullable(),
  endDate: date.nullable(),
  // A response drops an unknown field of the stored config.
  config: z.object(programConfigV1Schema.shape).nullable(),
});

/** The checks of Go live; a problem blocks it. */
const programReadiness = z.object({
  programId: id,
  status: z.enum(programStatuses),
  ready: z.boolean(),
  problems: z.array(
    z.object({ code: z.enum(programReadinessProblems), message: text }),
  ),
});

export const programContracts = {
  "program.create": {
    // A Program can be created with its Widget copy and rules in one
    // transaction; the service checks each rule.
    request: z.strictObject({
      name: programName,
      kind: z.enum(programKinds).default("referral"),
      landingPageUrl: brandConfigSchema.shape.landingPageUrl,
      widgetConfig: widgetConfigPatchSchema.optional(),
      rules: z
        .array(
          z.strictObject({
            eventType: text,
            beneficiaryRole: text,
            purpose: text,
            name: text,
            terms: z.record(z.string(), z.unknown()),
          }),
        )
        .max(20)
        .optional(),
    }),
    response: program,
  },
  "program.getById": { request: byId, response: program },
  "program.readiness": { request: byId, response: programReadiness },
  "program.publish": { request: byId, response: program },
  "program.pause": { request: byId, response: program },
  "program.resume": { request: byId, response: program },
  "program.end": { request: byId, response: program },
  "program.updateConfig": {
    request: z.strictObject({ id, config: programConfigRequest }),
    response: program,
  },
  "program.updateName": {
    request: z.strictObject({ id, name: programName }),
    response: program,
  },
  // A draft copy of the Program's configuration: its config, its rules (each
  // with its current terms), and its delivery settings. No participant,
  // code, link, or Reward goes with it.
  "program.duplicate": {
    request: byId.extend({ name: programName.optional() }),
    response: program,
  },
  "program.getAll": {
    request: noInput,
    response: z.array(
      program.extend({ enrollmentCount: count, referralCount: count }),
    ),
  },
} satisfies Record<string, ConsoleContract>;
