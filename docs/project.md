Integrating a Cloudflare MCP Server with Obsidian for Remote Note Capture
Overview and Motivation

Model Context Protocol (MCP) is a framework that allows AI assistants (like Claude or ChatGPT) to use external tools in a structured way. An Obsidian MCP integration would let an AI agent directly read or write notes in your Obsidian vault. Typically, Obsidian data is local-only, which limits connecting to cloud-based AIs
reddit.com
. To bridge this gap, we can deploy an MCP server on Cloudflare (serverless) and develop an Obsidian plugin that acts as a “virtual file” interface. This setup would enable you to push content from an AI conversation straight into your Obsidian vault, even when Obsidian is not actively open or accessible from the internet, with proper authentication to prevent abuse.

 

Several pieces of prior art inform this plan: Cloudflare’s support for hosting MCP servers, existing Obsidian integration projects, and secure webhook mechanisms. For example, the community has built Obsidian MCP servers that run locally (or via Cloudflare Tunnel) to expose vault access to AI
reddit.com
. There’s also an Obsidian Webhooks plugin that uses a cloud buffer (Firebase) to append text to your vault via web requests
github.com
github.com
. Our goal is to combine these ideas using Cloudflare’s serverless platform and a custom Obsidian plugin in TypeScript.

Cloudflare MCP Server Setup

Cloudflare provides a ready-made framework for MCP servers via Workers. You can quickly bootstrap a project using their template. For instance, Cloudflare’s docs show you can run:

npm create cloudflare@latest -- my-mcp-server --template=cloudflare/ai/demos/remote-mcp-authless


This creates a skeleton MCP server project that you can deploy to Cloudflare Workers
developers.cloudflare.com
developers.cloudflare.com
. By default this example is authless (open to anyone)
lobehub.com
. Cloudflare’s guide suggests starting without auth and then adding it once things work
developers.cloudflare.com
. The server will be accessible at a URL like https://<your-project>.<your-account>.workers.dev/sse and can immediately be connected to using Cloudflare’s AI Playground or an MCP client
lobehub.com
lobehub.com
.

 

Adding custom tools: The template includes a basic set of tools (often a simple example like a calculator). We will extend it with tools to interact with Obsidian notes. Cloudflare’s documentation notes that you can define new tools in the Worker by calling this.server.tool(...) in the server’s init logic
lobehub.com
. Our plan is to add at least one tool, e.g. “append_note”, which the AI can invoke to send text to Obsidian. We might also add a “create_note” tool for creating a new note in a specified folder. The tool implementation in the Cloudflare Worker needs to handle storing the incoming note content or routing it appropriately (discussed below in “Data Storage & Sync”).

 

Enabling authentication: To prevent unauthorized usage of our MCP endpoint (and avoid being “spammed”), we should enable OAuth-based auth. Cloudflare offers an OAuth template (using GitHub by default) that wraps the MCP server with login/authorization flows
developers.cloudflare.com
developers.cloudflare.com
. You can initialize a project with authentication via:

npm create cloudflare@latest -- my-mcp-server-github-auth --template=cloudflare/ai/demos/remote-mcp-github-oauth


Using this, the Worker will require OAuth login (redirecting to GitHub) and issue tokens to clients
developers.cloudflare.com
developers.cloudflare.com
. This is powerful if you plan to expose the MCP server to multiple trusted users or AIs – for example, you could restrict calls to only your own GitHub account. Alternatively, for a simpler approach, one could implement a static API key check (e.g. expecting a secret in headers). But since Cloudflare “provides the whole package” for OAuth, using their built-in solution is robust and avoids rolling your own auth. In summary, start with authless for initial testing, then integrate the OAuth flow so only authenticated requests (from you/your AI client) can use the note-writing tool
developers.cloudflare.com
.

Designing the “Virtual File” Integration

With a Cloudflare MCP server running, the next challenge is getting the content into Obsidian. Obsidian doesn’t have a native remote API or cloud endpoint (it’s local-first by design
forum.obsidian.md
), so we’ll create a companion Obsidian plugin (TypeScript) to act on incoming data. This plugin essentially creates a bridge between the cloud MCP server and your local vault – effectively a “virtual file” or inbox that the cloud can write to.

 

Approach 1: Direct Vault API Calls (live write) – One theoretical method is to have the Cloudflare Worker call directly into Obsidian’s local REST API plugin
github.com
github.com
. The Obsidian Local REST API (community plugin) exposes HTTP endpoints (on localhost, with an API key) to read or modify notes. There is even an existing MCP server (MarkusPfundstein’s mcp-obsidian) that uses this: it runs as a separate process and forwards tool calls to Obsidian’s REST API
github.com
github.com
. We could mimic that on Cloudflare: when “append_note” is invoked, the Worker performs an HTTP request to your computer’s tunnel URL (Cloudflare Tunnel or similar) which forwards to Obsidian’s REST interface. However, this requires your Obsidian to be open and your PC online at that moment, and a secure tunnel set up. It’s doable (the Reddit MCP author mentions using Cloudflare Tunnel to break the local barrier
reddit.com
), but it adds complexity and reliance on your device’s uptime.

 

Approach 2: Cloud Buffer & Plugin Sync (store-and-forward) – A more resilient approach is to use the cloud as a buffer. In this design, the Cloudflare Worker, upon receiving an AI tool call (with some text content and maybe a target filename), will store the data in a temporary cloud storage (such as Cloudflare KV, Durable Object, or D1 database). Then, the Obsidian plugin periodically checks the cloud storage for new content and writes it into the local vault (appending to a designated note or creating a new note as configured). This decouples the timing – the AI can push notes anytime (even if Obsidian is closed), and the next time you open Obsidian, the plugin will sync those down. It’s similar to how the Obsidian Webhooks plugin works: users send markdown text via a webhook URL, which a cloud service holds until the plugin pulls it and appends to a note
github.com
github.com
. In our case, we’ll be implementing that cloud buffer ourselves on Cloudflare.

 

For storage, Cloudflare KV (a simple key-value store) could suffice if we just have one “inbox” note – e.g. store all pending text in one key. A more advanced setup might use a Durable Object to manage a queue of incoming snippets (ensuring no data loss or race conditions). Given the requirement “one file or notes in one specific folder”, we have a couple of options:

Single file (append-only): All incoming text is appended to a single Markdown file (like an “AI Inbox” note in Obsidian). This is straightforward – the Worker can accumulate the text (perhaps with timestamps or separators) in a KV entry. The Obsidian plugin will fetch that entry, append it to the local file, then clear the entry (to avoid duplications). This is essentially what the Spotify IFTTT example does: it posts a formatted line to the webhook, which gets appended to a note via the plugin
github.com
.

Multiple notes: Alternatively, allow the AI to specify a note title or key. For instance, the tool call could include parameters like filename and content. The Cloudflare Worker could write each piece of content to a separate KV key (or a JSON structure) per filename. The Obsidian plugin would then create or update those notes accordingly in a target folder. This approach is more flexible (the AI could create new notes on the fly). It requires a bit more logic but is doable. We’d also want to sanitize or restrict file names (to prevent any path issues or abuse – especially since this is exposed to an AI).

Obsidian Plugin Implementation: The plugin will run inside Obsidian (desktop app) and do roughly the following:

On startup (and perhaps periodically on a timer or triggered by a command), connect to the Cloudflare Worker to check for new content. This could be a simple HTTP GET request to a specific endpoint (e.g. /fetchNotes?token=XYZ) which returns any new notes or appended text. The request will include an authorization token or API key that the Worker expects (to ensure only the plugin can fetch the data, if we didn’t implement full OAuth for this path). In an OAuth setup, the plugin itself might need an OAuth flow – that’s complex, so for simplicity, we might give the plugin a separate secret to query the Worker’s storage endpoint securely.

If using KV for single-file: the Worker could return the accumulated content (and maybe clear it atomically). The plugin takes that content and uses Obsidian’s API (app.vault methods) to open the designated file (say “AI Inbox.md”) and append the text. Then it saves the file. If using multiple notes: the Worker might return an array of {filename, content} items. The plugin would iterate each, create the note (if not exist) in the configured folder, or append if it exists, then mark as synced (which the Worker can do by clearing those entries).

Optionally, we can have the plugin confirm back to the Worker that it received the notes (to delete them from cloud storage). With KV, a simple approach is “read and delete” in one operation (the Worker could send data and wipe the stored value as part of the fetch request handling).

We should also consider rate/volume: Typically these note snippets will be short (a few paragraphs at most). KV writes are limited in size (up to 25 KB per value in Workers KV), which should be fine for small notes; if larger, Durable Objects or chunking might be needed.

Real-time updates: If near-instant sync is desired, we could make the plugin open a persistent connection. Cloudflare Workers support Server-Sent Events (SSE) or WebSockets to some extent. We could implement an SSE endpoint in a Durable Object that the plugin subscribes to. Then the Worker (on an “append_note” call) would not only save the data but also notify any connected plugin client via SSE to fetch immediately. This would be the most seamless (notes appear in Obsidian almost instantly when pushed). However, this adds complexity and potential connectivity issues; a simpler polling approach might be sufficient initially (e.g., plugin polls every N seconds or just rely on user opening Obsidian).

Step-by-Step Plan

Bringing it all together, here’s a concrete plan:

Set up Cloudflare MCP Server: Use Cloudflare’s CLI or GitHub deploy to create a new Workers project for an MCP server. Start with the auth-less template to get it running
developers.cloudflare.com
. Verify it works by connecting with the Cloudflare AI Playground (or using the MCP Inspector tool)
developers.cloudflare.com
developers.cloudflare.com
. Then integrate GitHub OAuth by switching to the remote-mcp-github-oauth template or manually adding an OAuthProvider in the Worker (per Cloudflare’s docs)
developers.cloudflare.com
developers.cloudflare.com
. Register a GitHub OAuth app for the production URL as described
developers.cloudflare.com
developers.cloudflare.com
. This will give you an authenticated MCP endpoint accessible only to your logged-in agent.

Implement Note Tools in the MCP Server: In the Worker’s src/index.ts, add a custom tool. For example:

Tool name: "obsidian_append_note" (following a naming convention).

Input parameters: maybe text (the content to append) and optionally noteName or folder.

Implementation: the tool’s callback should take the input and save it. Here we add logic to interact with KV or DO. For instance, if single-note mode, do something like KV.put("inbox", existing + text) (in reality, you’d fetch the current value, concatenate, and put it back – possibly using atomic operations if available). Or if multi-note, use KV.put("note:<name>", text) for each (or append if key exists).

Keep the tool simple: it doesn’t need to do heavy formatting – just store raw markdown text as provided. The AI can format it beforehand (e.g., add a timestamp or list marker if desired) as part of the prompt.

You might also implement a read tool (e.g., "obsidian_read_note") if you want the AI to retrieve notes, but the question focus is on pushing content, so this is optional. In any case, define only the minimal tools needed to avoid exposing too much.

Secure the Tool Endpoints: Because our MCP server itself will be behind OAuth, only an authenticated AI client can call the tools. This is likely sufficient security. But if you decided not to use full OAuth, ensure that the tool logic itself verifies a secret. (However, with MCP, typically the client has to connect via SSE and would need to know any required token – using the OAuth flow is cleaner for client support, since Claude Desktop’s mcp-remote proxy can handle the token exchange after you log in once).

Develop the Obsidian Plugin (“Virtual File” plugin): Using the Obsidian sample plugin template (TypeScript), create a plugin that does the following:

Has settings for the user to input any needed details (e.g., an API endpoint URL for the Cloudflare Worker, and perhaps an API token if using a custom auth method).

Onload (or on an interval), fetches new note content from the Worker. For example, the plugin could perform a GET request to https://<worker>.workers.dev/fetch (we would implement a HTTP handler in the Worker for this fetch route, separate from the MCP SSE route). This request should include authentication: with OAuth, it might include a bearer token obtained via a device flow or saved from a previous login. If that’s too complex, we can cheat by having the Worker define a separate API key for the plugin – e.g., the plugin includes header Authorization: Bearer <PLUGIN_TOKEN> that the Worker checks (this token could be stored as an environment variable on Cloudflare and also set in the plugin config).

The Worker’s /fetch route would read from KV/durable storage whatever content has been accumulated. For single-note: it returns the blob of new text (and then clears it). For multiple: it might return a JSON of note names and texts.

The plugin receives this data. If single-note mode, it opens/appends to the configured “target file” (which could be a setting, defaulting to something like “MCP Inbox.md”). If the file doesn’t exist, create it (using app.vault.create or similar). Append the text (with a divider or timestamp if needed) and save.

If multiple-note mode, the plugin ensures the target folder exists, then for each item either creates a new file (note) or appends if it already exists (depending on desired behavior – perhaps always treat it as new note content rather than true appending in this mode).

Provide a command in Obsidian (via the plugin’s command palette) to “Sync MCP Notes Now” so the user can manually trigger a fetch at any time. Also, automatically fetch on startup (so any notes pushed while Obsidian was closed are captured).

(Optional advanced) – If real-time updates are desired and feasible, the plugin could maintain an SSE connection. But Obsidian plugins running in the Electron app might not easily keep a socket alive in the background. Initially, manual or periodic sync is fine.

Test End-to-End: Finally, test the entire flow. In your AI client (e.g., Claude Desktop or another MCP-compatible client), configure a server entry pointing to your Cloudflare MCP URL (Claude Desktop uses a local proxy command mcp-remote to connect to remote servers
lobehub.com
lobehub.com
, as described in Cloudflare’s guide). After setup, you should see your custom tool (“obsidian_append_note”) listed. Try prompting the AI: “Take the last answer and save it to my notes using the obsidian tool.” The AI (if correctly instructed) will invoke the tool with the given text. On Cloudflare’s side, verify the tool was called and data stored (Cloudflare’s logs or using the MCP Inspector can help). Then open Obsidian – the plugin should fetch the update and your note should contain the new text.

Refinement: Based on testing, refine things like:

Rate limiting and size: ensure a single call doesn’t overflow KV limits. Possibly chunk large text or have the AI summarizing content if too large.

Error handling: if the Cloudflare call fails or the plugin can’t reach the server (network down, etc.), make sure it doesn’t crash. Maybe queue another attempt or warn the user.

Security: Confirm that the OAuth or token protections work. For instance, try calling the Worker’s endpoint with a wrong token to ensure it rejects appropriately.

Optional features: You could add an Obsidian -> AI capability too. For example, a tool to read a note (the Worker would fetch note content if available). But that would require the vault’s data to be accessible – either via Obsidian REST API through a tunnel, or by the plugin pushing data out. One step at a time; initially focusing on writing into Obsidian is simpler.

Conclusion

In summary, you can indeed create a Cloudflare-hosted MCP server tailored for Obsidian integration and a companion Obsidian plugin to serve as a “virtual file” target. This setup lets you seamlessly append or create notes in your vault from an AI conversation. The Cloudflare side handles the AI tool protocol with robust authentication (e.g., OAuth login via GitHub)
developers.cloudflare.com
developers.cloudflare.com
, and the Obsidian side ensures the data eventually syncs into your local vault. Others have done similar things in pieces – for example, using Cloudflare Workers to host MCP servers
lobehub.com
 and using webhook services to send text into Obsidian
github.com
github.com
 – and our plan combines these into an end-to-end solution in TypeScript.

 

By following this plan, you’ll have a secure and efficient pipeline: whenever you tell your AI “save this to Obsidian,” it will call the MCP tool, your Cloudflare worker will catch the data, and your Obsidian plugin will pull it into your notes. This gives you the convenience of quick note-taking via AI, with the content ultimately residing in your Obsidian vault, which can then sync across devices as usual. Happy coding!

 

Sources:

Cloudflare Workers & MCP: Deploying remote MCP servers (auth & auth-less)
developers.cloudflare.com
developers.cloudflare.com

Cloudflare MCP example usage and tool extension
lobehub.com
lobehub.com

Obsidian MCP context (local vs remote via Cloudflare Tunnel)
reddit.com
reddit.com

Obsidian Webhooks plugin approach (cloud buffer to Obsidian)
github.com
github.com

Sources

Research
Sources
ChatGPT can make mistakes. Check important info.
