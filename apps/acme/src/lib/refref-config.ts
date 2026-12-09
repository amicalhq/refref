/** Public service locations only. Project credentials stay in server modules. */
export const refrefConfig = {
  apiUrl: process.env.NEXT_PUBLIC_REFREF_API_URL || "http://localhost:3001",
  assetsUrl:
    process.env.NEXT_PUBLIC_REFREF_ASSETS_URL || "http://localhost:3005",
  get attributionScriptUrl() {
    return `${this.assetsUrl}/scripts/attribution.js`;
  },
  get widgetScriptUrl() {
    return `${this.assetsUrl}/scripts/widget.js`;
  },
};
