import * as vscode from 'vscode';
import type { ChatThread } from '../types/chat';

const CHATS_STORAGE_KEY = 'nimble.chats';
const ACTIVE_CHAT_STORAGE_KEY = 'nimble.activeChatId';

export interface StoredChatState {
	chats: ChatThread[];
	activeChatId: string | null;
}

export class ChatStorage {
	public constructor(private readonly context: vscode.ExtensionContext) {}

	public load(): StoredChatState {
		return {
			chats: this.context.workspaceState.get<ChatThread[]>(CHATS_STORAGE_KEY, []),
			activeChatId: this.context.workspaceState.get<string | null>(ACTIVE_CHAT_STORAGE_KEY, null),
		};
	}

	public async save(state: StoredChatState): Promise<void> {
		await Promise.all([
			this.context.workspaceState.update(CHATS_STORAGE_KEY, state.chats),
			this.context.workspaceState.update(ACTIVE_CHAT_STORAGE_KEY, state.activeChatId),
		]);
	}
}
