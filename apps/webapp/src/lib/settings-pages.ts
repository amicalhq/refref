// Search matches a page's name or its path. Workspace settings are pages of
// the Workspace, and Project settings pages of the Project, so their href
// adds those IDs to the path.
const settingsPages = [
  {
    id: "profile-settings",
    name: "Profile",
    path: "/settings/account/profile",
  },
  {
    id: "security-settings",
    name: "Security",
    path: "/settings/account/security",
  },
  {
    id: "appearance-settings",
    name: "Appearance",
    path: "/settings/account/appearance",
  },
  {
    id: "workspace-settings",
    name: "Workspace",
    path: "/settings/general",
    workspacePage: true,
  },
  {
    id: "workspace-members-settings",
    name: "Workspace Members",
    path: "/settings/members",
    workspacePage: true,
  },
  {
    id: "project-settings",
    name: "Project",
    path: "/settings/general",
    projectPage: true,
  },
  {
    id: "project-secrets-settings",
    name: "Project Secrets",
    path: "/settings/secrets",
    projectPage: true,
  },
  {
    id: "project-custom-units-settings",
    name: "Custom units",
    path: "/settings/custom-units",
    projectPage: true,
  },
  {
    id: "api-settings",
    name: "API",
    path: "/settings/api-keys",
    workspacePage: true,
  },
];

/**
 * The settings pages that match a search query, with the href on the Project
 * of the page. A blank query matches nothing. The global search shows these
 * with the participants and Programs that the `search.global` operation finds.
 */
export function searchSettingsPages(
  query: string,
  workspaceId: string,
  projectId: string,
) {
  if (query.trim().length === 0) return [];
  const match = query.toLowerCase();
  return settingsPages
    .filter(
      (page) =>
        page.name.toLowerCase().includes(match) || page.path.includes(match),
    )
    .map((page) => ({
      id: page.id,
      name: page.name,
      href:
        "projectPage" in page
          ? `/${workspaceId}/${projectId}${page.path}`
          : "workspacePage" in page
            ? `/${workspaceId}${page.path}`
            : page.path,
    }));
}
