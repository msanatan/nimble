import type { AgentEventSink } from './AgentEvent';
import { PromptAssembler } from './PromptAssembler';
import type { ChatRepository } from '../storage/ChatRepository';
import { ChatMessageRole, ChatMessageStatus, TurnStatus } from '../types/chat';
import type {
	PreparedProvider,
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
		preparedProvider: PreparedProvider,
	): Promise<void> {
		if (this.activeControllers.has(chatId)) {
			throw new Error(`A turn is already in progress for chat: ${chatId}`);
		}

		const chat = this.chatRepository.getChat(chatId);
		if (!chat) {
			throw new Error(`Chat not found: ${chatId}`);
		}

		const { providerId, provider, config } = preparedProvider;
		const turn = this.chatRepository.createTurn(chatId, providerId, config.model);
		const userMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.USER,
			content: prompt,
			turnId: turn.id,
			status: ChatMessageStatus.COMPLETE,
		});
		this.emit({ type: 'messagePatched', chatId, message: userMessage });

		const assistantMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.ASSISTANT,
			content: '',
			turnId: turn.id,
			status: ChatMessageStatus.PENDING,
		});
		this.chatRepository.setTurnMessageIds(chatId, turn.id, [
			userMessage.id,
			assistantMessage.id,
		]);
		this.emit({ type: 'messagePatched', chatId, message: assistantMessage });
		this.emit({
			type: 'turnStarted',
			chatId,
			turn,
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
				config,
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

				if (event.type === 'toolCallStarted') {
					const toolCall = this.chatRepository.startToolCall(
						chatId,
						turn.id,
						event.callId,
						event.toolName,
					);
					this.emit({ type: 'toolCallStarted', chatId, turn, toolCall });
				}

				if (event.type === 'toolCallArgumentsDelta') {
					const toolCall = this.chatRepository.appendToolCallArguments(
						chatId,
						turn.id,
						event.callId,
						event.delta,
					);
					this.emit({ type: 'toolCallArgumentsUpdated', chatId, turn, toolCall });
				}

				if (event.type === 'toolCallCompleted') {
					const toolCall = this.chatRepository.completeToolCallRequest(
						chatId,
						turn.id,
						event.callId,
						event.toolName,
						event.arguments,
						event.rawContent,
					);
					this.emit({ type: 'toolCallCompleted', chatId, turn, toolCall });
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
			const completedTurn = this.chatRepository.finishTurn(
				chatId,
				turn.id,
				turn.toolCalls.length > 0 || finishReason === 'toolCalls'
					? TurnStatus.AWAITING_TOOL
					: TurnStatus.COMPLETE,
				finishReason,
				usage,
			);
			this.emit({ type: 'messagePatched', chatId, message: completed });
			this.emit({
				type: 'turnFinished',
				chatId,
				messageId: assistantMessage.id,
				status: completed.status,
				turn: completedTurn,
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
			const failedTurn = this.chatRepository.finishTurn(
				chatId,
				turn.id,
				isAbort ? TurnStatus.CANCELLED : TurnStatus.ERROR,
				isAbort ? 'cancelled' : 'error',
				usage,
			);
			this.emit({ type: 'messagePatched', chatId, message: updated });
			this.emit({
				type: 'turnFinished',
				chatId,
				messageId: assistantMessage.id,
				status: updated.status,
				turn: failedTurn,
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
