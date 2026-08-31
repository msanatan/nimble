import type {
	ModelProvider,
	ProviderConfig,
	ProviderMetadata,
	ProviderSettings,
} from '../types/provider';
import { OllamaProvider } from './OllamaProvider';
import { LMStudioProvider } from './LMStudioProvider';

interface ProviderRegistration extends ProviderMetadata {
	hostConfigurationKey: string;
	create: () => ModelProvider;
}

export interface PreparedProvider {
	provider: ModelProvider;
	config: ProviderConfig;
}

const PROVIDERS: ProviderRegistration[] = [
	{
		id: 'ollama',
		label: 'Ollama',
		hostConfigurationKey: 'ollamaHost',
		create: () => new OllamaProvider(),
	},
	{
		id: 'lmstudio',
		label: 'LM Studio',
		hostConfigurationKey: 'lmstudioHost',
		create: () => new LMStudioProvider(),
	},
];

export class ProviderFactory {
	public static get defaultProviderId(): string {
		const provider = PROVIDERS[0];
		if (!provider) {
			throw new Error('No model providers are registered.');
		}
		return provider.id;
	}

	public static prepare(settings: ProviderSettings): PreparedProvider {
		const headers = settings.apiKey
			? { Authorization: `Bearer ${settings.apiKey}` }
			: undefined;

		return {
			provider: this.getRegistration(settings.provider).create(),
			config: {
				host: settings.host,
				model: settings.model,
				apiKey: settings.apiKey,
				headers,
			},
		};
	}

	public static getHostConfigurationKey(providerId: string): string {
		return this.getRegistration(providerId).hostConfigurationKey;
	}

	public static has(providerId: string): boolean {
		return PROVIDERS.some((provider) => provider.id === providerId);
	}

	public static listProviders(): ProviderMetadata[] {
		return PROVIDERS.map(({ id, label }) => ({ id, label }));
	}

	private static getRegistration(providerId: string): ProviderRegistration {
		const registration = PROVIDERS.find((provider) => provider.id === providerId);
		if (!registration) {
			throw new Error(`Unknown provider: ${providerId}`);
		}
		return registration;
	}
}
