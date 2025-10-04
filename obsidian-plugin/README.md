# Virtual Memories - Obsidian Plugin

Sync notes from a cloud MCP server to your Obsidian vault. This plugin enables remote note capture from AI conversations.

## Features

- ☁️ **Cloud Sync** - Fetch notes from MCP server buffer
- 🔄 **Auto-sync** - Configurable automatic syncing
- 🔐 **Secure** - API key authentication support
- 📁 **Flexible** - Choose target folder for notes
- ⚡ **Manual Control** - Sync on-demand via command or ribbon

## Installation

### Manual Installation

1. Download the latest release files:
   - `main.js`
   - `manifest.json`
   - `styles.css`

2. Create plugin directory:
   ```
   /path/to/vault/.obsidian/plugins/virtual-memories/
   ```

3. Copy the files to the plugin directory

4. Enable the plugin in Obsidian:
   - Settings → Community Plugins
   - Disable "Safe Mode" if needed
   - Enable "Virtual Memories"

### Development

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build:
   ```bash
   npm run build
   ```
4. Copy to your vault's plugin folder

## Configuration

Open Settings → Virtual Memories:

- **MCP Server URL** - Your Cloudflare Worker URL (e.g., `https://your-worker.workers.dev`)
- **API Key** - Optional API key for authentication
- **Target Folder** - Optional folder for notes (default: vault root)
- **Auto Sync** - Enable/disable automatic syncing
- **Sync Interval** - Sync frequency in seconds (default: 60)

## Usage

### Manual Sync

- Click the cloud icon in the ribbon
- Or use Command Palette → "Sync MCP Notes Now"

### Auto Sync

Enable in settings for automatic periodic syncing.

### On Startup

The plugin automatically syncs when Obsidian starts.

## How It Works

1. AI assistant writes to MCP server via `obsidian_append_note` tool
2. Content is buffered in Cloudflare KV
3. Plugin fetches and writes to vault
4. Notes are auto-deleted from buffer after sync

## Note Format

Notes are stored as:
- Filename: `{noteName}.md`
- Location: Target folder or vault root
- Existing notes: Content is appended
- New notes: File is created

## Troubleshooting

### Plugin doesn't sync

- Verify MCP Server URL in settings
- Check API key if configured
- Open Developer Console (Ctrl+Shift+I) for errors
- Ensure network connectivity

### Duplicate notes

- Notes should auto-delete after fetch
- Check for multiple plugin instances
- Verify sync interval settings

### Authentication errors

- Confirm API key matches server configuration
- Check server logs for authentication issues

## Development

Build in watch mode:
```bash
npm run dev
```

Type check:
```bash
npx tsc --noEmit
```

## API

### Settings Interface

```typescript
interface VirtualMemoriesSettings {
  mcpServerUrl: string;
  apiKey: string;
  targetFolder: string;
  autoSync: boolean;
  syncInterval: number;
}
```

### Commands

- `sync-mcp-notes` - Manually sync notes

## License

MIT
