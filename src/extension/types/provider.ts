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

export type CapabilitySupport = 'supported' | 'unsupported' | 'unknown';

export interface ModelCapabilities {
	toolCalling: CapabilitySupport;
	reasoning: CapabilitySupport;
	usageReporting: CapabilitySupport;
}

export interface ModelInfo {
	id: string;
	label: string;
	capabilities: ModelCapabilities;
	format?: string;
	maxContextLength?: number;
}

export type JsonValue =
	| null
	| boolean
	| number
	| string
	| JsonValue[]
	| { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export interface ProviderToolDefinition {
	name: string;
	description: string;
	inputSchema: JsonObject;
}

export interface ProviderToolCall {
	callId: string;
	toolName: string;
	arguments: JsonObject;
}

export type ProviderMessage =
	| {
		role: 'system' | 'user';
		content: string;
	}
	| {
		role: 'assistant';
		content: string;
		toolCalls?: ProviderToolCall[];
	}
	| {
		role: 'tool';
		content: string;
		callId: string;
		toolName: string;
	};

export interface ProviderChatRequest {
	config: ProviderConfig;
	messages: ProviderMessage[];
	tools?: ProviderToolDefinition[];
	signal?: AbortSignal;
}

export interface ProviderUsage {
	inputTokens?: number;
	outputTokens?: number;
	cachedInputTokens?: number;
	totalTokens?: number;
	source: 'provider' | 'estimated';
}

export type ProviderFinishReason =
	| 'stop'
	| 'length'
	| 'toolCalls'
	| 'cancelled'
	| 'error'
	| 'unknown';

export type ProviderStreamEvent =
	| {
		type: 'textDelta';
		text: string;
	}
	| {
		type: 'reasoningDelta';
		text: string;
	}
	| {
		type: 'toolCallStarted';
		callId: string;
		toolName?: string;
	}
	| {
		type: 'toolCallArgumentsDelta';
		callId: string;
		delta: string;
	}
	| {
		type: 'toolCallCompleted';
		callId: string;
		toolName: string;
		arguments: JsonObject;
		rawContent?: string;
	}
	| {
		type: 'usage';
		usage: ProviderUsage;
	}
	| {
		type: 'finish';
		reason: ProviderFinishReason;
	}
	| {
		type: 'error';
		message: string;
	};

export interface ModelProvider {
	listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]>;
	getModelCapabilities(
		config: ProviderConfig,
		signal?: AbortSignal,
	): Promise<ModelCapabilities>;
	streamChat(request: ProviderChatRequest): AsyncIterable<ProviderStreamEvent>;
}

export interface PreparedProvider {
	providerId: string;
	provider: ModelProvider;
	config: ProviderConfig;
}

export const UNKNOWN_MODEL_CAPABILITIES: ModelCapabilities = {
	toolCalling: 'unknown',
	reasoning: 'unknown',
	usageReporting: 'unknown',
};
