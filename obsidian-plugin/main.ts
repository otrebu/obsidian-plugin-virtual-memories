import { App, Plugin, PluginSettingTab, Setting, Notice, TFile } from 'obsidian';

interface VirtualMemoriesSettings {
	mcpServerUrl: string;
	apiKey: string;
	targetFolder: string;
	autoSync: boolean;
	syncInterval: number; // in seconds
}

const DEFAULT_SETTINGS: VirtualMemoriesSettings = {
	mcpServerUrl: '',
	apiKey: '',
	targetFolder: '',
	autoSync: false,
	syncInterval: 60,
};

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

	async syncNotes() {
		// Validate settings
		if (!this.settings.mcpServerUrl) {
			new Notice('Please configure MCP Server URL in settings');
			return;
		}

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
				throw new Error(`HTTP ${response.status}: ${response.statusText}`);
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
		} catch (error) {
			console.error('Error syncing notes:', error);
			new Notice(`Error syncing notes: ${error.message}`);
		}
	}

	async processNote(noteName: string, content: string) {
		const fileName = `${noteName}.md`;
		const folder = this.settings.targetFolder;

		// Ensure folder exists
		if (folder) {
			const folderExists = this.app.vault.getAbstractFileByPath(folder);
			if (!folderExists) {
				await this.app.vault.createFolder(folder);
			}
		}

		const filePath = folder ? `${folder}/${fileName}` : fileName;

		// Check if file exists
		const file = this.app.vault.getAbstractFileByPath(filePath);

		if (file instanceof TFile) {
			// Append to existing file
			const existingContent = await this.app.vault.read(file);
			await this.app.vault.modify(file, existingContent + '\n' + content);
		} else {
			// Create new file
			await this.app.vault.create(filePath, content);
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
			.addText((text) =>
				text
					.setPlaceholder('Enter your API key')
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (value) => {
						this.plugin.settings.apiKey = value;
						await this.plugin.saveSettings();
					})
			);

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
	}
}
