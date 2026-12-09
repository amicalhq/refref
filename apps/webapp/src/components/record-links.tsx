import { shareUrl, vanityLinkUrl } from "@refref/types";
import { config } from "../lib/config";
import { useConsoleQuery } from "../lib/console";

/** The name of a participant, else its external ID. */
export const participantLabel = (participant: {
  name: string | null;
  externalId: string;
}) => participant.name ?? participant.externalId;

/** The share link of a referral code, on the referral redirect service. */
export const refCodeUrl = (refCode: string) =>
  shareUrl(config.referURL, refCode);

/**
 * The share link of a vanity link of the Project:
 * `<refer>/<project-slug>/<link-slug>`, from the Project's own public slug.
 * The Project layout loads the Project before its pages render.
 */
export function useVanityLinkUrl(projectId: string) {
  const project = useConsoleQuery("project.get", {}, projectId);
  const projectSlug = project.data?.slug ?? "";
  return (slug: string) => vanityLinkUrl(config.referURL, projectSlug, slug);
}
