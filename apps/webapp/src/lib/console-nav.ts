import {
  BarChart3,
  Boxes,
  Code2,
  Gift,
  Home,
  Settings,
  Share2,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * One page of the Console sidebar. `path` is relative to the Project URL.
 */
export interface ConsoleNavItem {
  title: string;
  icon: LucideIcon;
  path?: string;
  /** The path prefix that marks the item active; defaults to `path`. */
  section?: string;
  /** Other path prefixes whose pages belong to the item (record pages). */
  aliases?: string[];
}

export interface ConsoleNavGroup {
  label?: string;
  items: ConsoleNavItem[];
}

/**
 * The main group and the labeled groups, in order. The avatar menu is in the
 * sidebar footer.
 */
export const consoleNav: { groups: ConsoleNavGroup[] } = {
  groups: [
    {
      items: [
        { title: "Home", icon: Home, path: "home" },
        { title: "Analytics", icon: BarChart3, path: "analytics" },
      ],
    },
    {
      label: "People",
      items: [
        {
          title: "Customers",
          icon: Users,
          path: "participants",
          aliases: ["referrers"],
        },
      ],
    },
    {
      // A referral earns a Reward.
      label: "Activity",
      items: [
        { title: "Referrals", icon: Share2, path: "referrals" },
        { title: "Rewards", icon: Gift, path: "rewards" },
      ],
    },
    {
      label: "Setup",
      items: [
        { title: "Programs", icon: Boxes, path: "programs" },
        {
          title: "Developers",
          icon: Code2,
          path: "developers",
          aliases: ["activity"],
        },
        {
          title: "Settings",
          icon: Settings,
          path: "settings/general",
          section: "settings",
        },
      ],
    },
  ],
};

/**
 * The sidebar of a Workspace page outside a Project, such as Projects: the
 * Workspace pages. `path` is relative to the Workspace URL.
 */
export const workspaceNav: ConsoleNavItem[] = [
  { title: "Projects", icon: Boxes, path: "projects" },
  { title: "Team", icon: Users, path: "settings/members" },
  { title: "Settings", icon: Settings, path: "settings/general" },
];

const allItems = consoleNav.groups.flatMap((group) => group.items);

/**
 * The sidebar item of a Project pathname, `/<workspace>/<project>/<page>`:
 * the item with the longest section or alias that the page starts with.
 * `rest` is true
 * on a page below the item's own page, for example a record page.
 */
export function navItemOf(pathname: string, projectId: string) {
  // The Project is the second segment of the path.
  const segments = pathname.split("/").filter(Boolean);
  const relative = segments[1] === projectId ? segments.slice(2).join("/") : "";
  let match: ConsoleNavItem | undefined;
  let matched = "";
  for (const item of allItems) {
    const prefixes = [item.section ?? item.path, ...(item.aliases ?? [])];
    for (const prefix of prefixes) {
      if (prefix === undefined) continue;
      const fits = relative === prefix || relative.startsWith(`${prefix}/`);
      if (fits && prefix.length > matched.length) {
        match = item;
        matched = prefix;
      }
    }
  }
  const own = match && (relative === matched || relative === match.path);
  return { item: match, rest: match !== undefined && !own };
}
