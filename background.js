// Background script for Notion Summary Generator

let isMonitoring = false;
const POLLING_INTERVAL = 5; // minutes

// Handle extension icon click to open in new tab
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({
    url: chrome.runtime.getURL("popup.html"),
  });
});

// Initialize monitoring when extension starts
chrome.runtime.onStartup.addListener(() => {
  initializeMonitoring();
});

chrome.runtime.onInstalled.addListener(() => {
  initializeMonitoring();
});

// Handle alarms for periodic checking
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "checkNotionDatabase") {
    checkForNewEntries();
  }
});

async function initializeMonitoring() {
  try {
    const settings = await chrome.storage.sync.get([
      "notionApiKey",
      "databaseId",
      "guideDatabaseId",
      "openaiApiKey",
      "monitoringEnabled",
      "initialProcessingDone",
      "tagGranularity",
    ]);

    if (
      settings.monitoringEnabled &&
      settings.notionApiKey &&
      settings.databaseId &&
      settings.guideDatabaseId &&
      settings.openaiApiKey
    ) {
      // Check if initial processing was done
      if (!settings.initialProcessingDone) {
        console.log("Starting initial full database processing...");
        await processFullDatabase(settings);
        await chrome.storage.sync.set({ initialProcessingDone: true });
        console.log("Initial processing completed");
      }

      startMonitoring();
    }
  } catch (error) {
    console.error("Failed to initialize monitoring:", error);
  }
}

async function processFullDatabase(settings) {
  try {
    // Get all entries from the source database
    const response = await fetch(
      `https://api.notion.com/v1/databases/${settings.databaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 100,
          sorts: [
            {
              timestamp: "created_time",
              direction: "ascending",
            },
          ],
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch all entries: ${response.statusText}`);
    }

    const data = await response.json();

    // Ensure Category property exists before any writes
    try {
      await ensureGuideCategoryProperty(
        settings.notionApiKey,
        settings.guideDatabaseId
      );
    } catch (e) {
      console.warn("Could not ensure Category property:", e);
    }

    // Limit to max 8 entries for testing
    const limitedResults = (data.results || []).slice(0, 8);
    console.log(
      `Processing ${limitedResults.length} entries for initial setup (test cap=8)...`
    );

    // Process each entry one by one
    for (let i = 0; i < limitedResults.length; i++) {
      const entry = limitedResults[i];
      console.log(
        `Processing entry ${i + 1}/${limitedResults.length}: ${entry.id}`
      );

      try {
        await processNewEntry(settings, entry);

        // Add a small delay to avoid rate limiting
        await new Promise((resolve) => setTimeout(resolve, 1000));
      } catch (error) {
        console.error(`Failed to process entry ${entry.id}:`, error);
        // Continue with next entry even if one fails
      }
    }

    console.log("Initial database processing completed");
  } catch (error) {
    console.error("Error in full database processing:", error);
    throw error;
  }
}

function startMonitoring() {
  if (!isMonitoring) {
    chrome.alarms.create("checkNotionDatabase", {
      periodInMinutes: POLLING_INTERVAL,
    });
    isMonitoring = true;
    console.log("Started monitoring Notion database");
  }
}

function stopMonitoring() {
  chrome.alarms.clear("checkNotionDatabase");
  isMonitoring = false;
  console.log("Stopped monitoring Notion database");
}

async function checkForNewEntries() {
  try {
    const settings = await chrome.storage.sync.get([
      "notionApiKey",
      "databaseId",
      "guideDatabaseId",
      "openaiApiKey",
      "tagGranularity",
    ]);

    if (
      !settings.notionApiKey ||
      !settings.databaseId ||
      !settings.guideDatabaseId ||
      !settings.openaiApiKey
    ) {
      console.log("Missing required settings for monitoring");
      return;
    }

    const lastCheckTime = await getLastCheckTime();

    // Ensure Category property exists before writes
    try {
      await ensureGuideCategoryProperty(
        settings.notionApiKey,
        settings.guideDatabaseId
      );
    } catch (e) {
      console.warn("Could not ensure Category property:", e);
    }
    const newEntries = await getNewEntriesAfterTime(
      settings.notionApiKey,
      settings.databaseId,
      lastCheckTime
    );

    if (newEntries.length > 0) {
      // Limit to max 8 entries for testing
      const limitedNew = newEntries.slice(0, 8);
      console.log(
        `Found ${newEntries.length} new entries, processing ${limitedNew.length} (test cap=8)`
      );

      for (const entry of limitedNew) {
        await processNewEntry(settings, entry);
      }

      await setLastCheckTime(new Date().toISOString());
    }
  } catch (error) {
    console.error("Error checking for new entries:", error);
  }
}

async function getLastCheckTime() {
  const result = await chrome.storage.local.get(["lastCheckTime"]);
  return (
    result.lastCheckTime ||
    new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  ); // Default to 24 hours ago
}

async function setLastCheckTime(time) {
  await chrome.storage.local.set({ lastCheckTime: time });
}

async function getNewEntriesAfterTime(notionApiKey, databaseId, afterTime) {
  try {
    const response = await fetch(
      `https://api.notion.com/v1/databases/${databaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          filter: {
            timestamp: "created_time",
            created_time: {
              after: afterTime,
            },
          },
          sorts: [
            {
              timestamp: "created_time",
              direction: "ascending",
            },
          ],
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch new entries: ${response.statusText}`);
    }

    const data = await response.json();
    return data.results;
  } catch (error) {
    console.error("Error getting new entries:", error);
    return [];
  }
}

async function processNewEntry(settings, entry) {
  try {
    const entryContent = await extractEntryContent(
      settings.notionApiKey,
      entry.id
    );
    const entryMetadata = await extractEntryMetadata(
      settings.notionApiKey,
      entry.id
    );
    const topics = await analyzeContentWithOpenAI(
      settings.openaiApiKey,
      entryContent,
      settings.tagGranularity
    );
    const category = await inferCategory(
      settings.openaiApiKey,
      entryContent,
      settings.tagGranularity
    );

    // Since we now extract only one topic per article, no need for loop
    const topic = topics[0]; // Get the single main topic

    // Generate narrative summary focused on this topic
    const topicSummary = await generateNarrativeSummary(
      settings.openaiApiKey,
      entryContent,
      [topic]
    );

    await updateOrCreateGuideForTopic(
      settings.notionApiKey,
      settings.databaseId,
      settings.guideDatabaseId,
      settings.openaiApiKey,
      topic,
      topicSummary,
      entry.id,
      entryMetadata,
      category,
      [topic] // Single topic as array for tags
    );
  } catch (error) {
    console.error(`Error processing entry ${entry.id}:`, error);
  }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "processNotionDatabase") {
    processNotionDatabase(request.data)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  } else if (request.action === "startMonitoring") {
    startMonitoring();
    sendResponse({ success: true });
  } else if (request.action === "stopMonitoring") {
    stopMonitoring();
    sendResponse({ success: true });
  } else if (request.action === "getMonitoringStatus") {
    sendResponse({ isMonitoring });
  } else if (request.action === "resetInitialProcessing") {
    chrome.storage.sync.set({ initialProcessingDone: false });
    chrome.storage.local.clear(); // Clear processed entries tracking
    sendResponse({ success: true });
  }
});

async function processNotionDatabase(data) {
  const {
    notionApiKey,
    openaiApiKey,
    databaseId,
    guideDatabaseId,
    tagGranularity,
  } = data;

  try {
    // Validate inputs
    if (!notionApiKey || notionApiKey.trim() === "") {
      throw new Error("Notion API key is required");
    }
    if (!databaseId || databaseId.trim() === "") {
      throw new Error("Database ID is required");
    }
    if (!guideDatabaseId || guideDatabaseId.trim() === "") {
      throw new Error("Guide Database ID is required");
    }

    // Clean up database IDs
    const cleanDatabaseId = databaseId.trim().replace(/[^a-zA-Z0-9-]/g, "");
    const cleanGuideDatabaseId = guideDatabaseId
      .trim()
      .replace(/[^a-zA-Z0-9-]/g, "");

    // Step 1: Get ALL entries from the database
    sendStatusUpdate("Fetching all database entries...");
    const allEntries = await getAllDatabaseEntries(
      notionApiKey,
      cleanDatabaseId
    );

    if (!allEntries || allEntries.length === 0) {
      throw new Error("No entries found in the database");
    }

    sendStatusUpdate(`Found ${allEntries.length} entries to process...`);

    // Step 2: Validate guide database properties first
    sendStatusUpdate("Validating guide database properties...");
    const guideDbProps = await getDatabaseProperties(
      notionApiKey,
      cleanGuideDatabaseId
    );
    if (!guideDbProps.Name || guideDbProps.Name.type !== "title") {
      throw new Error(
        "Guide database must have a 'Name' property of type 'title'."
      );
    }
    if (!guideDbProps.Tag || guideDbProps.Tag.type !== "multi_select") {
      throw new Error(
        "Guide database must have a 'Tag' property of type 'multi-select'."
      );
    }

    // Ensure Category property exists as select with known options
    await ensureGuideCategoryProperty(notionApiKey, cleanGuideDatabaseId);

    // Step 3: Process each entry
    let totalGuideCount = 0;
    // Limit to max 8 entries for testing
    const limitedAll = allEntries.slice(0, 8);
    for (let i = 0; i < limitedAll.length; i++) {
      const entry = limitedAll[i];

      sendStatusUpdate(`Processing entry ${i + 1}/${limitedAll.length}...`);
      console.log(
        `Processing entry ${i + 1}/${limitedAll.length}: ${entry.id}`
      );

      try {
        // Extract content from this entry
        const entryContent = await extractEntryContent(notionApiKey, entry.id);
        const entryMetadata = await extractEntryMetadata(
          notionApiKey,
          entry.id
        );

        if (entryContent.length === 0) {
          console.log(`Skipping entry ${entry.id} - no content found`);
          continue;
        }

        // Process content with OpenAI to identify topics
        const topics = await analyzeContentWithOpenAI(
          openaiApiKey,
          entryContent,
          typeof tagGranularity === "number" ? tagGranularity : 20
        );

        if (topics.length === 0) {
          console.log(`Skipping entry ${entry.id} - no topics identified`);
          continue;
        }

        // Get the single main topic
        const topic = topics[0];

        // Infer main category from content
        const category = await inferCategory(
          openaiApiKey,
          entryContent,
          typeof tagGranularity === "number" ? tagGranularity : 20
        );

        // Generate topic-specific summary
        const topicSummary = await generateNarrativeSummary(
          openaiApiKey,
          entryContent,
          [topic]
        );

        // Create/update single guide for the main topic
        await updateOrCreateGuideForTopic(
          notionApiKey,
          null, // No source database ID needed
          cleanGuideDatabaseId,
          openaiApiKey,
          topic,
          topicSummary,
          entry.id,
          entryMetadata,
          category,
          [topic] // Single topic as array for tags
        );

        totalGuideCount += 1; // Always create/update exactly one guide per article

        // Small delay to avoid rate limiting
        if (i < limitedAll.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      } catch (error) {
        console.error(`Error processing entry ${entry.id}:`, error);
        sendStatusUpdate(`Error processing entry ${i + 1}: ${error.message}`);
        // Continue with next entry
      }
    }

    return {
      success: true,
      guideCount: totalGuideCount,
      processedEntries: limitedAll.length,
    };
  } catch (error) {
    console.error("Error processing database:", error);
    sendErrorUpdate(error.message);
    throw error;
  }
}

async function getAllDatabaseEntries(notionApiKey, databaseId) {
  try {
    console.log("Fetching ALL database entries with ID:", databaseId);

    const response = await fetch(
      `https://api.notion.com/v1/databases/${databaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 100,
          sorts: [
            {
              timestamp: "created_time",
              direction: "ascending",
            },
          ],
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Full error response:", errorText);
      throw new Error(
        `Failed to fetch database: ${response.status} ${response.statusText} - ${errorText}`
      );
    }

    const data = await response.json();
    console.log(
      `Database query successful, found entries: ${data.results.length}`
    );

    return data.results;
  } catch (error) {
    console.error("Error in getAllDatabaseEntries:", error);
    throw error;
  }
}

async function getLatestDatabaseEntry(notionApiKey, databaseId) {
  try {
    console.log("Attempting to fetch database with ID:", databaseId);
    console.log(
      "Using API key (first 10 chars):",
      notionApiKey.substring(0, 10) + "..."
    );

    const response = await fetch(
      `https://api.notion.com/v1/databases/${databaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 10,
        }),
      }
    );

    console.log("Response status:", response.status);
    console.log("Response status text:", response.statusText);

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Full error response:", errorText);
      throw new Error(
        `Failed to fetch database: ${response.status} ${response.statusText} - ${errorText}`
      );
    }

    const data = await response.json();
    console.log(
      "Database query successful, found entries:",
      data.results.length
    );

    if (data.results.length === 0) {
      throw new Error("No entries found in the database");
    }

    // Find the most recent entry by created_time
    const sortedResults = data.results.sort((a, b) => {
      const timeA = new Date(a.created_time);
      const timeB = new Date(b.created_time);
      return timeB - timeA; // Sort descending (newest first)
    });

    console.log("Most recent entry created at:", sortedResults[0].created_time);
    return sortedResults[0];
  } catch (error) {
    console.error("Error in getLatestDatabaseEntry:", error);
    throw error;
  }
}

async function extractEntryContent(notionApiKey, pageId) {
  const response = await fetch(
    `https://api.notion.com/v1/blocks/${pageId}/children`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
      },
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to fetch page content: ${response.statusText}`);
  }

  const data = await response.json();
  console.log(`Extracting from ${pageId}: found ${data.results.length} blocks`);
  console.log(
    "Block types:",
    data.results.map((b) => b.type)
  );

  let content = "";

  for (const block of data.results) {
    console.log(`Processing block type: ${block.type}`);

    if (block.type === "paragraph" && block.paragraph.rich_text.length > 0) {
      const text = block.paragraph.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += text + "\n";
      console.log(`Added paragraph: ${text.substring(0, 100)}...`);
    } else if (
      block.type === "heading_1" &&
      block.heading_1.rich_text.length > 0
    ) {
      const text = block.heading_1.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "# " + text + "\n";
      console.log(`Added heading_1: ${text}`);
    } else if (
      block.type === "heading_2" &&
      block.heading_2.rich_text.length > 0
    ) {
      const text = block.heading_2.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "## " + text + "\n";
      console.log(`Added heading_2: ${text}`);
    } else if (
      block.type === "heading_3" &&
      block.heading_3.rich_text.length > 0
    ) {
      const text = block.heading_3.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "### " + text + "\n";
      console.log(`Added heading_3: ${text}`);
    } else if (
      block.type === "bulleted_list_item" &&
      block.bulleted_list_item.rich_text.length > 0
    ) {
      const text = block.bulleted_list_item.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "- " + text + "\n";
      console.log(`Added bulleted_list_item: ${text}`);
    } else if (
      block.type === "numbered_list_item" &&
      block.numbered_list_item.rich_text.length > 0
    ) {
      const text = block.numbered_list_item.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "1. " + text + "\n";
      console.log(`Added numbered_list_item: ${text}`);
    } else if (block.type === "quote" && block.quote.rich_text.length > 0) {
      const text = block.quote.rich_text
        .map((text) => text.plain_text)
        .join("");
      content += "> " + text + "\n";
      console.log(`Added quote: ${text}`);
    } else if (block.type === "code" && block.code.rich_text.length > 0) {
      const text = block.code.rich_text.map((text) => text.plain_text).join("");
      content += "```\n" + text + "\n```\n";
      console.log(`Added code block`);
    } else {
      console.log(`Skipped block type: ${block.type}`);
    }
  }

  console.log(`Final extracted content length: ${content.length}`);

  // If no content in blocks, try to get content from page properties
  if (content.length === 0) {
    console.log("No content in blocks, checking page properties...");
    const pageMetadata = await extractEntryMetadata(notionApiKey, pageId);
    if (pageMetadata.title) {
      content = pageMetadata.title + "\n\n";
      console.log(`Added content from page title: ${pageMetadata.title}`);
    }

    // Also check if there are URLs in properties to use as content
    if (pageMetadata.sourceUrls.length > 0) {
      content += `Source URLs:\n${pageMetadata.sourceUrls.join("\n")}\n`;
      console.log(
        `Added URLs as content: ${pageMetadata.sourceUrls.length} URLs`
      );
    }
  }

  console.log(`Final content length after property check: ${content.length}`);
  return content.trim();
}

async function extractEntryMetadata(notionApiKey, pageId) {
  // Get the page properties first
  const pageResponse = await fetch(
    `https://api.notion.com/v1/pages/${pageId}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
      },
    }
  );

  if (!pageResponse.ok) {
    console.error(`Failed to fetch page metadata: ${pageResponse.statusText}`);
    return { title: "", url: "", sourceUrls: [] };
  }

  const pageData = await pageResponse.json();

  // Extract title
  let title = "";
  for (const [key, prop] of Object.entries(pageData.properties)) {
    if (prop.type === "title" && prop.title && prop.title.length > 0) {
      title = prop.title.map((t) => t.plain_text).join("");
      break;
    }
  }

  // Extract URLs from properties
  let sourceUrls = [];
  for (const [key, prop] of Object.entries(pageData.properties)) {
    if (prop.type === "url" && prop.url) {
      sourceUrls.push(prop.url);
    }
  }

  // Extract URLs from content using regex (avoid recursion)
  let contentUrls = [];
  try {
    const contentResponse = await fetch(
      `https://api.notion.com/v1/blocks/${pageId}/children`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
        },
      }
    );

    if (contentResponse.ok) {
      const contentData = await contentResponse.json();
      let allText = "";

      for (const block of contentData.results) {
        if (block.type === "paragraph" && block.paragraph.rich_text) {
          allText +=
            block.paragraph.rich_text.map((text) => text.plain_text).join("") +
            " ";
        }
      }

      const urlRegex = /(https?:\/\/[^\s]+)/g;
      contentUrls = allText.match(urlRegex) || [];
    }
  } catch (error) {
    console.error("Error extracting URLs from content:", error);
  }

  sourceUrls = [...sourceUrls, ...contentUrls];

  return {
    title: title || "Untitled",
    url: pageData.url,
    sourceUrls: [...new Set(sourceUrls)], // Remove duplicates
  };
}

async function generateContentSummary(openaiApiKey, content, topics) {
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: `You are an expert content curator and summarizer. Create a comprehensive, well-structured summary of the provided content. The summary should:

1. Capture all key insights and main points
2. Extract actionable advice and best practices  
3. Identify important strategies, methods, or techniques
4. Include relevant examples or case studies mentioned
5. Highlight key takeaways and lessons learned
6. Use clear, professional language
7. Structure the content with headings and bullet points
8. Focus on practical, actionable information

Create a summary that would be valuable for someone building a knowledge base on these topics: ${topics.join(
              ", "
            )}

Format the response in markdown with clear structure.`,
          },
          {
            role: "user",
            content: `Please create a comprehensive summary of this content:\n\n${content}`,
          },
        ],
        temperature: 0.7,
        max_tokens: 1000,
      }),
    });

    if (!response.ok) {
      console.error(`OpenAI API error for summary: ${response.statusText}`);
      // Fallback to original content if AI summary fails
      return content;
    }

    const data = await response.json();
    const summary = data.choices[0].message.content;

    console.log(
      `Generated summary length: ${summary.length} (original: ${content.length})`
    );
    return summary;
  } catch (error) {
    console.error("Error generating content summary:", error);
    // Fallback to original content if AI summary fails
    return content;
  }
}

async function analyzeContentWithOpenAI(
  openaiApiKey,
  content,
  tagGranularity = 20
) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openaiApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-3.5-turbo",
      messages: [
        {
          role: "system",
          content: `You are an expert knowledge curator. Analyze the content and identify THE SINGLE most important, generalizable topic that someone would want to study.

Guidelines:
- Return ONLY ONE topic (1-3 words max)
- Choose the most general, reusable concept
- Example: If content is about "social media marketing for gaming", choose "Marketing" not "Gaming Marketing"
- Example: If content is about "Python web development", choose "Web Development" not "Python Development"
- Focus on the core skill/discipline, not the specific context
- Return only a simple string, no JSON, no quotes, no punctuation`,
        },
        {
          role: "user",
          content: `Identify the single most important general topic to study from this content:\n\n${content}`,
        },
      ],
      temperature: 0.7,
      max_tokens: 500,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI API error: ${response.statusText}`);
  }

  const data = await response.json();
  const topicsText = data.choices[0].message.content;

  try {
    console.log("Raw OpenAI response:", topicsText);

    // Clean up the single topic response
    const topic = topicsText
      .replace(/[`\n\r\t"']/g, "")
      .trim()
      .replace(/^(json|```)+|```+$/g, "")
      .trim();

    if (!topic || topic.length === 0 || topic.length > 50) {
      console.warn("Invalid topic extracted, using fallback");
      return ["General Knowledge"];
    }

    console.log("Extracted single topic:", topic);
    return [topic]; // Return as array to maintain compatibility with existing code
  } catch (error) {
    console.error("Error parsing topics:", error);
    throw new Error("Failed to parse topics from OpenAI response");
  }
}

async function createOrFindGuideDatabase(notionApiKey) {
  // First, try to find existing guide database
  const response = await fetch("https://api.notion.com/v1/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${notionApiKey}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query: "guide",
      filter: {
        property: "object",
        value: "database",
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to search for databases: ${response.statusText}`);
  }

  const data = await response.json();

  // Look for existing guide database
  for (const database of data.results) {
    if (database.title && database.title.length > 0) {
      const title = database.title[0].plain_text.toLowerCase();
      if (title.includes("guide")) {
        return database.id;
      }
    }
  }

  // Create new guide database
  const createResponse = await fetch("https://api.notion.com/v1/databases", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${notionApiKey}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      parent: {
        type: "page_id",
        page_id: await getFirstPageId(notionApiKey),
      },
      title: [
        {
          type: "text",
          text: {
            content: "Guide",
          },
        },
      ],
      properties: {
        Topic: {
          title: {},
        },
        Content: {
          rich_text: {},
        },
        "Last Updated": {
          date: {},
        },
      },
    }),
  });

  if (!createResponse.ok) {
    throw new Error(
      `Failed to create guide database: ${createResponse.statusText}`
    );
  }

  const createData = await createResponse.json();
  return createData.id;
}

async function getFirstPageId(notionApiKey) {
  const response = await fetch("https://api.notion.com/v1/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${notionApiKey}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      filter: {
        property: "object",
        value: "page",
      },
      page_size: 1,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to get page ID: ${response.statusText}`);
  }

  const data = await response.json();
  return data.results[0].id;
}

async function getDatabaseProperties(notionApiKey, databaseId) {
  const response = await fetch(
    `https://api.notion.com/v1/databases/${databaseId}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
      },
    }
  );
  if (!response.ok) {
    throw new Error(
      `Failed to fetch guide database properties: ${response.statusText}`
    );
  }
  const data = await response.json();
  return data.properties;
}

// Ensure the Guide database has a Category select property with known options
async function ensureGuideCategoryProperty(notionApiKey, guideDatabaseId) {
  // Base domain categories; we will add more options dynamically if needed
  const categories = [
    "Marketing",
    "Data",
    "Productivity",
    "Engineering",
    "Product",
    "Design",
    "Business",
    "Growth",
    "Content",
  ];

  // Fetch current properties
  const properties = await getDatabaseProperties(notionApiKey, guideDatabaseId);
  if (properties.Category && properties.Category.type === "select") {
    return; // already present
  }

  // Update database to add Category select
  const response = await fetch(
    `https://api.notion.com/v1/databases/${guideDatabaseId}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: {
          Category: {
            select: {
              options: categories.map((name) => ({ name })),
            },
          },
        },
      }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error("Failed to add Category property:", errorText);
    throw new Error(`Failed to add Category property: ${response.statusText}`);
  }
}

// Update a guide page's Category select
async function updateGuideCategory(notionApiKey, pageId, category) {
  try {
    await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: {
          Category: {
            select: { name: category },
          },
        },
      }),
    });
  } catch (error) {
    console.error("Error updating guide category:", error);
  }
}

// Infer category controlled by granularity (0=coarse, 100=fine)
async function inferCategory(openaiApiKey, content, granularity = 50) {
  const coarse = [
    "Marketing",
    "Data",
    "Productivity",
    "Engineering",
    "Business",
  ];
  const medium = [
    "Marketing",
    "Growth",
    "Content",
    "SEO",
    "Data",
    "AI/ML",
    "Analytics",
    "Productivity",
    "Product",
    "Engineering",
    "Design",
    "Business",
  ];
  const fine = [
    "SEO",
    "Growth Marketing",
    "Social Media",
    "Content Creation",
    "Email Marketing",
    "Data Engineering",
    "Data Analytics",
    "MLOps",
    "AI/ML",
    "Time Management",
    "Workflow",
    "Product Management",
    "Frontend",
    "Backend",
    "DevOps",
    "UI/UX",
    "Branding",
    "Sales",
  ];
  const allowed =
    granularity <= 33 ? coarse : granularity >= 67 ? fine : medium;
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: `Classify the content into ONE category from this list only: [${allowed.join(
              ", "
            )}]. Respond with the exact category string only. If unsure, choose the closest broader fit.`,
          },
          { role: "user", content: content.substring(0, 2000) },
        ],
        temperature: 0,
        max_tokens: 10,
      }),
    });

    if (!response.ok) return allowed[0];
    const data = await response.json();
    const raw = (data.choices?.[0]?.message?.content || "").trim();
    const match = allowed.find((c) =>
      raw.toLowerCase().includes(c.toLowerCase())
    );
    return match || allowed[0];
  } catch (e) {
    return allowed[0];
  }
}

async function createGuideItemsWithTags(
  notionApiKey,
  guideDatabaseId,
  topics,
  originalContent,
  guideDbProps,
  entryMetadata = null,
  entryId = null,
  category = null,
  openaiApiKey = null
) {
  let createdCount = 0;
  console.log(`Processing ${topics.length} topics:`, topics);

  for (let i = 0; i < topics.length; i++) {
    const topic = topics[i];
    console.log(`Processing topic ${i + 1}/${topics.length}: "${topic}"`);

    try {
      // Generate topic-specific summary if we have OpenAI key
      const topicSpecificContent = openaiApiKey
        ? await generateNarrativeSummary(openaiApiKey, originalContent, [topic])
        : originalContent;

      await updateOrCreateGuideForTopic(
        notionApiKey,
        null, // We don't have source database ID in this context
        guideDatabaseId,
        openaiApiKey, // Pass OpenAI key for potential future use
        topic,
        topicSpecificContent,
        entryId,
        entryMetadata,
        category,
        topics // Pass ALL topics as potential tags
      );
      createdCount++;
      console.log(`Successfully processed topic: "${topic}"`);
      sendStatusUpdate(`Processed guide item: ${topic}`);
    } catch (error) {
      console.error(`Failed to process guide item for ${topic}:`, error);
      // Continue with next topic instead of breaking
      sendStatusUpdate(`Failed to process: ${topic} - ${error.message}`);
    }
  }

  console.log(
    `Finished processing all topics. Created/updated: ${createdCount}`
  );
  return createdCount;
}

async function updateOrCreateGuideForTopic(
  notionApiKey,
  sourceDatabaseId,
  guideDatabaseId,
  openaiApiKey,
  topic,
  newContent,
  newEntryId,
  entryMetadata = null,
  category = null,
  allTopics = null
) {
  try {
    console.log(`Starting updateOrCreateGuideForTopic for: "${topic}"`);

    // First, check if a guide already exists for this topic
    console.log("Checking for existing guide...");
    const existingGuide = await findExistingGuideForTopic(
      notionApiKey,
      guideDatabaseId,
      topic,
      category
    );

    if (existingGuide) {
      console.log(
        `Found existing guide, updating: "${existingGuide.properties.Name?.title?.[0]?.plain_text}"`
      );
      // Update existing guide
      await updateExistingGuide(
        notionApiKey,
        sourceDatabaseId,
        guideDatabaseId,
        openaiApiKey,
        existingGuide,
        topic,
        newContent,
        newEntryId,
        entryMetadata
      );
      console.log(`Successfully updated existing guide for: "${topic}"`);
    } else {
      console.log(`No existing guide found, creating new one for: "${topic}"`);
      // Create new guide
      await createNewGuideForTopic(
        notionApiKey,
        guideDatabaseId,
        topic,
        newContent,
        newEntryId,
        entryMetadata,
        category,
        allTopics
      );
      console.log(`Successfully created new guide for: "${topic}"`);
    }

    console.log(`Completed updateOrCreateGuideForTopic for: "${topic}"`);
  } catch (error) {
    console.error(`Error in updateOrCreateGuideForTopic for ${topic}:`, error);
    throw error;
  }
}

async function findExistingGuideForTopic(notionApiKey, guideDatabaseId, topic, category = null) {
  try {
    // Build filter to search in same category if provided
    const filter = category 
      ? {
          filter: {
            property: "Category",
            select: {
              equals: category
            }
          },
          page_size: 100,
        }
      : { page_size: 100 };

    // Get existing guides in the same category
    const response = await fetch(
      `https://api.notion.com/v1/databases/${guideDatabaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(filter),
      }
    );

    if (!response.ok) {
      throw new Error(
        `Failed to search for existing guide: ${response.statusText}`
      );
    }

    const data = await response.json();

    // Normalize the topic for comparison
    const normalizedTopic = normalizeTopic(topic);
    console.log(
      `Looking for matches for: "${topic}" (normalized: "${normalizedTopic}")${category ? ` in category "${category}"` : ""}`
    );

    let bestMatch = null;
    let highestScore = 0;

    for (const result of data.results) {
      const title = result.properties.Name?.title?.[0]?.plain_text || "";
      const tags = result.properties.Tag?.multi_select || [];

      const normalizedTitle = normalizeTopic(title);

      // Calculate similarity score
      const score = calculateTopicSimilarity(
        normalizedTopic,
        normalizedTitle,
        tags
      );
      console.log(`Comparing with "${title}" (score: ${score})`);

      if (score > highestScore && score >= 0.6) {
        // Threshold for similarity
        highestScore = score;
        bestMatch = result;
      }
    }

    if (bestMatch) {
      console.log(
        `Found match: "${bestMatch.properties.Name?.title?.[0]?.plain_text}" with score ${highestScore}`
      );
    } else {
      console.log("No suitable match found");
    }

    return bestMatch;
  } catch (error) {
    console.error("Error finding existing guide:", error);
    return null;
  }
}

function normalizeTopic(topic) {
  return topic
    .toLowerCase()
    .replace(/[^\w\s]/g, "") // Remove punctuation
    .replace(
      /\b(strategy|strategies|technique|techniques|method|methods|approach|approaches|best practices|practices|tips|guide|guides|framework|frameworks|tools|management|optimization|implementation|development)\b/g,
      ""
    ) // Remove common words
    .replace(/\s+/g, " ")
    .trim();
}

function calculateTopicSimilarity(topic1, topic2, existingTags) {
  // Exact match
  if (topic1 === topic2) return 1.0;

  // Split into keywords
  const words1 = topic1.split(" ").filter((w) => w.length > 2);
  const words2 = topic2.split(" ").filter((w) => w.length > 2);

  // Calculate keyword overlap
  let commonWords = 0;
  const totalUniqueWords = new Set([...words1, ...words2]).size;

  for (const word1 of words1) {
    for (const word2 of words2) {
      if (
        word1 === word2 ||
        word1.includes(word2) ||
        word2.includes(word1) ||
        areRelatedWords(word1, word2)
      ) {
        commonWords++;
      }
    }
  }

  let similarity = commonWords / Math.max(words1.length, words2.length, 1);

  // Check against existing tags for additional context
  for (const tag of existingTags) {
    const normalizedTag = normalizeTopic(tag.name);
    if (topic1.includes(normalizedTag) || normalizedTag.includes(topic1)) {
      similarity += 0.3;
    }
  }

  return Math.min(similarity, 1.0);
}

function areRelatedWords(word1, word2) {
  const relatedTerms = {
    seo: ["search", "optimization", "organic", "ranking", "google"],
    social: ["twitter", "facebook", "instagram", "linkedin", "media"],
    product: ["development", "creation", "launch", "building", "startup"],
    marketing: ["promotion", "advertising", "growth", "campaign", "branding"],
    business: ["startup", "entrepreneur", "company", "venture", "enterprise"],
    data: ["analytics", "analysis", "research", "insights", "metrics"],
    growth: ["scaling", "expansion", "increase", "boost", "optimization"],
    content: ["writing", "creation", "publishing", "blogging", "copywriting"],
    customer: ["user", "client", "audience", "buyer", "consumer"],
    strategy: ["planning", "tactics", "approach", "framework", "methodology"],
  };

  for (const [key, values] of Object.entries(relatedTerms)) {
    if (
      (word1.includes(key) && values.some((v) => word2.includes(v))) ||
      (word2.includes(key) && values.some((v) => word1.includes(v))) ||
      (values.some((v) => word1.includes(v)) &&
        values.some((v) => word2.includes(v)))
    ) {
      return true;
    }
  }

  return false;
}

async function updateExistingGuide(
  notionApiKey,
  sourceDatabaseId,
  guideDatabaseId,
  openaiApiKey,
  existingGuide,
  topic,
  newContent,
  newEntryId,
  entryMetadata = null,
  category = null
) {
  try {
    console.log(
      `Updating existing guide for "${topic}" with new content length: ${newContent.length}`
    );

    // Get all existing content from the guide
    const existingContent = await extractEntryContent(
      notionApiKey,
      existingGuide.id
    );

    // Get all related entries from source database for this topic
    let allRelatedContent = existingContent;
    if (sourceDatabaseId && openaiApiKey) {
      const allRelatedEntries = await getAllRelatedEntriesForTopic(
        notionApiKey,
        sourceDatabaseId,
        openaiApiKey,
        topic
      );
      allRelatedContent =
        allRelatedEntries.join("\n\n---\n\n") + "\n\n---\n\n" + newContent;
    } else {
      allRelatedContent = existingContent + "\n\n---\n\n" + newContent;
    }

    // Generate comprehensive guide with AI
    // Generate a short narrative enrichment rather than long bullet points
    const updatedGuideContent = openaiApiKey
      ? await generateNarrativeSummary(openaiApiKey, allRelatedContent, [topic])
      : allRelatedContent.substring(0, 1900);

    // Update the existing guide page with new content
    await updateGuideContent(
      notionApiKey,
      existingGuide.id,
      updatedGuideContent
    );

    // Update Category property if provided
    if (category) {
      await updateGuideCategory(notionApiKey, existingGuide.id, category);
    }

    // Also add source references if available
    if (entryMetadata && entryMetadata.sourceUrls.length > 0) {
      await addSourceReferencesToGuide(
        notionApiKey,
        existingGuide.id,
        entryMetadata.sourceUrls
      );
    }

    // Track this entry as processed
    if (newEntryId) {
      await trackProcessedEntry(newEntryId, topic);
    }

    console.log(`Updated existing guide for topic: ${topic}`);
  } catch (error) {
    console.error(`Error updating existing guide for ${topic}:`, error);
    throw error;
  }
}

async function createNewGuideForTopic(
  notionApiKey,
  guideDatabaseId,
  topic,
  content,
  entryId,
  entryMetadata = null,
  category = null,
  allTopics = null
) {
  try {
    console.log(
      `Creating new guide for "${topic}" with content length: ${content.length}`
    );

    const response = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        parent: {
          database_id: guideDatabaseId,
        },
        properties: {
          Name: {
            title: [
              {
                text: {
                  content: topic,
                },
              },
            ],
          },
          Tag: {
            multi_select: [{ name: topic }], // Single topic as tag
          },
          ...(category
            ? {
                Category: {
                  select: { name: category },
                },
              }
            : {}),
        },
        children: [
          {
            object: "block",
            type: "heading_1",
            heading_1: {
              rich_text: [
                {
                  type: "text",
                  text: {
                    content: topic,
                  },
                },
              ],
            },
          },
          {
            object: "block",
            type: "paragraph",
            paragraph: {
              rich_text: [
                {
                  type: "text",
                  text: {
                    content:
                      content.substring(0, 1800) +
                      (content.length > 1800 ? "..." : ""),
                  },
                },
              ],
            },
          },
          ...(category
            ? [
                {
                  object: "block",
                  type: "heading_2",
                  heading_2: {
                    rich_text: [
                      {
                        type: "text",
                        text: { content: `Categoria: ${category}` },
                      },
                    ],
                  },
                },
              ]
            : []),
          ...(entryMetadata && entryMetadata.sourceUrls.length > 0
            ? [
                {
                  object: "block",
                  type: "heading_2",
                  heading_2: {
                    rich_text: [
                      {
                        type: "text",
                        text: {
                          content: "📖 Source References",
                        },
                      },
                    ],
                  },
                },
                ...entryMetadata.sourceUrls.slice(0, 5).map((url) => ({
                  object: "block",
                  type: "paragraph",
                  paragraph: {
                    rich_text: [
                      {
                        type: "text",
                        text: {
                          content: `• ${url}`,
                        },
                        annotations: {
                          code: true,
                        },
                      },
                    ],
                  },
                })),
              ]
            : []),
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Full error response:", errorText);
      console.error("Response status:", response.status);
      console.error("Response statusText:", response.statusText);
      throw new Error(
        `Failed to create new guide: ${response.status} ${response.statusText} - ${errorText}`
      );
    }

    // Track this entry as processed
    if (entryId) {
      await trackProcessedEntry(entryId, topic);
    }

    console.log(`Created new guide for topic: ${topic}`);
  } catch (error) {
    console.error(`Error creating new guide for ${topic}:`, error);
    throw error;
  }
}

async function getAllRelatedEntriesForTopic(
  notionApiKey,
  databaseId,
  openaiApiKey,
  topic
) {
  try {
    // Get all entries from the database
    const response = await fetch(
      `https://api.notion.com/v1/databases/${databaseId}/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          page_size: 100,
        }),
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch all entries: ${response.statusText}`);
    }

    const data = await response.json();
    const allContents = [];

    // Extract content from each entry and filter by relevance to topic
    for (const entry of data.results) {
      const content = await extractEntryContent(notionApiKey, entry.id);
      if (content) {
        // Use AI to determine if this content is relevant to the topic
        const isRelevant = await isContentRelevantToTopic(
          openaiApiKey,
          content,
          topic
        );
        if (isRelevant) {
          allContents.push(content);
        }
      }
    }

    return allContents;
  } catch (error) {
    console.error("Error getting all related entries:", error);
    return [];
  }
}

async function isContentRelevantToTopic(openaiApiKey, content, topic) {
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content:
              "You are an expert content analyzer. Determine if the given content is relevant to a specific topic. Respond with only 'true' or 'false'.",
          },
          {
            role: "user",
            content: `Topic: ${topic}\n\nContent: ${content.substring(
              0,
              1000
            )}\n\nIs this content relevant to the topic?`,
          },
        ],
        temperature: 0.1,
        max_tokens: 10,
      }),
    });

    if (!response.ok) {
      return true; // Default to including content if AI call fails
    }

    const data = await response.json();
    const result = data.choices[0].message.content.toLowerCase().trim();
    return result === "true";
  } catch (error) {
    console.error("Error checking content relevance:", error);
    return true; // Default to including content if check fails
  }
}

async function generateComprehensiveGuide(openaiApiKey, topic, allContent) {
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: `You are an expert knowledge curator and synthesizer. Create a comprehensive, professional guide on "${topic}" by analyzing and synthesizing ALL the provided content. Your guide should:

**Structure & Organization:**
- Start with a clear introduction explaining what ${topic} is
- Use logical sections with descriptive headings (##, ###)
- Include bullet points and numbered lists for clarity

**Content Synthesis:**
- Combine insights from ALL sources intelligently
- Remove duplicate information and contradictions
- Identify patterns and common themes across sources
- Highlight the most valuable strategies and techniques
- Include specific examples and case studies mentioned

**Actionable Value:**
- Focus on practical, implementable advice
- Create step-by-step processes where applicable
- Include best practices and common pitfalls to avoid
- Add key takeaways and important metrics/KPIs

**Professional Quality:**
- Use clear, professional language
- Maintain consistent terminology
- Format in clean markdown
- Create a guide that serves as a definitive resource

This should be a standalone, comprehensive guide that someone could use to master ${topic}.`,
          },
          {
            role: "user",
            content: `Analyze and synthesize this content into a comprehensive guide on "${topic}":\n\n${allContent}`,
          },
        ],
        temperature: 0.7,
        max_tokens: 2000,
      }),
    });

    if (!response.ok) {
      throw new Error(`OpenAI API error: ${response.statusText}`);
    }

    const data = await response.json();
    const guide = data.choices[0].message.content;

    console.log(
      `Generated comprehensive guide length: ${guide.length} for topic: ${topic}`
    );
    return guide;
  } catch (error) {
    console.error("Error generating comprehensive guide:", error);
    return `# ${topic}\n\n${allContent}`;
  }
}

// New: generate short narrative summary (<=1900 chars), no bullet points
async function generateNarrativeSummary(openaiApiKey, content, topics) {
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-3.5-turbo",
        messages: [
          {
            role: "system",
            content: topics.length === 1
              ? `You are an expert editor. Write a cohesive, readable narrative summary focused specifically on "${topics[0]}". Strict requirements:\n- Do NOT use bullet points or numbered lists\n- Prefer short paragraphs and transitions\n- Max 1900 characters total\n- Professional tone\n- Focus specifically on aspects related to "${topics[0]}"\n- Filter out content not directly relevant to "${topics[0]}"\n- End with 1-2 sentences of practical takeaway about "${topics[0]}"`
              : `You are an expert editor. Write a cohesive, readable narrative summary. Strict requirements:\n- Do NOT use bullet points or numbered lists\n- Prefer short paragraphs and transitions\n- Max 1900 characters total\n- Professional tone\n- Integrate key ideas relevant to these topics: ${topics.join(
                  ", "
                )}\n- End with 1-2 sentences of practical takeaway`,
          },
          {
            role: "user",
            content: topics.length === 1
              ? `Extract and summarize only the parts of this content that are relevant to "${topics[0]}" in narrative form (<=1900 characters). Ignore content not related to "${topics[0]}":\n\n${content}`
              : `Summarize this content in narrative form (<=1900 characters):\n\n${content}`,
          },
        ],
        temperature: 0.5,
        max_tokens: 700,
      }),
    });

    if (!response.ok) {
      console.error(
        `OpenAI API error for narrative summary: ${response.statusText}`
      );
      return content.substring(0, 1900);
    }

    const data = await response.json();
    let summary = data.choices[0].message.content || "";
    // Enforce hard cap
    if (summary.length > 1900) summary = summary.substring(0, 1897) + "...";
    return summary;
  } catch (error) {
    console.error("Error generating narrative summary:", error);
    return content.substring(0, 1900);
  }
}

async function updateGuideContent(notionApiKey, pageId, content) {
  try {
    console.log(`Updating guide content with ${content.length} characters`);

    // Add new content - append instead of replacing
    const contentBlocks = parseContentToBlocks(content);

    // Add a divider first
    const dividerBlock = {
      object: "block",
      type: "divider",
      divider: {},
    };

    const allBlocks = [dividerBlock, ...contentBlocks];

    const response = await fetch(
      `https://api.notion.com/v1/blocks/${pageId}/children`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${notionApiKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          children: allBlocks,
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Update guide content error:", errorText);
      throw new Error(`Failed to update guide content: ${response.statusText}`);
    }

    console.log("Guide content updated successfully");
  } catch (error) {
    console.error("Error updating guide content:", error);
    throw error;
  }
}

async function addSourceReferencesToGuide(notionApiKey, pageId, sourceUrls) {
  try {
    const sourceBlocks = [
      {
        object: "block",
        type: "heading_2",
        heading_2: {
          rich_text: [
            {
              type: "text",
              text: {
                content: "📖 New Source References",
              },
            },
          ],
        },
      },
      ...sourceUrls.slice(0, 5).map((url) => ({
        object: "block",
        type: "paragraph",
        paragraph: {
          rich_text: [
            {
              type: "text",
              text: {
                content: `• ${url}`,
              },
              annotations: {
                code: true,
              },
            },
          ],
        },
      })),
    ];

    await fetch(`https://api.notion.com/v1/blocks/${pageId}/children`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${notionApiKey}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        children: sourceBlocks,
      }),
    });
  } catch (error) {
    console.error("Error adding source references:", error);
  }
}

function parseContentToBlocks(content) {
  const lines = content.split("\n");
  const blocks = [];

  for (const line of lines) {
    if (line.trim() === "") continue;

    if (line.startsWith("# ")) {
      blocks.push({
        object: "block",
        type: "heading_1",
        heading_1: {
          rich_text: [
            {
              type: "text",
              text: { content: line.substring(2) },
            },
          ],
        },
      });
    } else if (line.startsWith("## ")) {
      blocks.push({
        object: "block",
        type: "heading_2",
        heading_2: {
          rich_text: [
            {
              type: "text",
              text: { content: line.substring(3) },
            },
          ],
        },
      });
    } else if (line.startsWith("- ")) {
      blocks.push({
        object: "block",
        type: "bulleted_list_item",
        bulleted_list_item: {
          rich_text: [
            {
              type: "text",
              text: { content: line.substring(2) },
            },
          ],
        },
      });
    } else {
      blocks.push({
        object: "block",
        type: "paragraph",
        paragraph: {
          rich_text: [
            {
              type: "text",
              text: { content: line },
            },
          ],
        },
      });
    }
  }

  return blocks;
}

async function trackProcessedEntry(entryId, topic) {
  try {
    const processedEntries = await chrome.storage.local.get([
      "processedEntries",
    ]);
    const entries = processedEntries.processedEntries || {};

    if (!entries[entryId]) {
      entries[entryId] = {
        processedAt: new Date().toISOString(),
        topics: [topic],
      };
    } else if (!entries[entryId].topics.includes(topic)) {
      entries[entryId].topics.push(topic);
    }

    await chrome.storage.local.set({ processedEntries: entries });
  } catch (error) {
    console.error("Error tracking processed entry:", error);
  }
}

async function isEntryAlreadyProcessed(entryId, topic) {
  try {
    const processedEntries = await chrome.storage.local.get([
      "processedEntries",
    ]);
    const entries = processedEntries.processedEntries || {};

    return entries[entryId] && entries[entryId].topics.includes(topic);
  } catch (error) {
    console.error("Error checking if entry is processed:", error);
    return false;
  }
}

function sendStatusUpdate(message) {
  chrome.runtime.sendMessage({
    type: "status",
    message: message,
  });
}

function sendErrorUpdate(message) {
  chrome.runtime.sendMessage({
    type: "error",
    message: message,
  });
}
