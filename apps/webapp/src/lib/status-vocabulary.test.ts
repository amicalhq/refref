import { describe, expect, it } from "vitest";
import { statusShapes, statusTones } from "@refref/ui/components/status-badge";
import {
  statusVocabulary,
  type StatusEntry,
} from "@refref/ui/components/status-vocabulary";

describe("statusVocabulary", () => {
  const entries = Object.entries(statusVocabulary).flatMap(([kind, values]) =>
    Object.entries(values as Record<string, StatusEntry>).map(
      ([value, entry]) => ({ kind, value, entry }),
    ),
  );

  it("gives every status a label, a tone, a stage, and a meaning", () => {
    for (const { entry } of entries) {
      expect(entry.label.trim()).not.toBe("");
      expect(entry.description.trim()).not.toBe("");
      expect(statusTones).toContain(entry.tone);
      expect(statusShapes).toContain(entry.shape);
    }
  });

  it("tells apart the statuses of one entity by tone or stage", () => {
    // Pairs that mean the same outcome in other words look the same.
    const sameOutcome = new Set(["reward:paid|applied"]);
    for (const [kind, values] of Object.entries(statusVocabulary)) {
      const byLook = new Map<string, string[]>();
      for (const [value, entry] of Object.entries(
        values as Record<string, StatusEntry>,
      )) {
        const look = `${entry.tone}/${entry.shape}`;
        byLook.set(look, [...(byLook.get(look) ?? []), value]);
      }
      const clashes = [...byLook.values()]
        .filter((group) => group.length > 1)
        .map((group) => `${kind}:${group.join("|")}`);
      expect(clashes.filter((clash) => !sameOutcome.has(clash))).toEqual([]);
    }
  });

  it("uses snake_case keys and sentence-case labels", () => {
    for (const { value, entry } of entries) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(entry.label[0]).toBe(entry.label[0]?.toUpperCase());
      expect(entry.label.slice(1)).toBe(entry.label.slice(1).toLowerCase());
    }
  });
});
