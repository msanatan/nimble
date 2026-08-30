export interface ProviderSettings {
	host: string;
	model: string;
	apiKey?: string;
	hasApiKey?: boolean;
}

export interface ProviderConfig {
	host: string;
	model: string;
	apiKey?: string;
	headers?: Record<string, string>;
}

export interface ModelInfo {
	id: string;
	label: string;
	format?: string;
	maxContextLength?: number;
}

export interface ProviderMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface ProviderChatRequest {
	config: ProviderConfig;
	messages: ProviderMessage[];
	signal?: AbortSignal;
}

export type ProviderStreamEvent =
	| {
		type: 'delta';
		text: string;
	}
	| {
		type: 'done';
	}
	| {
		type: 'error';
		message: string;
	};

export interface ModelProvider {
	readonly id: string;
	listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]>;
	streamChat(request: ProviderChatRequest): AsyncIterable<ProviderStreamEvent>;
}
