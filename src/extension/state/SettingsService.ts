import * as vscode from 'vscode';
import type { ProviderSettings } from '../types/provider';

const DEFAULT_SETTINGS: ProviderSettings = {
	host: 'http://127.0.0.1:11434',
	model: '',
	hasApiKey: false,
};
const PROVIDER_SETTINGS_KEY = 'nimble.provider';
const OLLAMA_API_KEY_SECRET_KEY = 'nimble.provider.ollama.apiKey';

export class SettingsService {
	public constructor(private readonly context: vscode.ExtensionContext) {}

	public async getProviderSettings(): Promise<ProviderSettings> {
		const apiKey = await this.context.secrets.get(OLLAMA_API_KEY_SECRET_KEY);
		const stored = this.context.globalState.get<ProviderSettings>(PROVIDER_SETTINGS_KEY);
		if (stored) {
			return this.toPublicSettings({ ...DEFAULT_SETTINGS, ...stored }, apiKey);
		}

		const configuration = vscode.workspace.getConfiguration('nimble');
		return this.toPublicSettings({
			host: configuration.get<string>('ollamaHost') ?? DEFAULT_SETTINGS.host,
			model: configuration.get<string>('defaultModel') ?? DEFAULT_SETTINGS.model,
		}, apiKey);
	}

	public async updateProviderSettings(settings: ProviderSettings): Promise<ProviderSettings> {
		const trimmedApiKey = settings.apiKey?.trim();
		if (trimmedApiKey !== undefined) {
			if (trimmedApiKey.length > 0) {
				await this.context.secrets.store(OLLAMA_API_KEY_SECRET_KEY, trimmedApiKey);
			} else {
				await this.context.secrets.delete(OLLAMA_API_KEY_SECRET_KEY);
			}
		}

		const normalized: ProviderSettings = {
			host: settings.host.trim() || DEFAULT_SETTINGS.host,
			model: settings.model.trim(),
		};
		await this.context.globalState.update(PROVIDER_SETTINGS_KEY, normalized);
		return this.toPublicSettings(normalized, await this.context.secrets.get(OLLAMA_API_KEY_SECRET_KEY));
	}

	public async getProviderConfigSettings(): Promise<ProviderSettings> {
		const settings = await this.getProviderSettings();
		return {
			...settings,
			apiKey: await this.context.secrets.get(OLLAMA_API_KEY_SECRET_KEY),
		};
	}

	private toPublicSettings(settings: ProviderSettings, apiKey: string | undefined): ProviderSettings {
		return {
			host: settings.host,
			model: settings.model,
			hasApiKey: Boolean(apiKey),
		};
	}
}
