import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bootstrapActiveWorkspace,
  type BootstrapAuthClient,
} from "./active-workspace";

const ok = <Data>(data: Data) => ({ data, error: null });
const session = (
  activeOrganizationId: string | null,
  lastActiveOrganizationId: string | null = null,
) =>
  ok({
    user: { id: "user-a", lastActiveOrganizationId },
    session: { activeOrganizationId },
  });

const workspaceA = { id: "ws_a", slug: "alpha", name: "Alpha" };
const workspaceB = { id: "ws_b", slug: "beta", name: "Beta" };
const workspaces = [workspaceA, workspaceB];

const auth = {
  getSession: vi.fn<BootstrapAuthClient["getSession"]>(),
  organization: {
    list: vi.fn<BootstrapAuthClient["organization"]["list"]>(),
    setActive: vi.fn<BootstrapAuthClient["organization"]["setActive"]>(),
  },
};

describe("Workspace bootstrap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.organization.list.mockResolvedValue(ok(workspaces));
    auth.organization.setActive.mockResolvedValue(ok(null));
  });

  it("keeps the active Workspace of a member", async () => {
    auth.getSession.mockResolvedValue(session("ws_b", "ws_a"));
    await expect(bootstrapActiveWorkspace(auth)).resolves.toEqual({
      userId: "user-a",
      workspaceId: "ws_b",
      workspaces,
    });
    expect(auth.organization.setActive).not.toHaveBeenCalled();
  });

  it("lists the slug and name of each Workspace and drops other fields", async () => {
    auth.organization.list.mockResolvedValue(
      ok(
        workspaces.map((workspace) => ({
          ...workspace,
          logo: null,
          createdAt: new Date(),
        })),
      ),
    );
    auth.getSession.mockResolvedValue(session("ws_a"));
    await expect(bootstrapActiveWorkspace(auth)).resolves.toEqual({
      userId: "user-a",
      workspaceId: "ws_a",
      workspaces,
    });
  });

  it("loads the session and the Workspace list in parallel", async () => {
    auth.getSession.mockReturnValue(new Promise(() => {}));
    void bootstrapActiveWorkspace(auth);
    await Promise.resolve();
    expect(auth.organization.list).toHaveBeenCalledOnce();
  });

  it.each([
    ["no active Workspace", null],
    ["a Workspace of which the user is no longer a member", "workspace-gone"],
  ])(
    "makes the last-used Workspace active for %s",
    async (_case, activeOrganizationId) => {
      auth.getSession.mockResolvedValue(session(activeOrganizationId, "ws_b"));
      await expect(bootstrapActiveWorkspace(auth)).resolves.toEqual({
        userId: "user-a",
        workspaceId: "ws_b",
        workspaces,
      });
      expect(auth.organization.setActive).toHaveBeenCalledWith({
        organizationId: "ws_b",
      });
    },
  );

  it.each([
    ["no last-used Workspace", null],
    [
      "a last-used Workspace of which the user is no longer a member",
      "workspace-gone",
    ],
  ])("makes another membership active with %s", async (_case, lastUsed) => {
    auth.getSession.mockResolvedValue(session(null, lastUsed));
    await expect(bootstrapActiveWorkspace(auth)).resolves.toEqual({
      userId: "user-a",
      workspaceId: "ws_a",
      workspaces,
    });
    expect(auth.organization.setActive).toHaveBeenCalledWith({
      organizationId: "ws_a",
    });
  });

  it("gives no Workspace to a user without a membership", async () => {
    auth.organization.list.mockResolvedValue(ok([]));
    auth.getSession.mockResolvedValue(
      session("workspace-gone", "workspace-gone"),
    );
    await expect(bootstrapActiveWorkspace(auth)).resolves.toEqual({
      userId: "user-a",
      workspaceId: null,
      workspaces: [],
    });
    expect(auth.organization.setActive).not.toHaveBeenCalled();
  });

  it("gives nothing for a signed-out user, whose Workspace list fails", async () => {
    auth.getSession.mockResolvedValue(ok(null));
    auth.organization.list.mockResolvedValue({
      data: null,
      error: { message: "Unauthorized" },
    });
    await expect(bootstrapActiveWorkspace(auth)).resolves.toBeUndefined();
  });

  it("fails when Better Auth refuses the set-active", async () => {
    auth.getSession.mockResolvedValue(session(null));
    auth.organization.setActive.mockResolvedValue({
      data: null,
      error: { message: "You are not a member of this organization" },
    });
    await expect(bootstrapActiveWorkspace(auth)).rejects.toThrow(
      "You are not a member of this organization",
    );
  });
});
