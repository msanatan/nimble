import * as vscode from 'vscode';
import { PromptAssembler } from './PromptAssembler';
import { ProviderFactory } from '../provider/ProviderFactory';
import type { ChatRepository } from '../storage/ChatRepository';
import { ChatMessageRole, ChatMessageStatus } from '../types/chat';
import type { ModelProvider, ProviderSettings } from '../types/provider';
import type { WebviewBridge } from '../webview/WebviewBridge';

export class AgentLoop {
	private readonly promptAssembler = new PromptAssembler();
	private readonly activeControllers = new Map<string, AbortController>();

	public constructor(
		private readonly chatRepository: ChatRepository,
		private provider: ModelProvider,
		private readonly bridge: WebviewBridge,
	) {}

	public setProvider(provider: ModelProvider): void {
		this.provider = provider;
	}

	public async runPrompt(chatId: string, prompt: string, providerSettings: ProviderSettings): Promise<void> {
		if (this.activeControllers.has(chatId)) {
			throw new Error(`A turn is already in progress for chat: ${chatId}`);
		}

		const chat = this.chatRepository.getChat(chatId);
		if (!chat) {
			throw new Error(`Chat not found: ${chatId}`);
		}

		const userMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.USER,
			content: prompt,
			status: ChatMessageStatus.COMPLETE,
		});
		this.bridge.postMessagePatched(chatId, userMessage);

		const assistantMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.ASSISTANT,
			content: '',
			status: ChatMessageStatus.PENDING,
		});
		this.bridge.postMessagePatched(chatId, assistantMessage);

		const abortController = new AbortController();
		this.activeControllers.set(chatId, abortController);
		let assistantContent = '';
		let assistantReasoning = '';

		try {
			const messages = this.promptAssembler.assemble(chat);
			for await (const event of this.provider.streamChat({
				config: ProviderFactory.createConfig(providerSettings),
				messages,
				signal: abortController.signal,
			})) {
				if (event.type === 'delta' && event.text) {
					assistantContent += event.text;
					const updated = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
						content: assistantContent,
					});
					this.bridge.postMessagePatched(chatId, updated);
				}

				if (event.type === 'reasoningDelta' && event.text) {
					assistantReasoning += event.text;
					const updated = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
						reasoning: assistantReasoning,
					});
					this.bridge.postMessagePatched(chatId, updated);
				}

				if (event.type === 'error') {
					throw new Error(event.message);
				}
			}

			const completed = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
				status: ChatMessageStatus.COMPLETE,
			});
			this.bridge.postMessagePatched(chatId, completed);
			this.bridge.postTurnFinished(chatId, assistantMessage.id, completed.status);
		} catch (error) {
			const isAbort = error instanceof Error && error.name === 'AbortError';
			const message = isAbort ? 'Generation cancelled.' : asErrorMessage(error);
			const status = isAbort
				? ChatMessageStatus.CANCELLED
				: ChatMessageStatus.ERROR;
			const updated = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
				content:
					status === ChatMessageStatus.ERROR && !assistantContent
						? message
						: assistantContent,
				status,
			});
			this.bridge.postMessagePatched(chatId, updated);
			this.bridge.postTurnFinished(chatId, assistantMessage.id, updated.status);
			if (!isAbort) {
				void vscode.window.showErrorMessage(message);
			}
		} finally {
			this.activeControllers.delete(chatId);
		}
	}

	public cancel(chatId: string): void {
		this.activeControllers.get(chatId)?.abort();
	}
}

function asErrorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}

	return 'Unknown error';
}
