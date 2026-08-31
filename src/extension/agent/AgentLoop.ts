import type { ChatRepository } from '../storage/ChatRepository';
import {
	ChatMessageRole,
	ChatMessageStatus,
	TurnStatus,
	type ToolApprovalDecision,
} from '../types/chat';
import type {
	PreparedProvider,
	ProviderFinishReason,
	ProviderUsage,
} from '../types/provider';
import type { ToolApprovalPolicy } from '../tools/ToolApprovalPolicy';
import type { ToolRegistry } from '../tools/ToolRegistry';
import { asErrorMessage } from './AgentErrors';
import type { AgentEventSink } from './AgentEvent';
import { ModelRoundRunner } from './ModelRoundRunner';
import { mergeProviderUsage } from './ProviderUsage';
import { ToolExecutor } from './ToolExecutor';

const MAX_MODEL_ROUNDS = 16;

export class AgentLoop {
	private readonly activeControllers = new Map<string, AbortController>();
	private readonly modelRoundRunner: ModelRoundRunner;
	private readonly toolExecutor: ToolExecutor;

	public constructor(
		private readonly chatRepository: ChatRepository,
		toolRegistry: ToolRegistry,
		private readonly emit: AgentEventSink,
		approvalPolicy?: ToolApprovalPolicy,
	) {
		this.modelRoundRunner = new ModelRoundRunner(chatRepository, toolRegistry, emit);
		this.toolExecutor = new ToolExecutor(
			chatRepository,
			toolRegistry,
			emit,
			approvalPolicy,
		);
	}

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

		const { providerId, config } = preparedProvider;
		const turn = this.chatRepository.createTurn(chatId, providerId, config.model);
		const userMessage = this.chatRepository.appendMessage(chatId, {
			role: ChatMessageRole.USER,
			content: prompt,
			turnId: turn.id,
			status: ChatMessageStatus.COMPLETE,
		});
		this.emit({ type: 'messagePatched', chatId, message: userMessage });

		let assistantMessage = this.chatRepository.appendMessage(chatId, {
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
		let finishReason: ProviderFinishReason = 'unknown';
		let usage: ProviderUsage | undefined;

		try {
			for (let round = 0; round < MAX_MODEL_ROUNDS; round += 1) {
				const result = await this.modelRoundRunner.run(
					chatId,
					turn,
					assistantMessage.id,
					preparedProvider,
					abortController.signal,
					round,
				);
				finishReason = result.finishReason;
				usage = mergeProviderUsage(usage, result.usage);

				const completed = this.chatRepository.updateMessage(chatId, assistantMessage.id, {
					status: ChatMessageStatus.COMPLETE,
				});
				this.emit({ type: 'messagePatched', chatId, message: completed });

				if (result.toolCalls.length === 0) {
					const completedTurn = this.chatRepository.finishTurn(
						chatId,
						turn.id,
						TurnStatus.COMPLETE,
						finishReason,
						usage,
					);
					this.emit({
						type: 'turnFinished',
						chatId,
						messageId: assistantMessage.id,
						status: completed.status,
						turn: completedTurn,
					});
					return;
				}

				this.chatRepository.finishTurn(
					chatId,
					turn.id,
					TurnStatus.AWAITING_TOOL,
					finishReason,
					usage,
				);
				for (const toolCall of result.toolCalls) {
					await this.toolExecutor.execute(
						chatId,
						turn,
						toolCall,
						abortController.signal,
					);
				}

				if (round === MAX_MODEL_ROUNDS - 1) {
					throw new Error(`Tool continuation exceeded ${MAX_MODEL_ROUNDS} model rounds.`);
				}
				this.chatRepository.finishTurn(
					chatId,
					turn.id,
					TurnStatus.PENDING,
					finishReason,
					usage,
				);
				assistantMessage = this.chatRepository.appendMessage(chatId, {
					role: ChatMessageRole.ASSISTANT,
					content: '',
					turnId: turn.id,
					status: ChatMessageStatus.PENDING,
				});
				this.chatRepository.appendTurnMessageId(chatId, turn.id, assistantMessage.id);
				this.emit({ type: 'messagePatched', chatId, message: assistantMessage });
				this.emit({
					type: 'turnContinuationStarted',
					chatId,
					turn,
					assistantMessageId: assistantMessage.id,
				});
			}
		} catch (error) {
			const isAbort = error instanceof Error && error.name === 'AbortError';
			const message = isAbort ? 'Generation cancelled.' : asErrorMessage(error);
			if (isAbort) {
				this.toolExecutor.cancelActiveCalls(chatId, turn, message);
			}
			const assistantContent = this.chatRepository.getChat(chatId)?.messages.find(
				(entry) => entry.id === assistantMessage.id,
			)?.content ?? '';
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

	public resolveToolApproval(
		chatId: string,
		turnId: string,
		callId: string,
		decision: ToolApprovalDecision,
	): boolean {
		return this.toolExecutor.resolveApproval(chatId, turnId, callId, decision);
	}
}
