import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, createAppRouter } from "./router";
import "./styles.css";

// After a deploy, the server has only the files of the new build, so a tab
// that was open before it cannot load the chunk of a lazy route. Reload once
// for each failed chunk to get the new index.html.
window.addEventListener("vite:preloadError", (event) => {
  const key = `refref:preload-reload:${event.payload.message}`;
  if (sessionStorage.getItem(key) !== null) return;
  sessionStorage.setItem(key, "1");
  window.location.reload();
});

const container = document.getElementById("root");
if (!container) throw new Error("index.html has no #root element");
createRoot(container).render(
  <StrictMode>
    <App router={createAppRouter()} />
  </StrictMode>,
);
