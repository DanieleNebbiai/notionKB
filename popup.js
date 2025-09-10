document.addEventListener("DOMContentLoaded", function () {
  const form = document.getElementById("configForm");
  const startBtn = document.getElementById("startBtn");
  const statusDiv = document.getElementById("status");
  const resultDiv = document.getElementById("result");
  const errorDiv = document.getElementById("error");
  const statusText = document.getElementById("statusText");
  const resultText = document.getElementById("resultText");
  const errorText = document.getElementById("errorText");

  // Load saved values
  chrome.storage.sync.get(
    [
      "notionApiKey",
      "openaiApiKey", 
      "databaseId",
      "guideDatabaseId",
      "tagGranularity",
    ],
    function (items) {
      if (items.notionApiKey)
        document.getElementById("notionApiKey").value = items.notionApiKey;
      if (items.openaiApiKey)
        document.getElementById("openaiApiKey").value = items.openaiApiKey;
      if (items.databaseId)
        document.getElementById("databaseId").value = items.databaseId;
      if (items.guideDatabaseId)
        document.getElementById("guideDatabaseId").value =
          items.guideDatabaseId;
      // Default to 20 instead of 50 for more generic topics
      document.getElementById("tagGranularity").value = 
        typeof items.tagGranularity === "number" ? items.tagGranularity : 20;
    }
  );

  form.addEventListener("submit", async function (e) {
    e.preventDefault();

    const notionApiKey = document.getElementById("notionApiKey").value;
    const openaiApiKey = document.getElementById("openaiApiKey").value;
    const databaseId = document.getElementById("databaseId").value;
    const guideDatabaseId = document.getElementById("guideDatabaseId").value;
    const tagGranularity = parseInt(
      document.getElementById("tagGranularity").value,
      10
    );

    if (!notionApiKey || !openaiApiKey || !databaseId || !guideDatabaseId) {
      showError("Please fill in all fields");
      return;
    }

    // Save to storage
    chrome.storage.sync.set({
      notionApiKey: notionApiKey,
      openaiApiKey: openaiApiKey,
      databaseId: databaseId,
      guideDatabaseId: guideDatabaseId,
      tagGranularity: isNaN(tagGranularity) ? 20 : tagGranularity,
    });

    // Show loading state
    showStatus("Initializing...");
    startBtn.disabled = true;

    try {
      // Send message to background script
      const response = await chrome.runtime.sendMessage({
        action: "processNotionDatabase",
        data: {
          notionApiKey,
          openaiApiKey,
          databaseId,
          guideDatabaseId,
          tagGranularity: isNaN(tagGranularity) ? 20 : tagGranularity,
        },
      });

      if (response.success) {
        const entriesText = response.processedEntries
          ? `from ${response.processedEntries} entries`
          : "";
        showResult(
          `Successfully processed database! Created/updated ${response.guideCount} guide items ${entriesText}.`
        );
      } else {
        showError(response.error || "An error occurred during processing");
      }
    } catch (error) {
      showError("Failed to communicate with extension: " + error.message);
    } finally {
      startBtn.disabled = false;
    }
  });

  function showStatus(message) {
    hideAll();
    statusText.textContent = message;
    statusDiv.classList.remove("hidden");
  }

  function showResult(message) {
    hideAll();
    resultText.textContent = message;
    resultDiv.classList.remove("hidden");
  }

  function showError(message) {
    hideAll();
    errorText.textContent = message;
    errorDiv.classList.remove("hidden");
  }

  function hideAll() {
    statusDiv.classList.add("hidden");
    resultDiv.classList.add("hidden");
    errorDiv.classList.add("hidden");
  }

  // Listen for status updates from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "status") {
      showStatus(message.message);
    } else if (message.type === "error") {
      showError(message.message);
    }
  });
});
