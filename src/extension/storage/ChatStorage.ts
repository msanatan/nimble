import * as vscode from 'vscode';
import type { ChatThread } from '../types/chat';

const CHAT_STATE_STORAGE_KEY = 'nimble.chatState';
const EMPTY_CHAT_STATE: StoredChatState = {
	chats: [],
	activeChatId: null,
};

export interface StoredChatState {
	chats: ChatThread[];
	activeChatId: string | null;
}

export class ChatStorage {
	private pendingState: StoredChatState | undefined;
	private saveLoop: Promise<void> | undefined;

	public constructor(private readonly context: vscode.ExtensionContext) {}

	public load(): StoredChatState {
		return this.context.workspaceState.get<StoredChatState>(
			CHAT_STATE_STORAGE_KEY,
			EMPTY_CHAT_STATE,
		);
	}

	public save(state: StoredChatState): Promise<void> {
		this.pendingState = structuredClone(state);
		this.saveLoop ??= this.drainSaves();
		return this.saveLoop;
	}

	private async drainSaves(): Promise<void> {
		try {
			while (this.pendingState) {
				const state = this.pendingState;
				this.pendingState = undefined;
				await this.context.workspaceState.update(CHAT_STATE_STORAGE_KEY, state);
			}
		} finally {
			this.saveLoop = undefined;
		}
	}
}
