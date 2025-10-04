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

          // Get current content from KV
          const key = `note:${noteName}`;
          const existing = (await env.NOTES_KV.get(key)) || '';

          // Append new content with timestamp
          const timestamp = new Date().toISOString();
          const newContent = existing + `\n\n---\n*Added: ${timestamp}*\n\n${text}`;

          // Store back to KV
          await env.NOTES_KV.put(key, newContent);

          return {
            content: [
              {
                type: 'text',
                text: `Successfully queued text for note "${noteName}". It will be synced to Obsidian on next plugin check.`,
              },
            ],
          };
        }

        throw new Error(`Unknown tool: ${request.params.name}`);
      });

      // Create SSE transport
      const transport = new SSEServerTransport('/message', request);
      await server.connect(transport);

      return new Response(null, {
        status: 101,
        headers: corsHeaders,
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
