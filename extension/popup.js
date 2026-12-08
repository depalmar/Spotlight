const DEFAULT_WEBHOOK_URL = "http://localhost:8001/ingest";

async function getWebhookUrl() {
  try {
    const { webhookUrl } = await chrome.storage.sync.get("webhookUrl");
    return webhookUrl || DEFAULT_WEBHOOK_URL;
  } catch {
    return DEFAULT_WEBHOOK_URL;
  }
}

document.getElementById("saveBtn").addEventListener("click", async () => {
  const btn = document.getElementById("saveBtn");
  const status = document.getElementById("status");
  btn.disabled = true;
  status.textContent = "Saving...";
  status.className = "";

  try {
    // Get current tab info
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // Try to extract page text via content script
    let pageText = null;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => document.body.innerText,
      });
      if (results && results[0]) {
        pageText = results[0].result;
      }
    } catch (e) {
      console.log("Could not extract page text:", e);
    }

    // Send to webhook
    const payload = {
      url: tab.url,
      title: tab.title,
    };
    if (pageText && pageText.length > 100) {
      payload.html = pageText;
    }

    const response = await fetch(await getWebhookUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (data.status === "duplicate") {
      status.textContent = "Already saved!";
      status.className = "";
    } else {
      status.textContent = "Saved! Processing...";
      status.className = "success";
    }
  } catch (error) {
    status.textContent = "Failed. Is Spotlight running?";
    status.className = "error";
    console.error("Save failed:", error);
  } finally {
    btn.disabled = false;
  }
});
