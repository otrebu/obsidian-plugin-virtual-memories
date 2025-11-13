import { App, Plugin, PluginSettingTab, Setting, Notice, TFile } from 'obsidian';

interface VirtualMemoriesSettings {
	mcpServerUrl: string;
	apiKey: string;
	targetFolder: string;
	autoSync: boolean;
	syncInterval: number; // in seconds
	addTimestamps: boolean;
}

const DEFAULT_SETTINGS: VirtualMemoriesSettings = {
	mcpServerUrl: '',
	apiKey: '',
	targetFolder: '',
	autoSync: false,
	syncInterval: 60,
	addTimestamps: true,
};

/**
 * Sanitizes note names to prevent path traversal attacks and ensure valid filenames
 * This matches the sanitization on the server side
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

export default class VirtualMemoriesPlugin extends Plugin {
	settings: VirtualMemoriesSettings;
	syncIntervalId: number | null = null;

	async onload() {
		await this.loadSettings();

		// Add ribbon icon
		this.addRibbonIcon('cloud-download', 'Sync MCP Notes', async () => {
			await this.syncNotes();
		});

		// Add command to sync notes
		this.addCommand({
			id: 'sync-mcp-notes',
			name: 'Sync MCP Notes Now',
			callback: async () => {
				await this.syncNotes();
			},
		});

		// Add settings tab
		this.addSettingTab(new VirtualMemoriesSettingTab(this.app, this));

		// Start auto-sync if enabled
		if (this.settings.autoSync) {
			this.startAutoSync();
		}

		// Sync on startup
		await this.syncNotes();
	}

	onunload() {
		this.stopAutoSync();
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	startAutoSync() {
		this.stopAutoSync(); // Clear any existing interval
		if (this.settings.syncInterval > 0) {
			this.syncIntervalId = window.setInterval(
				async () => await this.syncNotes(),
				this.settings.syncInterval * 1000
			);
		}
	}

	stopAutoSync() {
		if (this.syncIntervalId !== null) {
			window.clearInterval(this.syncIntervalId);
			this.syncIntervalId = null;
		}
	}

	async syncNotes(retries = 3) {
		// Validate settings
		if (!this.settings.mcpServerUrl) {
			new Notice('Please configure MCP Server URL in settings');
			return;
		}

		let lastError: Error | null = null;

		// Retry loop with exponential backoff
		for (let attempt = 0; attempt < retries; attempt++) {
			try {
				// Fetch notes from the MCP server
				const headers: Record<string, string> = {
					'Content-Type': 'application/json',
				};

				if (this.settings.apiKey) {
					headers['Authorization'] = `Bearer ${this.settings.apiKey}`;
				}

				const response = await fetch(`${this.settings.mcpServerUrl}/fetch`, {
					method: 'GET',
					headers,
				});

				if (!response.ok) {
					// Don't retry on authentication errors (401) or not found (404)
					if (response.status === 401) {
						throw new Error(`Authentication failed. Please check your API key in settings.`);
					}
					if (response.status === 404) {
						throw new Error(`MCP server not found. Please verify the server URL in settings.`);
					}
					if (response.status === 500) {
						throw new Error(`Server error. The MCP server encountered an internal error.`);
					}
					// Retry on other errors
					throw new Error(`Server returned ${response.status}: ${response.statusText}`);
				}

				const data = await response.json() as { notes: { noteName: string; content: string }[] };

				if (data.notes.length === 0) {
					new Notice('No new notes to sync');
					return;
				}

				// Process each note
				for (const note of data.notes) {
					await this.processNote(note.noteName, note.content);
				}

				new Notice(`Synced ${data.notes.length} note(s)`);
				return; // Success - exit retry loop
			} catch (error) {
				lastError = error;
				console.error(`Sync attempt ${attempt + 1} failed:`, error);

				// Check for network errors
				const isNetworkError = error.message.includes('fetch') ||
									   error.message.includes('network') ||
									   error.message.toLowerCase().includes('failed to fetch');

				// Don't retry on authentication or configuration errors
				if (error.message.includes('Authentication failed') ||
					error.message.includes('not found')) {
					new Notice(error.message);
					return;
				}

				// If this isn't the last attempt and it's a retryable error, wait before retrying
				if (attempt < retries - 1) {
					const delay = 2000 * Math.pow(2, attempt); // Exponential backoff: 2s, 4s, 8s
					if (isNetworkError) {
						console.log(`Network error detected. Retrying in ${delay}ms...`);
					} else {
						console.log(`Retrying in ${delay}ms...`);
					}
					await new Promise(resolve => setTimeout(resolve, delay));
				}
			}
		}

		// All retries failed
		if (lastError) {
			console.error('All sync attempts failed:', lastError);
			const errorMsg = lastError.message.toLowerCase().includes('fetch') ||
							 lastError.message.toLowerCase().includes('network')
				? `Network error: Unable to connect to MCP server after ${retries} attempts. Please check your internet connection and server URL.`
				: `Failed to sync notes after ${retries} attempts: ${lastError.message}`;
			new Notice(errorMsg);
		}
	}

	async processNote(noteName: string, content: string) {
		// Sanitize the note name for additional safety
		const safeName = sanitizeNoteName(noteName);
		const fileName = `${safeName}.md`;
		const folder = this.settings.targetFolder;

		// Ensure folder exists
		if (folder) {
			const folderExists = this.app.vault.getAbstractFileByPath(folder);
			if (!folderExists) {
				await this.app.vault.createFolder(folder);
			}
		}

		const filePath = folder ? `${folder}/${fileName}` : fileName;

		// Add timestamp if enabled
		let contentToAdd = content;
		if (this.settings.addTimestamps) {
			const timestamp = new Date().toISOString();
			contentToAdd = `---\n*Synced: ${timestamp}*\n\n${content}`;
		}

		// Check if file exists
		const file = this.app.vault.getAbstractFileByPath(filePath);

		if (file instanceof TFile) {
			// Append to existing file
			const existingContent = await this.app.vault.read(file);
			await this.app.vault.modify(file, existingContent + '\n\n' + contentToAdd);
		} else {
			// Create new file
			await this.app.vault.create(filePath, contentToAdd);
		}
	}
}

class VirtualMemoriesSettingTab extends PluginSettingTab {
	plugin: VirtualMemoriesPlugin;

	constructor(app: App, plugin: VirtualMemoriesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		new Setting(containerEl)
			.setName('MCP Server URL')
			.setDesc('The URL of your Cloudflare MCP Worker (e.g., https://your-worker.workers.dev)')
			.addText((text) =>
				text
					.setPlaceholder('https://your-worker.workers.dev')
					.setValue(this.plugin.settings.mcpServerUrl)
					.onChange(async (value) => {
						this.plugin.settings.mcpServerUrl = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('API Key')
			.setDesc('Optional: API key for authentication with the MCP server')
			.addText((text) => {
				text.inputEl.type = 'password';
				text
					.setPlaceholder('Enter your API key')
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName('Target Folder')
			.setDesc('Optional: folder where notes will be saved (leave empty for vault root)')
			.addText((text) =>
				text
					.setPlaceholder('MCP Notes')
					.setValue(this.plugin.settings.targetFolder)
					.onChange(async (value) => {
						this.plugin.settings.targetFolder = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Auto Sync')
			.setDesc('Automatically sync notes at regular intervals')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoSync)
					.onChange(async (value) => {
						this.plugin.settings.autoSync = value;
						await this.plugin.saveSettings();
						if (value) {
							this.plugin.startAutoSync();
						} else {
							this.plugin.stopAutoSync();
						}
					})
			);

		new Setting(containerEl)
			.setName('Sync Interval')
			.setDesc('How often to sync notes (in seconds)')
			.addText((text) =>
				text
					.setPlaceholder('60')
					.setValue(String(this.plugin.settings.syncInterval))
					.onChange(async (value) => {
						const numValue = parseInt(value);
						if (!isNaN(numValue) && numValue > 0) {
							this.plugin.settings.syncInterval = numValue;
							await this.plugin.saveSettings();
							if (this.plugin.settings.autoSync) {
								this.plugin.startAutoSync();
							}
						}
					})
			);

		new Setting(containerEl)
			.setName('Add Timestamps')
			.setDesc('Add a timestamp separator when syncing notes')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.addTimestamps)
					.onChange(async (value) => {
						this.plugin.settings.addTimestamps = value;
						await this.plugin.saveSettings();
					})
			);
	}
}
