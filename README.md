# Notion Summary Generator Chrome Extension

A Chrome extension that automatically analyzes the latest entry in a Notion database, identifies key topics using OpenAI, and creates a structured guide database with organized content.

## Features

- 🔐 Secure API key storage using Chrome's sync storage
- 🤖 AI-powered content analysis using OpenAI GPT-3.5-turbo
- 📊 Automatic extraction of the latest database entry
- 📝 Intelligent topic identification and categorization
- 🗂️ Automatic creation of a "Guide" database with structured content
- ⚡ Real-time status updates during processing
- 🎨 Modern, responsive UI design

## Installation

### Prerequisites

1. **Notion API Key**:

   - Go to [Notion Developers](https://developers.notion.com/)
   - Create a new integration
   - Copy the "Internal Integration Token"

2. **OpenAI API Key**:

   - Go to [OpenAI Platform](https://platform.openai.com/api-keys)
   - Create a new API key
   - Ensure you have credits available

3. **Notion Database ID**:
   - Open your Notion database
   - Copy the ID from the URL (the part after the last slash)
   - Example: `https://notion.so/workspace/1234567890abcdef` → `1234567890abcdef`

### Extension Installation

1. **Download the Extension**:

   - Clone or download this repository
   - Extract the files to a folder

2. **Load in Chrome**:

   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select the folder containing the extension files

3. **Configure the Extension**:
   - Click the extension icon in your Chrome toolbar
   - Enter your Notion API key, OpenAI API key, and database ID
   - Click "Start Processing"

## Usage

1. **Setup**: Enter your API keys and database ID in the extension popup
2. **Process**: Click "Start Processing" to begin analysis
3. **Monitor**: Watch real-time status updates as the extension:
   - Fetches the latest database entry
   - Extracts and analyzes content
   - Identifies key topics using AI
   - Creates guide items in a new database

## How It Works

### Step 1: Database Analysis

- Connects to your Notion database using the API
- Retrieves the most recent entry (sorted by creation time)
- Extracts all text content from the entry

### Step 2: AI Processing

- Sends the content to OpenAI's GPT-3.5-turbo model
- Analyzes the content to identify 3-5 main topics or themes
- Returns structured topic data

### Step 3: Guide Creation

- Searches for an existing "Guide" database or creates a new one
- Creates individual guide items for each identified topic
- Updates each item with relevant content and metadata

## Database Structure

The extension creates a "Guide" database with the following properties:

- **Topic**: The main topic/title of the guide
- **Content**: Rich text content related to the topic
- **Last Updated**: Date when the guide was last modified

## API Permissions

The extension requires the following permissions:

- **Storage**: To save your API keys securely
- **Active Tab**: To interact with web pages
- **Scripting**: To execute content scripts
- **Host Permissions**:
  - `https://api.notion.com/*` - For Notion API calls
  - `https://api.openai.com/*` - For OpenAI API calls

## Security

- API keys are stored securely using Chrome's sync storage
- Keys are encrypted and synced across your Chrome profile
- No data is sent to third-party servers except Notion and OpenAI APIs
- All API calls are made directly from the extension

## Troubleshooting

### Common Issues

1. **"Failed to fetch database"**

   - Verify your Notion API key is correct
   - Ensure the database ID is correct
   - Check that your integration has access to the database

2. **"OpenAI API error"**

   - Verify your OpenAI API key is correct
   - Ensure you have sufficient credits in your OpenAI account
   - Check your API usage limits

3. **"No entries found"**

   - Ensure your database has at least one entry
   - Verify the database ID points to the correct database

4. **"Failed to create guide database"**
   - Ensure your Notion integration has permission to create databases
   - Check that you have access to create content in the workspace

### Debug Mode

To enable debug logging:

1. Open Chrome DevTools
2. Go to the Console tab
3. Look for messages from the extension

## Development

### File Structure

```
├── manifest.json      # Extension configuration
├── popup.html        # User interface
├── popup.js          # UI logic and form handling
├── background.js     # Main processing logic
├── content.js        # Content script (minimal)
├── styles.css        # UI styling
└── README.md         # This file
```

### Key Functions

- `processNotionDatabase()`: Main processing pipeline
- `getLatestDatabaseEntry()`: Fetches the most recent database entry
- `extractEntryContent()`: Extracts text content from Notion blocks
- `analyzeContentWithOpenAI()`: Uses AI to identify topics
- `createOrFindGuideDatabase()`: Manages the guide database
- `createGuideItems()`: Creates individual guide entries

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Support

For issues or questions:

1. Check the troubleshooting section above
2. Review the console logs for error messages
3. Verify your API keys and permissions
4. Ensure your Notion workspace allows integrations

## Changelog

### Version 1.0

- Initial release
- Basic Notion database processing
- OpenAI integration for topic analysis
- Guide database creation and management
- Modern UI with real-time status updates
