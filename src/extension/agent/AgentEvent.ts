import type { ChatMessage, ToolCallRecord, TurnRecord } from '../types/chat';

export type AgentEvent =
	| {
		type: 'messagePatched';
		chatId: string;
		message: ChatMessage;
	}
	| {
		type: 'turnStarted';
		chatId: string;
		turn: TurnRecord;
		userMessageId: string;
		assistantMessageId: string;
	}
	| {
		type: 'toolCallStarted' | 'toolCallArgumentsUpdated' | 'toolCallCompleted';
		chatId: string;
		turn: TurnRecord;
		toolCall: ToolCallRecord;
	}
	| {
		type: 'turnFinished';
		chatId: string;
		messageId: string;
		status: ChatMessage['status'];
		turn: TurnRecord;
	}
	| {
		type: 'turnFailed';
		chatId: string;
		messageId: string;
		message: string;
	};

export type AgentEventSink = (event: AgentEvent) => void;
