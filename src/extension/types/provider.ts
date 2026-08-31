export interface ProviderSettings {
	provider: string;
	host: string;
	model: string;
	apiKey?: string;
	hasApiKey?: boolean;
	models?: {
		[provider: string]: string;
	};
	hosts?: {
		[provider: string]: string;
	};
}

export interface ProviderMetadata {
	id: string;
	label: string;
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
		type: 'reasoningDelta';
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
	listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]>;
	streamChat(request: ProviderChatRequest): AsyncIterable<ProviderStreamEvent>;
}
