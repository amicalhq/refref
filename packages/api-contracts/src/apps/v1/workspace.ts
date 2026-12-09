import { z } from "zod";
import { noInput, text } from "./common";

/** Core's refusal of `workspace.leave` for the last owner of the Workspace. */
export const lastOwnerLeaveMessage =
  "The last owner cannot leave the Workspace. Make another member an owner first.";

/**
 * The signed-in member leaves the Workspace of the path, with the cleanup of
 * a removal. The last owner cannot leave (409 `CONFLICT`). Each session of
 * the user that had the Workspace active moves to `workspaceId`, the user's
 * own Workspace, which the Console opens next.
 */
export const workspaceContracts = {
  "workspace.leave": {
    request: noInput,
    response: z.object({ workspaceId: text }),
  },
};
