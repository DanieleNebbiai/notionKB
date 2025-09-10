// Content script for Notion Summary Generator
// This script runs on web pages but is minimal for this extension

console.log("Notion Summary Generator content script loaded");

// Listen for messages from the popup or background script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getPageInfo") {
    sendResponse({
      url: window.location.href,
      title: document.title,
    });
  }
});
