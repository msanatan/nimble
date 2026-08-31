import type { ChatMessage } from '../types/chat';
import type { ProviderFinishReason, ProviderUsage } from '../types/provider';

export type AgentEvent =
	| {
		type: 'messagePatched';
		chatId: string;
		message: ChatMessage;
	}
	| {
		type: 'turnStarted';
		chatId: string;
		userMessageId: string;
		assistantMessageId: string;
	}
	| {
		type: 'turnFinished';
		chatId: string;
		messageId: string;
		status: ChatMessage['status'];
		finishReason: ProviderFinishReason;
		usage?: ProviderUsage;
	}
	| {
		type: 'turnFailed';
		chatId: string;
		messageId: string;
		message: string;
	};

export type AgentEventSink = (event: AgentEvent) => void;
