import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

interface Env {
  NOTES_KV: KVNamespace;
  API_KEY?: string;
}

/**
 * Sanitizes note names to prevent path traversal attacks and ensure valid filenames
 * @param name - The note name to sanitize
 * @returns A safe note name
 */
function sanitizeNoteName(name: string): string {
  // Remove path separators and potentially dangerous characters
  let sanitized = name
    .replace(/[/\\]/g, '') // Remove path separators
    .replace(/\.\./g, '') // Remove parent directory references
    .replace(/[<>:"|?*\x00-\x1F]/g, '') // Remove invalid filename characters
    .trim();

  // Limit length (max 200 chars for the note name)
  sanitized = sanitized.slice(0, 200);

  // If empty after sanitization, use default
  if (!sanitized) {
    sanitized = 'MCP Inbox';
  }

  return sanitized;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // CORS headers for all responses
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };

    // Handle OPTIONS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // MCP SSE endpoint
    if (url.pathname === '/sse' && request.method === 'POST') {
      const server = new Server(
        {
          name: 'obsidian-mcp-server',
          version: '0.1.0',
        },
        {
          capabilities: {
            tools: {},
          },
        }
      );

      // Register tool handlers
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [
          {
            name: 'obsidian_append_note',
            description: 'Append text to a note in Obsidian. The text will be buffered in the cloud and synced to Obsidian when the plugin checks for updates.',
            inputSchema: {
              type: 'object',
              properties: {
                text: {
                  type: 'string',
                  description: 'The markdown text to append to the note',
                },
                noteName: {
                  type: 'string',
                  description: 'Optional: name of the note (without .md extension). Defaults to "MCP Inbox"',
                },
              },
              required: ['text'],
            },
          },
        ],
      }));

      server.setRequestHandler(CallToolRequestSchema, async (request) => {
        if (request.params.name === 'obsidian_append_note') {
          const { text, noteName = 'MCP Inbox' } = request.params.arguments as {
            text: string;
            noteName?: string;
          };

          // Sanitize note name to prevent path traversal
          const safeName = sanitizeNoteName(noteName);

          // Get current content from KV
          const key = `note:${safeName}`;
          const existing = (await env.NOTES_KV.get(key)) || '';

          // Append new content (with separator if content already exists)
          const separator = existing ? '\n\n' : '';
          const newContent = existing + separator + text;

          // Store back to KV
          await env.NOTES_KV.put(key, newContent);

          return {
            content: [
              {
                type: 'text',
                text: `Successfully queued text for note "${safeName}". It will be synced to Obsidian on next plugin check.`,
              },
            ],
          };
        }

        throw new Error(`Unknown tool: ${request.params.name}`);
      });

      // Create SSE transport and let it handle the response
      const transport = new SSEServerTransport('/message', request);
      await server.connect(transport);

      // The transport handles the SSE response, so we don't return anything here
      // This prevents the "Response already sent" error
      return transport.response;
    }

    // Fetch endpoint for Obsidian plugin to retrieve notes
    if (url.pathname === '/fetch' && request.method === 'GET') {
      // Check API key if configured
      const apiKey = env.API_KEY;
      if (apiKey) {
        const authHeader = request.headers.get('Authorization');
        if (!authHeader || authHeader !== `Bearer ${apiKey}`) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
      }

      // Get all notes from KV (keys starting with "note:")
      const notes: { noteName: string; content: string }[] = [];

      // List all keys with prefix "note:"
      const list = await env.NOTES_KV.list({ prefix: 'note:' });

      for (const key of list.keys) {
        const content = await env.NOTES_KV.get(key.name);
        if (content) {
          const noteName = key.name.replace('note:', '');
          notes.push({ noteName, content });
          // Delete the note after fetching to prevent duplicates
          await env.NOTES_KV.delete(key.name);
        }
      }

      return new Response(JSON.stringify({ notes }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Health check
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(
        JSON.stringify({ status: 'ok', service: 'obsidian-mcp-server' }),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response('Not Found', { status: 404, headers: corsHeaders });
  },
};
