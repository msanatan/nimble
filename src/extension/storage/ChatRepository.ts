import {
	ChatMessageRole,
	ChatMessageStatus,
	DEFAULT_CHAT_TITLE,
	ToolCallStatus,
	TurnStatus,
	type ChatMessage,
	type ChatThread,
	type NewChatMessage,
	type ToolCallRecord,
	type TurnRecord,
} from '../types/chat';
import type {
	JsonObject,
	ProviderFinishReason,
	ProviderUsage,
} from '../types/provider';

function createId(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export class ChatRepository {
	private readonly chats = new Map<string, ChatThread>();

	public constructor(initialChats: ChatThread[] = []) {
		for (const chat of initialChats) {
			this.chats.set(chat.id, structuredClone(chat));
		}
	}

	public listChats(): ChatThread[] {
		return [...this.chats.values()].sort((left, right) =>
			right.updatedAt.localeCompare(left.updatedAt),
		);
	}

	public createChat(systemPrompt: string): ChatThread {
		const timestamp = new Date().toISOString();
		const chat: ChatThread = {
			id: createId('chat'),
			title: DEFAULT_CHAT_TITLE,
			createdAt: timestamp,
			updatedAt: timestamp,
			turns: [],
			messages: [{
				id: createId('msg'),
				role: ChatMessageRole.SYSTEM,
				content: systemPrompt,
				status: ChatMessageStatus.COMPLETE,
				createdAt: timestamp,
			}],
		};
		this.chats.set(chat.id, chat);
		return chat;
	}

	public ensureSystemMessages(systemPrompt: string): boolean {
		let changed = false;
		for (const [chatId, chat] of this.chats) {
			if (chat.messages.some((message) => message.role === ChatMessageRole.SYSTEM)) {
				continue;
			}

			this.chats.set(chatId, this.withSystemMessage(chat, systemPrompt));
			changed = true;
		}

		return changed;
	}

	public getChat(chatId: string): ChatThread | undefined {
		return this.chats.get(chatId);
	}

	public deleteChat(chatId: string): boolean {
		return this.chats.delete(chatId);
	}

	public recoverInterruptedTurns(): boolean {
		let changed = false;
		const timestamp = new Date().toISOString();
		for (const chat of this.chats.values()) {
			for (const turn of chat.turns) {
				if (turn.status !== TurnStatus.PENDING && turn.status !== TurnStatus.AWAITING_TOOL) {
					continue;
				}
				turn.status = TurnStatus.CANCELLED;
				turn.finishReason = 'cancelled';
				turn.completedAt = timestamp;
				for (const message of chat.messages) {
					if (message.turnId === turn.id && message.status === ChatMessageStatus.PENDING) {
						message.status = ChatMessageStatus.CANCELLED;
					}
				}
				for (const toolCall of turn.toolCalls) {
					if (!isActiveToolCallStatus(toolCall.status)) {
						continue;
					}
					toolCall.status = ToolCallStatus.CANCELLED;
					toolCall.completedAt = timestamp;
					toolCall.error = 'Interrupted by extension reload.';
				}
				chat.updatedAt = timestamp;
				changed = true;
			}
		}
		return changed;
	}

	public appendMessage(
		chatId: string,
		message: NewChatMessage,
	): ChatMessage {
		const chat = this.requireChat(chatId);
		const entry: ChatMessage = {
			...message,
			id: createId('msg'),
			createdAt: new Date().toISOString(),
		};
		chat.messages.push(entry);
		this.touchChat(chat, entry.content);
		return entry;
	}

	public updateMessage(
		chatId: string,
		messageId: string,
		update: Partial<Pick<ChatMessage, 'content' | 'reasoning' | 'status'>>,
	): ChatMessage {
		const chat = this.requireChat(chatId);
		const message = chat.messages.find((entry) => entry.id === messageId);
		if (!message) {
			throw new Error(`Message not found: ${messageId}`);
		}

		Object.assign(message, update);
		this.touchChat(chat);
		return message;
	}

	public createTurn(
		chatId: string,
		providerId: string,
		modelId: string,
	): TurnRecord {
		const chat = this.requireChat(chatId);
		const turn: TurnRecord = {
			id: createId('turn'),
			status: TurnStatus.PENDING,
			startedAt: new Date().toISOString(),
			providerId,
			modelId,
			messageIds: [],
			toolCalls: [],
		};
		chat.turns.push(turn);
		this.touchChat(chat);
		return turn;
	}

	public setTurnMessageIds(
		chatId: string,
		turnId: string,
		messageIds: string[],
	): TurnRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		turn.messageIds = [...messageIds];
		this.touchChat(chat);
		return turn;
	}

	public appendTurnMessageId(
		chatId: string,
		turnId: string,
		messageId: string,
	): TurnRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		turn.messageIds.push(messageId);
		this.touchChat(chat);
		return turn;
	}

	public startToolCall(
		chatId: string,
		turnId: string,
		callId: string,
		messageId: string,
		toolName?: string,
	): ToolCallRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		const existing = turn.toolCalls.find((entry) => entry.callId === callId);
		if (existing) {
			existing.toolName ??= toolName;
			return existing;
		}

		const toolCall: ToolCallRecord = {
			callId,
			messageId,
			toolName,
			approvalClassification: 'unknown',
			status: ToolCallStatus.GENERATING,
			requestedAt: new Date().toISOString(),
		};
		turn.toolCalls.push(toolCall);
		this.touchChat(chat);
		return toolCall;
	}

	public appendToolCallArguments(
		chatId: string,
		turnId: string,
		callId: string,
		delta: string,
	): ToolCallRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		const toolCall = this.requireToolCall(turn, callId);
		toolCall.rawContent = `${toolCall.rawContent ?? ''}${delta}`;
		this.touchChat(chat);
		return toolCall;
	}

	public completeToolCallRequest(
		chatId: string,
		turnId: string,
		callId: string,
		toolName: string,
		args: JsonObject,
		rawContent?: string,
	): ToolCallRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		const toolCall = this.requireToolCall(turn, callId);
		toolCall.toolName = toolName;
		toolCall.arguments = structuredClone(args);
		toolCall.rawContent = rawContent ?? toolCall.rawContent;
		toolCall.status = ToolCallStatus.READY;
		this.touchChat(chat);
		return toolCall;
	}

	public updateToolCall(
		chatId: string,
		turnId: string,
		callId: string,
		update: Partial<Omit<ToolCallRecord, 'callId' | 'requestedAt'>>,
	): ToolCallRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		const toolCall = this.requireToolCall(turn, callId);
		Object.assign(toolCall, structuredClone(update));
		this.touchChat(chat);
		return toolCall;
	}

	public finishTurn(
		chatId: string,
		turnId: string,
		status: TurnStatus,
		finishReason: ProviderFinishReason,
		usage?: ProviderUsage,
	): TurnRecord {
		const chat = this.requireChat(chatId);
		const turn = this.requireTurn(chat, turnId);
		turn.status = status;
		turn.finishReason = finishReason;
		turn.usage = usage;
		if (status !== TurnStatus.PENDING && status !== TurnStatus.AWAITING_TOOL) {
			turn.completedAt = new Date().toISOString();
		}
		this.touchChat(chat);
		return turn;
	}

	private requireChat(chatId: string): ChatThread {
		const chat = this.chats.get(chatId);
		if (!chat) {
			throw new Error(`Chat not found: ${chatId}`);
		}

		return chat;
	}

	private requireTurn(chat: ChatThread, turnId: string): TurnRecord {
		const turn = chat.turns.find((entry) => entry.id === turnId);
		if (!turn) {
			throw new Error(`Turn not found: ${turnId}`);
		}
		return turn;
	}

	private requireToolCall(turn: TurnRecord, callId: string): ToolCallRecord {
		const toolCall = turn.toolCalls.find((entry) => entry.callId === callId);
		if (!toolCall) {
			throw new Error(`Tool call not found: ${callId}`);
		}
		return toolCall;
	}

	private touchChat(chat: ChatThread, titleSource?: string): void {
		chat.updatedAt = new Date().toISOString();
		if (chat.title === DEFAULT_CHAT_TITLE && titleSource && chat.messages.length > 1) {
			chat.title = titleSource.slice(0, 48) || DEFAULT_CHAT_TITLE;
		}
	}

	private withSystemMessage(chat: ChatThread, systemPrompt: string): ChatThread {
		return {
			...chat,
			messages: [{
				id: createId('msg'),
				role: ChatMessageRole.SYSTEM,
				content: systemPrompt,
				status: ChatMessageStatus.COMPLETE,
				createdAt: chat.createdAt,
			}, ...chat.messages],
		};
	}
}

function isActiveToolCallStatus(status: ToolCallStatus): boolean {
	return status === ToolCallStatus.GENERATING
		|| status === ToolCallStatus.READY
		|| status === ToolCallStatus.AWAITING_APPROVAL
		|| status === ToolCallStatus.APPROVED
		|| status === ToolCallStatus.RUNNING;
}
