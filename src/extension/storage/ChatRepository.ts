import {
	ChatMessageRole,
	ChatMessageStatus,
	DEFAULT_CHAT_TITLE,
	type ChatMessage,
	type ChatThread,
} from '../types/chat';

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

	public appendMessage(
		chatId: string,
		message: Omit<ChatMessage, 'id' | 'createdAt'>,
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

	private requireChat(chatId: string): ChatThread {
		const chat = this.chats.get(chatId);
		if (!chat) {
			throw new Error(`Chat not found: ${chatId}`);
		}

		return chat;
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
