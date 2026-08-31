import type {
	JsonObject,
	JsonValue,
	ProviderFinishReason,
	ProviderUsage,
} from './provider';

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

export enum TurnStatus {
	PENDING = 'pending',
	AWAITING_TOOL = 'awaitingTool',
	COMPLETE = 'complete',
	CANCELLED = 'cancelled',
	ERROR = 'error',
}

export enum ToolCallStatus {
	GENERATING = 'generating',
	AWAITING_APPROVAL = 'awaitingApproval',
	APPROVED = 'approved',
	DENIED = 'denied',
	RUNNING = 'running',
	COMPLETED = 'completed',
	ERROR = 'error',
}

export type ToolApprovalClassification =
	| 'unknown'
	| 'none'
	| 'read'
	| 'write'
	| 'execute';

export type ToolApprovalDecision = 'approved' | 'denied';

export interface ToolCallRecord {
	callId: string;
	toolName?: string;
	arguments?: JsonObject;
	rawContent?: string;
	approvalClassification: ToolApprovalClassification;
	approvalDecision?: ToolApprovalDecision;
	status: ToolCallStatus;
	requestedAt: string;
	startedAt?: string;
	completedAt?: string;
	result?: JsonValue;
	error?: string;
}

export interface TurnRecord {
	id: string;
	status: TurnStatus;
	startedAt: string;
	completedAt?: string;
	providerId: string;
	modelId: string;
	messageIds: string[];
	toolCalls: ToolCallRecord[];
	finishReason?: ProviderFinishReason;
	usage?: ProviderUsage;
}

export interface ChatMessage {
	id: string;
	role: ChatMessageRole;
	content: string;
	reasoning?: string;
	turnId?: string;
	status: ChatMessageStatus;
	createdAt: string;
}

export interface ChatThread {
	id: string;
	title: string;
	createdAt: string;
	updatedAt: string;
	messages: ChatMessage[];
	turns: TurnRecord[];
}
