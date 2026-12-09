import { z } from "zod";

/** An absolute HTTP(S) URL. The URL parser accepts an uppercase scheme; the
 * prefix check also rejects it, as the database `project_url_check` does. */
export const httpUrl = (message = "Enter an HTTP or HTTPS URL") =>
  z
    .url({ protocol: /^https?$/, message })
    .regex(/^https?:\/\/[^/?#\s]+/, message);

const brandImageMessage = "Enter an image address that starts with https://.";
/** The address of a brand image of a Project: an absolute HTTPS URL. */
export const brandImageUrlSchema = httpUrl(brandImageMessage)
  .startsWith("https://", brandImageMessage)
  .max(2048, "Use at most 2048 characters.");
