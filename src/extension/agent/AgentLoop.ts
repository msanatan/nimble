import type { AgentEventSink } from './AgentEvent';
import { PromptAssembler } from './PromptAssembler';
import type { ChatRepository } from '../storage/ChatRepository';
import { ChatMessageRole, ChatMessageStatus } from '../types/chat';
import type {
	ModelProvider,
	ProviderConfig,
	ProviderFinishReason,
	ProviderUsage,
} from '../types/provider';

export class AgentLoop {
	private readonly promptAssembler = new PromptAssembler();
	private readonly activeControllers = new Map<string, AbortController>();

	public constructor(
		private readonly chatRepository: ChatRepository,
		private readonly emit: AgentEventSink,
	) {}

	public async runPrompt(
		chatId: string,
		prompt: string,
		provider: ModelProvider,
		providerConfig: ProviderConfig,
	): Promise<void> {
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
		this.emit({ type: 'messagePatched', chatId, message: userMessage });

		const assistantMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.ASSISTANT,
			content: '',
			status: ChatMessageStatus.PENDING,
		});
		this.emit({ type: 'messagePatched', chatId, message: assistantMessage });
		this.emit({
			type: 'turnStarted',
			chatId,
			userMessageId: userMessage.id,
			assistantMessageId: assistantMessage.id,
		});

		const abortController = new AbortController();
		this.activeControllers.set(chatId, abortController);
		let assistantContent = '';
		let assistantReasoning = '';
		let finishReason: ProviderFinishReason = 'unknown';
		let usage: ProviderUsage | undefined;

		try {
			const messages = this.promptAssembler.assemble(chat);
			for await (const event of provider.streamChat({
				config: providerConfig,
				messages,
				signal: abortController.signal,
			})) {
				if (event.type === 'textDelta' && event.text) {
					assistantContent += event.text;
					const updated = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
						content: assistantContent,
					});
					this.emit({ type: 'messagePatched', chatId, message: updated });
				}

				if (event.type === 'reasoningDelta' && event.text) {
					assistantReasoning += event.text;
					const updated = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
						reasoning: assistantReasoning,
					});
					this.emit({ type: 'messagePatched', chatId, message: updated });
				}

				if (event.type === 'error') {
					throw new Error(event.message);
				}

				if (event.type === 'usage') {
					usage = event.usage;
				}

				if (event.type === 'finish') {
					finishReason = event.reason;
				}
			}

			if (finishReason === 'cancelled') {
				throw new DOMException('Generation cancelled.', 'AbortError');
			}
			if (finishReason === 'error') {
				throw new Error('The provider failed to complete the generation.');
			}

			const completed = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
				status: ChatMessageStatus.COMPLETE,
			});
			this.emit({ type: 'messagePatched', chatId, message: completed });
			this.emit({
				type: 'turnFinished',
				chatId,
				messageId: assistantMessage.id,
				status: completed.status,
				finishReason,
				usage,
			});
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
			this.emit({ type: 'messagePatched', chatId, message: updated });
			this.emit({
				type: 'turnFinished',
				chatId,
				messageId: assistantMessage.id,
				status: updated.status,
				finishReason: isAbort ? 'cancelled' : 'error',
				usage,
			});
			if (!isAbort) {
				this.emit({
					type: 'turnFailed',
					chatId,
					messageId: assistantMessage.id,
					message,
				});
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
