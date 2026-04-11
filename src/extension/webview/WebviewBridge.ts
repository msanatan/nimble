import type { ChatMessage } from '../types/chat';
import type { ModelInfo, ProviderSettings } from '../types/provider';
import type { WebviewEvent, WebviewState } from '../types/protocol';
import type { ChatThread } from '../types/chat';

export class WebviewBridge {
	public constructor(
		private readonly post: (message: WebviewEvent) => Thenable<boolean>,
	) { }

	public postState(state: WebviewState): void {
		void this.post({ type: 'nimble/state', state });
	}

	public postChatCreated(state: { chat: ChatThread; activeChatId: string }): void {
		void this.post({ type: 'nimble/chatCreated', chat: state.chat, activeChatId: state.activeChatId });
	}

	public postChatDeleted(chatId: string, activeChatId: string | null): void {
		void this.post({ type: 'nimble/chatDeleted', chatId, activeChatId });
	}

	public postChatSelected(chatId: string): void {
		void this.post({ type: 'nimble/chatSelected', chatId });
	}

	public postMessagePatched(chatId: string, message: ChatMessage): void {
		void this.post({ type: 'nimble/messagePatched', chatId, message });
	}

	public postStreamDelta(chatId: string, messageId: string, delta: string): void {
		void this.post({ type: 'nimble/streamDelta', chatId, messageId, delta });
	}

	public postTurnFinished(
		chatId: string,
		messageId: string,
		status: ChatMessage['status'],
	): void {
		void this.post({ type: 'nimble/turnFinished', chatId, messageId, status });
	}

	public postModelsLoaded(models: ModelInfo[]): void {
		void this.post({ type: 'nimble/modelsLoaded', models });
	}

	public postProviderUpdated(provider: ProviderSettings): void {
		void this.post({ type: 'nimble/providerUpdated', provider });
	}

	public postError(message: string): void {
		void this.post({ type: 'nimble/error', message });
	}
}
