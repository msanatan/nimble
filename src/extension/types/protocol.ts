import type {
	ChatMessage,
	ChatThread,
	ToolApprovalDecision,
	TurnRecord,
} from './chat';
import type { ModelInfo, ProviderMetadata, ProviderSettings } from './provider';

export interface WebviewState {
	chats: ChatThread[];
	activeChatId: string | null;
	provider: ProviderSettings;
	providers: ProviderMetadata[];
	availableModels: ModelInfo[];
	status: {
		connectionState: 'unknown' | 'ready' | 'error';
		errorMessage?: string;
	};
}

export type WebviewRequest =
	| { type: 'nimble/ready' }
	| { type: 'nimble/createChat' }
	| { type: 'nimble/selectChat'; chatId: string }
	| { type: 'nimble/deleteChat'; chatId: string }
	| { type: 'nimble/submitPrompt'; chatId: string; prompt: string }
	| { type: 'nimble/cancelTurn'; chatId: string }
	| {
		type: 'nimble/resolveToolApproval';
		chatId: string;
		turnId: string;
		callId: string;
		decision: ToolApprovalDecision;
	}
	| { type: 'nimble/updateProviderSettings'; provider: ProviderSettings }
	| { type: 'nimble/loadModels' };

export type WebviewEvent =
	| { type: 'nimble/state'; state: WebviewState }
	| { type: 'nimble/chatCreated'; chat: ChatThread; activeChatId: string }
	| { type: 'nimble/chatDeleted'; chatId: string; activeChatId: string | null }
	| { type: 'nimble/chatSelected'; chatId: string }
	| { type: 'nimble/messagePatched'; chatId: string; message: ChatMessage }
	| { type: 'nimble/turnPatched'; chatId: string; turn: TurnRecord }
	| { type: 'nimble/turnFinished'; chatId: string; messageId: string; status: ChatMessage['status'] }
	| { type: 'nimble/modelsLoaded'; models: ModelInfo[] }
	| { type: 'nimble/providerUpdated'; provider: ProviderSettings }
	| { type: 'nimble/error'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isString(value: unknown): value is string {
	return typeof value === 'string';
}

function isProviderSettings(value: unknown): value is ProviderSettings {
	return (
		isRecord(value) &&
		isString(value.provider) &&
		isString(value.host) &&
		isString(value.model) &&
		(value.apiKey === undefined || isString(value.apiKey)) &&
		(value.hasApiKey === undefined || typeof value.hasApiKey === 'boolean')
	);
}

export function parseWebviewRequest(value: unknown): WebviewRequest | null {
	if (!isRecord(value) || !isString(value.type)) {
		return null;
	}

	switch (value.type) {
		case 'nimble/ready':
		case 'nimble/createChat':
		case 'nimble/loadModels':
			return { type: value.type };
		case 'nimble/selectChat':
		case 'nimble/deleteChat':
		case 'nimble/cancelTurn':
			return isString(value.chatId) ? value as WebviewRequest : null;
		case 'nimble/submitPrompt':
			return isString(value.chatId) && isString(value.prompt)
				? value as WebviewRequest
				: null;
		case 'nimble/resolveToolApproval':
			return isString(value.chatId) &&
				isString(value.turnId) &&
				isString(value.callId) &&
				(value.decision === 'approved' || value.decision === 'denied')
				? value as WebviewRequest
				: null;
		case 'nimble/updateProviderSettings':
			return isProviderSettings(value.provider) ? value as WebviewRequest : null;
		default:
			return null;
	}
}
