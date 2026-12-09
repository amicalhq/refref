import "./page.css";
import { createRoot } from "react-dom/client";
import { systemFont } from "@refref/ui/lib/widget-theme";
import { widgetStore } from "@/lib/store";
import { attachWidgetShadow } from "@/widget/shadow";
import { findBridge } from "./bridge";
import { AppPage } from "./page";
import { startWidget } from "./session";
import { createTokenChannel, takeFragmentToken } from "./token";

declare global {
  interface Window {
    /** The app passes a Widget JWT into the page with `setToken`. */
    RefRefApp: { setToken: (token: string) => void };
  }
}

// The fragment leaves the address before anything else runs.
const token = takeFragmentToken();
const bridge = findBridge();
const tokens = createTokenChannel(bridge);
window.RefRefApp = { setToken: tokens.setToken };

widgetStore.setState({
  token,
  app: {
    share: bridge && ((data) => bridge({ type: "refref:share", ...data })),
  },
});

// The system font, which the theme font `inherit` takes too.
document.documentElement.style.fontFamily = systemFont;
const host = document.body.appendChild(document.createElement("div"));
const start = () => startWidget(tokens.request, host);
createRoot(attachWidgetShadow(host)).render(<AppPage start={start} />);
