import * as vscode from 'vscode';
import { ProviderFactory } from '../provider/ProviderFactory';
import type { ProviderMetadata, ProviderSettings } from '../types/provider';

const PROVIDER_SETTINGS_KEY = 'nimble.provider';
const LEGACY_PROVIDER_API_KEY_SECRET_KEY = 'nimble.provider.apiKey';

export class SettingsService {
	public constructor(private readonly context: vscode.ExtensionContext) {}

	public listProviders(): ProviderMetadata[] {
		return ProviderFactory.listProviders();
	}

	public async getProviderSettings(): Promise<ProviderSettings> {
		const stored = this.context.globalState.get<ProviderSettings>(PROVIDER_SETTINGS_KEY);
		const provider = this.resolveProviderId(stored?.provider);
		const apiKey = await this.getApiKey(provider);
		return this.toPublicSettings({
			provider,
			host: stored?.host?.trim() || this.getConfiguredHost(provider),
			model: stored?.model ?? this.getConfiguredModel(),
			models: stored?.models,
			hosts: stored?.hosts,
		}, apiKey);
	}

	public async updateProviderSettings(settings: ProviderSettings): Promise<ProviderSettings> {
		const provider = this.resolveProviderId(settings.provider);
		const trimmedApiKey = settings.apiKey?.trim();
		if (trimmedApiKey !== undefined) {
			const secretKey = this.getApiKeySecretKey(provider);
			if (trimmedApiKey.length > 0) {
				await this.context.secrets.store(secretKey, trimmedApiKey);
			} else {
				await this.context.secrets.delete(secretKey);
				await this.context.secrets.delete(LEGACY_PROVIDER_API_KEY_SECRET_KEY);
			}
		}

		const stored = this.context.globalState.get<ProviderSettings>(PROVIDER_SETTINGS_KEY);
		const previousProvider = this.resolveProviderId(stored?.provider);
		const models = { ...stored?.models };
		const hosts = { ...stored?.hosts };
		let host = settings.host.trim();
		let model = settings.model.trim();

		if (stored && provider !== previousProvider) {
			models[previousProvider] = stored.model;
			hosts[previousProvider] = stored.host;
			host = hosts[provider] || this.getConfiguredHost(provider);
			model = models[provider] || '';
		}

		const normalized: ProviderSettings = {
			provider,
			host: host || this.getConfiguredHost(provider),
			model,
			models,
			hosts,
		};
		await this.context.globalState.update(PROVIDER_SETTINGS_KEY, normalized);
		return this.toPublicSettings(normalized, await this.getApiKey(provider));
	}

	public async getProviderConfigSettings(): Promise<ProviderSettings> {
		const settings = await this.getProviderSettings();
		return {
			...settings,
			apiKey: await this.getApiKey(settings.provider),
		};
	}

	private async getApiKey(providerId: string): Promise<string | undefined> {
		const secretKey = this.getApiKeySecretKey(providerId);
		const apiKey = await this.context.secrets.get(secretKey);
		if (apiKey) {
			return apiKey;
		}

		const legacyApiKey = await this.context.secrets.get(LEGACY_PROVIDER_API_KEY_SECRET_KEY);
		if (legacyApiKey) {
			await this.context.secrets.store(secretKey, legacyApiKey);
			await this.context.secrets.delete(LEGACY_PROVIDER_API_KEY_SECRET_KEY);
		}
		return legacyApiKey;
	}

	private getApiKeySecretKey(providerId: string): string {
		return `nimble.provider.${providerId}.apiKey`;
	}

	private resolveProviderId(providerId: string | undefined): string {
		return providerId && ProviderFactory.has(providerId)
			? providerId
			: ProviderFactory.defaultProviderId;
	}

	private getConfiguredHost(providerId: string): string {
		const configurationKey = ProviderFactory.getHostConfigurationKey(providerId);
		return vscode.workspace.getConfiguration('nimble').get<string>(configurationKey, '').trim();
	}

	private getConfiguredModel(): string {
		return vscode.workspace.getConfiguration('nimble').get<string>('defaultModel', '').trim();
	}

	private toPublicSettings(settings: ProviderSettings, apiKey: string | undefined): ProviderSettings {
		return {
			provider: settings.provider,
			host: settings.host,
			model: settings.model,
			hasApiKey: Boolean(apiKey),
		};
	}
}
