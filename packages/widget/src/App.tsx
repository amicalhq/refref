import "@refref/ui/globals.css";

import { useEffect, useMemo, useState } from "react";
import { WidgetContainer } from "./widget/components/widget-container";
import { sampleOffer } from "@refref/ui/lib/widget-samples";
import { demoActivity } from "./lib/rewards";
import { emptyActivity, widgetStore, type WidgetState } from "./lib/store";
import { defaultWidgetConfig, type WidgetStore } from "@refref/types";

/** The states of the Rewards tab that the playground shows. */
const rewardsPresets = {
  list: "Rewards and friends, with a new Reward",
  empty: "No referrals yet",
  loading: "Loading",
  error: "Failed to load",
  ended: "Session ended",
  history: "Enrollment ended: Rewards only",
} as const;
type RewardsPreset = keyof typeof rewardsPresets;

/** The store of a preset, on top of the playground's config. */
function presetState(preset: RewardsPreset): Partial<WidgetState> {
  const base: Partial<WidgetState> = {
    demo: true,
    offer: sampleOffer,
    rewardsOnly: false,
    brand: {
      name: "Acme",
      logoUrl: null,
      logoDarkUrl: null,
      iconUrl: null,
      color: null,
    },
    latestRewardAt: demoActivity.summary?.latestRewardAt ?? null,
    seenRewardAt: null,
  };
  switch (preset) {
    case "list":
      return { ...base, activity: demoActivity };
    case "empty":
      return {
        ...base,
        latestRewardAt: null,
        activity: {
          ...emptyActivity,
          state: "ready",
          summary: {
            referralCount: 0,
            rewardCount: 0,
            earned: [],
            latestRewardAt: null,
          },
        },
      };
    case "loading":
      return { ...base, activity: { ...emptyActivity, state: "loading" } };
    case "error":
      return { ...base, activity: { ...emptyActivity, state: "error" } };
    case "ended":
      return { ...base, activity: { ...demoActivity, state: "ended" } };
    case "history":
      return {
        ...base,
        offer: null,
        rewardsOnly: true,
        status: "not_enrolled",
        activity: demoActivity,
      };
  }
}

function App() {
  const [configJson, setConfigJson] = useState(
    JSON.stringify(
      { ...defaultWidgetConfig, referralLink: "https://example.com/r/demo" },
      null,
      2,
    ),
  );

  const parseResult = useMemo(() => {
    try {
      // The playground uses the edited JSON as the Widget configuration.
      const config = JSON.parse(configJson) as WidgetStore["config"];
      return { config, error: null };
    } catch (e) {
      return { config: null, error: (e as Error).message };
    }
  }, [configJson]);
  const error = parseResult.error;
  const [preset, setPreset] = useState<RewardsPreset>("list");

  // Only valid JSON updates the widget.
  useEffect(() => {
    if (parseResult.error !== null) return;
    widgetStore.setState({
      initialized: true,
      status: "enrolled",
      config:
        preset === "history"
          ? { ...parseResult.config, referralLink: "", referralCode: undefined }
          : parseResult.config,
      ...presetState(preset),
    });
  }, [parseResult, preset]);

  const handleFormat = () => {
    // Ignore format requests if JSON is invalid
    if (parseResult.error !== null) return;
    setConfigJson(JSON.stringify(parseResult.config, null, 2));
  };

  return (
    <div className="min-h-screen bg-gray-50 flex">
      {/* Main Content Area */}
      <div className="flex-1 p-8 overflow-y-auto">
        <div className="max-w-3xl mx-auto">
          <div className="mb-8">
            <h1 className="text-3xl font-bold text-gray-900 mb-2">
              Referral Widget Development
            </h1>
            <p className="text-gray-600">
              Interactive playground for testing widget configurations and
              styles.
            </p>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 mb-8">
            <h2 className="text-xl font-semibold text-gray-900 mb-4">
              Sample Content
            </h2>
            <div className="prose max-w-none text-gray-600">
              <p className="mb-4">
                This area simulates your main application content. The widget
                should float above this content in the configured position.
              </p>
              <p>
                Try modifying the configuration on the right to see real-time
                updates to:
              </p>
              <ul className="list-disc pl-5 mt-2 space-y-1">
                <li>The theme: preset, brand color, radius, font, mode</li>
                <li>The launcher: style, position, text</li>
                <li>Text content and labels</li>
                <li>Share platforms and icon style</li>
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-blue-50 p-6 rounded-xl border border-blue-100">
              <h3 className="font-semibold text-blue-900 mb-2">
                Current Status
              </h3>
              <div className="flex items-center gap-2 text-blue-700">
                <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                Widget Initialized
              </div>
            </div>
            <div className="bg-green-50 p-6 rounded-xl border border-green-100">
              <h3 className="font-semibold text-green-900 mb-2">
                Active Config
              </h3>
              <div className="text-green-700 text-sm">
                {error ? "Invalid JSON" : "Valid Configuration"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Configuration Sidebar */}
      <div className="w-[500px] bg-white border-l border-gray-200 flex flex-col shadow-xl z-10">
        <div className="p-4 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
          <h2 className="font-semibold text-gray-900 flex items-center gap-2">
            <span>⚙️</span> Configuration
          </h2>
          <button
            onClick={handleFormat}
            className="px-3 py-1 text-xs font-medium text-gray-600 bg-white border border-gray-300 rounded hover:bg-gray-50 transition-colors"
          >
            Format JSON
          </button>
        </div>

        <label className="p-4 border-b border-gray-200 flex flex-col gap-1 text-sm text-gray-700">
          Rewards tab state
          <select
            data-testid="rewards-preset"
            value={preset}
            onChange={(e) => setPreset(e.target.value as RewardsPreset)}
            className="border border-gray-300 rounded px-2 py-1"
          >
            {Object.entries(rewardsPresets).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex-1 relative flex flex-col">
          <textarea
            className="flex-1 w-full h-full p-4 font-mono text-sm bg-gray-900 text-gray-100 resize-none focus:outline-none"
            value={configJson}
            onChange={(e) => setConfigJson(e.target.value)}
            spellCheck={false}
          />
        </div>

        {error && (
          <div className="p-4 bg-red-50 border-t border-red-100">
            <div className="flex items-start gap-2 text-red-600 text-sm">
              <span className="font-bold">Error:</span>
              <span className="font-mono break-all">{error}</span>
            </div>
          </div>
        )}
      </div>

      <WidgetContainer />
    </div>
  );
}

export default App;
