import { schema } from "@refref/coredb";

/**
 * The columns of a Project's brand, as the Widget and the landing script
 * read it. A Program overrides only the Widget theme color.
 */
export const projectBrandColumns = {
  logoUrl: schema.project.logo,
  logoDarkUrl: schema.project.logoDark,
  iconUrl: schema.project.icon,
  color: schema.project.brandColor,
};
