# Obsidian MCP Server

A Cloudflare Worker that implements the Model Context Protocol (MCP) for Obsidian integration.

## Features

- **MCP SSE Endpoint** - Server-Sent Events endpoint for MCP clients
- **Note Buffering** - Stores notes in Cloudflare KV until synced
- **API Authentication** - Optional API key protection
- **Fetch Endpoint** - REST API for Obsidian plugin to retrieve notes

## API

### MCP Tool: `obsidian_append_note`

Append text to a note in Obsidian.

**Parameters:**
- `text` (string, required) - Markdown text to append
- `noteName` (string, optional) - Note name without .md extension (default: "MCP Inbox")

### HTTP Endpoints

- `POST /sse` - MCP SSE endpoint for AI clients
- `GET /fetch` - Fetch buffered notes (requires API key if configured)
- `GET /health` - Health check endpoint

## Development

1. Install dependencies:
```bash
npm install
```

2. Create `.dev.vars` from example:
```bash
cp .dev.vars.example .dev.vars
# Edit .dev.vars with your settings
```

3. Run locally:
```bash
npm run dev
```

4. Test with MCP Inspector:
```bash
npx @modelcontextprotocol/inspector http://localhost:8787/sse
```

## Deployment

1. Create KV namespaces:
```bash
wrangler kv:namespace create "NOTES_KV"
wrangler kv:namespace create "NOTES_KV" --preview
```

2. Update `wrangler.toml` with KV namespace IDs

3. Set production secrets:
```bash
wrangler secret put API_KEY
```

4. Deploy:
```bash
npm run deploy
```

## Environment Variables

- `API_KEY` (optional) - API key for authentication

## KV Storage Schema

Notes are stored with the key pattern: `note:{noteName}`

Example:
- Key: `note:MCP Inbox`
- Value: Markdown text content

Notes are automatically deleted after being fetched by the plugin.
