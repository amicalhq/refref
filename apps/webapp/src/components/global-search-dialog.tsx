import { useState } from "react";
import {
  IconListDetails,
  IconSearch,
  IconSettings,
  IconUsers,
} from "@tabler/icons-react";
import { useRouter } from "@tanstack/react-router";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@refref/ui/components/ui/command";
import { useDebounce } from "@refref/ui/hooks/use-debounce";
import { searchSettingsPages } from "../lib/settings-pages";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../lib/console";
import { participantLabel } from "./record-links";

/** The search dialog; `global-search.tsx` loads it on the first open. */
export default function GlobalSearchDialog({
  projectId,
  open,
  setOpen,
}: {
  projectId: string;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const workspaceId = useUrlWorkspaceId();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 300);
  const router = useRouter();

  const { data: matches, isLoading } = useConsoleQuery(
    "search.global",
    { query: debouncedSearch },
    projectId,
    { enabled: open && debouncedSearch.trim().length > 0 },
  );
  const searchResults = matches && {
    ...matches,
    settingsPages: searchSettingsPages(debouncedSearch, workspaceId, projectId),
  };

  const handleSelect = (url: string) => {
    setOpen(false);
    setSearch("");
    void router.navigate({ href: url });
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false}>
      <CommandInput
        placeholder="Search participants, programs, and settings..."
        value={search}
        onValueChange={setSearch}
      />
      <CommandList>
        {!search ? (
          <CommandEmpty>Start typing to search...</CommandEmpty>
        ) : isLoading ? (
          <CommandEmpty>
            <div className="flex items-center justify-center py-6">
              <IconSearch className="mr-2 h-4 w-4 animate-pulse" />
              <span>Searching...</span>
            </div>
          </CommandEmpty>
        ) : searchResults ? (
          <>
            {searchResults.participants.length > 0 && (
              <CommandGroup heading="Participants">
                {searchResults.participants.map((participant) => (
                  <CommandItem
                    key={participant.id}
                    onSelect={() =>
                      handleSelect(
                        projectHref(
                          workspaceId,
                          projectId,
                          `participants/${participant.id}`,
                        ),
                      )
                    }
                  >
                    <IconUsers className="mr-2 h-4 w-4" />
                    <div className="flex flex-col">
                      <span>{participantLabel(participant)}</span>
                      <span className="text-xs text-muted-foreground">
                        {participant.kind} · ID: {participant.id}
                      </span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {searchResults.programs.length > 0 && (
              <CommandGroup heading="Programs">
                {searchResults.programs.map((program) => (
                  <CommandItem
                    key={program.id}
                    onSelect={() =>
                      handleSelect(
                        projectHref(
                          workspaceId,
                          projectId,
                          `programs/${program.id}`,
                        ),
                      )
                    }
                  >
                    <IconListDetails className="mr-2 h-4 w-4" />
                    <span>{program.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {searchResults.settingsPages.length > 0 && (
              <CommandGroup heading="Settings">
                {searchResults.settingsPages.map((setting) => (
                  <CommandItem
                    key={setting.id}
                    onSelect={() => handleSelect(setting.href)}
                  >
                    <IconSettings className="mr-2 h-4 w-4" />
                    <span>{setting.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {searchResults.participants.length === 0 &&
              searchResults.programs.length === 0 &&
              searchResults.settingsPages.length === 0 && (
                <CommandEmpty>No results found.</CommandEmpty>
              )}
          </>
        ) : (
          <CommandEmpty>No results found.</CommandEmpty>
        )}
      </CommandList>
    </CommandDialog>
  );
}
