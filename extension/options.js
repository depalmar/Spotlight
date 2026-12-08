const DEFAULT_WEBHOOK_URL = "http://localhost:8001/ingest";

const input = document.getElementById("url");
const statusEl = document.getElementById("status");

chrome.storage.sync.get("webhookUrl").then(({ webhookUrl }) => {
  input.value = webhookUrl || DEFAULT_WEBHOOK_URL;
});

document.getElementById("save").addEventListener("click", async () => {
  await chrome.storage.sync.set({ webhookUrl: input.value.trim() || DEFAULT_WEBHOOK_URL });
  statusEl.textContent = "Saved.";
  setTimeout(() => { statusEl.textContent = ""; }, 2000);
});
