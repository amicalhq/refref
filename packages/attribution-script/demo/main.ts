import attribution from "../src/index";
import "./style.css";
document.getElementById("app")!.innerHTML = `<main class="container">
  <h1>Referral capture</h1>
  <p>Open this page from a referral link, so the URL has <code>refref_handoff</code>.
  The script exchanges it with the RefRef API of the build and keeps the handle in the <code>refref_handle</code> cookie.</p>
  <button id="capture">Retry capture</button><p id="status" role="status"></p>
</main>`;
async function retryCapture() {
  await attribution.capture();
  document.getElementById("status")!.textContent = document.cookie.includes(
    "refref_handle=",
  )
    ? "The browser has a handle."
    : "The browser has no handle.";
}
document
  .getElementById("capture")!
  .addEventListener("click", () => void retryCapture());
