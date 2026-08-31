export const DEFAULT_CHAT_TITLE = 'Untitled';

export enum ChatMessageStatus {
	COMPLETE = 'complete',
	PENDING = 'pending',
	CANCELLED = 'cancelled',
	ERROR = 'error',
}

export enum ChatMessageRole {
	SYSTEM = 'system',
	USER = 'user',
	ASSISTANT = 'assistant',
	TOOL = 'tool',
}

export interface ChatMessage {
	id: string;
	role: ChatMessageRole;
	content: string;
	reasoning?: string;
	status: ChatMessageStatus;
	createdAt: string;
}

export interface ChatThread {
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
	messages: ChatMessage[];
}
