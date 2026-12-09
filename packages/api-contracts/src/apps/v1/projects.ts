import {
  androidPackageNameSchema,
  appStoreIdSchema,
  eventTypeSchema,
  hexColorSchema,
  httpUrl,
  brandImageUrlSchema,
  projectEnvironments,
} from "@refref/types";
import { z } from "zod";
import {
  type ConsoleContract,
  noInput,
  nullableText,
  record,
  text,
} from "./common";

const projectName = z
  .string()
  .trim()
  .min(1, "Name is required")
  .max(100, "Name is too long");
/** A new Project pair. A product without a website has no `url`. */
const createProjectInput = z.strictObject({
  name: projectName,
  url: httpUrl().nullable().optional(),
  logo: httpUrl().max(2048).nullable().optional(),
});
/** An HTTPS image of the brand, or null to remove it. */
const brandImage = brandImageUrlSchema.nullable().optional();
// The service refuses an update that changes nothing.
const updateProjectInput = z.strictObject({
  name: projectName.optional(),
  url: httpUrl().optional(),
  // The brand of the Project; null removes an image or the color.
  logo: brandImage,
  logoDark: brandImage,
  icon: brandImage,
  brandColor: hexColorSchema.nullable().optional(),
});

/**
 * The Project's app and the landing script's store redirects. Each request
 * sends all four fields; null removes an identifier, and
 * a switch needs the identifier of its store.
 */
const updateMobileAppInput = z
  .strictObject({
    playPackageName: androidPackageNameSchema.nullable(),
    appStoreId: appStoreIdSchema.nullable(),
    androidRedirect: z.boolean(),
    iosInterstitial: z.boolean(),
  })
  .refine((app) => !app.androidRedirect || app.playPackageName !== null, {
    message: "Add the Google Play package before you turn on the redirect",
    path: ["androidRedirect"],
  })
  .refine((app) => !app.iosInterstitial || app.appStoreId !== null, {
    message: "Add the App Store ID before you turn on the interstitial",
    path: ["iosInterstitial"],
  });

/**
 * The event types whose first fact with an eligible touch creates a
 * referral: at least one, each once.
 */
const updateQualifyingEventTypesInput = z.strictObject({
  qualifyingEventTypes: z
    .array(eventTypeSchema)
    .min(1)
    .refine(
      (types) => new Set(types).size === types.length,
      "Event types must be unique",
    ),
});

const project = z.object({
  ...record,
  workspaceId: text,
  environment: z.enum(projectEnvironments),
  liveProjectId: nullableText,
  name: text,
  slug: text,
  logo: nullableText,
  logoDark: nullableText,
  icon: nullableText,
  brandColor: nullableText,
  url: nullableText,
  playPackageName: nullableText,
  appStoreId: nullableText,
  androidRedirect: z.boolean(),
  iosInterstitial: z.boolean(),
  metadata: nullableText,
  qualifyingEventTypes: z.array(text),
});
const projectWithSecret = project.extend({
  clientId: text,
  clientSecret: text,
});
/** A new Live Project with its Sandbox. */
const projectPair = projectWithSecret.extend({ sandbox: projectWithSecret });
const projectSecrets = z.object({ clientId: text, clientSecret: text });

export const projectContracts = {
  "project.getAll": {
    request: noInput,
    // Each Live Project with its Sandbox, in list order.
    response: z.array(
      project.extend({ sandbox: z.object({ id: text, slug: text }) }),
    ),
  },
  "project.create": { request: createProjectInput, response: projectPair },
  "project.get": {
    request: noInput,
    // `counterpartId` is the ID of the other Project of the pair.
    response: project.extend({ counterpartId: text }),
  },
  "project.update": { request: updateProjectInput, response: project },
  // Admin only: the Project's app and the store redirects.
  "project.updateMobileApp": {
    request: updateMobileAppInput,
    response: project,
  },
  // Admin only: the setting decides which facts create a referral.
  "project.updateQualifyingEventTypes": {
    request: updateQualifyingEventTypesInput,
    response: project,
  },
  "projectSecrets.get": { request: noInput, response: projectSecrets },
  // Admin only: a new client secret replaces the old one at once.
  "projectSecrets.rotate": { request: noInput, response: projectSecrets },
} satisfies Record<string, ConsoleContract>;
