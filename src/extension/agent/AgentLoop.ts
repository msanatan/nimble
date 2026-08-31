import type { AgentEventSink } from './AgentEvent';
import { PromptAssembler } from './PromptAssembler';
import type { ChatRepository } from '../storage/ChatRepository';
import {
	ChatMessageRole,
	ChatMessageStatus,
	ToolCallStatus,
	TurnStatus,
	type ToolApprovalDecision,
	type ToolCallRecord,
	type TurnRecord,
} from '../types/chat';
import type {
	JsonValue,
	PreparedProvider,
	ProviderFinishReason,
	ProviderUsage,
} from '../types/provider';
import type { ToolRegistry } from '../tools/ToolRegistry';
import {
	DefaultToolApprovalPolicy,
	type ToolApprovalPolicy,
} from '../tools/ToolApprovalPolicy';

const MAX_MODEL_ROUNDS = 16;

interface ModelRoundResult {
	finishReason: ProviderFinishReason;
	usage?: ProviderUsage;
	toolCalls: ToolCallRecord[];
}

interface PendingApproval {
	resolve: (decision: ToolApprovalDecision) => void;
}

export class AgentLoop {
	private readonly promptAssembler = new PromptAssembler();
	private readonly activeControllers = new Map<string, AbortController>();
	private readonly pendingApprovals = new Map<string, PendingApproval>();

	public constructor(
		private readonly chatRepository: ChatRepository,
		private readonly toolRegistry: ToolRegistry,
		private readonly emit: AgentEventSink,
		private readonly approvalPolicy: ToolApprovalPolicy = new DefaultToolApprovalPolicy(),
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
		let assistantContent = '';
		let finishReason: ProviderFinishReason = 'unknown';
		let usage: ProviderUsage | undefined;

		try {
			for (let round = 0; round < MAX_MODEL_ROUNDS; round += 1) {
				assistantContent = '';
				const result = await this.runModelRound(
					chatId,
					turn,
					assistantMessage.id,
					preparedProvider,
					abortController.signal,
					round,
				);
				finishReason = result.finishReason;
				usage = mergeUsage(usage, result.usage);
				assistantContent = this.chatRepository.getChat(chatId)?.messages.find(
					(message) => message.id === assistantMessage.id,
				)?.content ?? '';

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
					await this.executeToolCall(chatId, turn, toolCall, abortController.signal);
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
				for (const toolCall of turn.toolCalls.filter(isActiveToolCall)) {
					const cancelled = this.chatRepository.updateToolCall(
						chatId,
						turn.id,
						toolCall.callId,
						{
							status: ToolCallStatus.CANCELLED,
							completedAt: new Date().toISOString(),
							error: message,
						},
					);
					this.emit({
						type: 'toolExecutionFinished',
						chatId,
						turn,
						toolCall: cancelled,
					});
				}
			}
			assistantContent = this.chatRepository.getChat(chatId)?.messages.find(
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
		const pending = this.pendingApprovals.get(approvalKey(chatId, turnId, callId));
		if (!pending) {
			return false;
		}
		pending.resolve(decision);
		return true;
	}

	private async runModelRound(
		chatId: string,
		turn: TurnRecord,
		assistantMessageId: string,
		preparedProvider: PreparedProvider,
		signal: AbortSignal,
		round: number,
	): Promise<ModelRoundResult> {
		const chat = this.chatRepository.getChat(chatId);
		if (!chat) {
			throw new Error(`Chat not found: ${chatId}`);
		}
		const { provider, config } = preparedProvider;
		let assistantContent = '';
		let assistantReasoning = '';
		let finishReason: ProviderFinishReason = 'unknown';
		let usage: ProviderUsage | undefined;
		const roundCallIds = new Set<string>();
		const providerCallIds = new Map<string, string>();
		const resolveCallId = (providerCallId: string): string => {
			const mapped = providerCallIds.get(providerCallId);
			if (mapped) {
				return mapped;
			}
			let callId = providerCallId;
			if (turn.toolCalls.some((toolCall) => toolCall.callId === callId)) {
				callId = `${providerCallId}-round-${round + 1}`;
			}
			providerCallIds.set(providerCallId, callId);
			return callId;
		};
		const ensureToolCall = (providerCallId: string, toolName?: string): ToolCallRecord => {
			const callId = resolveCallId(providerCallId);
			const toolCall = this.chatRepository.startToolCall(
				chatId,
				turn.id,
				callId,
				assistantMessageId,
				toolName,
			);
			roundCallIds.add(callId);
			return toolCall;
		};

		const tools = this.toolRegistry.listProviderDefinitions();
		for await (const event of provider.streamChat({
			config,
			messages: this.promptAssembler.assemble(chat),
			tools: tools.length ? tools : undefined,
			signal,
		})) {
			if (event.type === 'textDelta' && event.text) {
				assistantContent += event.text;
				const updated = this.chatRepository.updateMessage(chatId, assistantMessageId, {
					content: assistantContent,
				});
				this.emit({ type: 'messagePatched', chatId, message: updated });
			}
			if (event.type === 'reasoningDelta' && event.text) {
				assistantReasoning += event.text;
				const updated = this.chatRepository.updateMessage(chatId, assistantMessageId, {
					reasoning: assistantReasoning,
				});
				this.emit({ type: 'messagePatched', chatId, message: updated });
			}
			if (event.type === 'toolCallStarted') {
				const toolCall = ensureToolCall(event.callId, event.toolName);
				this.emit({ type: 'toolCallStarted', chatId, turn, toolCall });
			}
			if (event.type === 'toolCallArgumentsDelta') {
				ensureToolCall(event.callId);
				const toolCall = this.chatRepository.appendToolCallArguments(
					chatId,
					turn.id,
					resolveCallId(event.callId),
					event.delta,
				);
				this.emit({ type: 'toolCallArgumentsUpdated', chatId, turn, toolCall });
			}
			if (event.type === 'toolCallCompleted') {
				ensureToolCall(event.callId, event.toolName);
				const toolCall = this.chatRepository.completeToolCallRequest(
					chatId,
					turn.id,
					resolveCallId(event.callId),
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
			throw abortError(signal);
		}
		if (finishReason === 'error') {
			throw new Error('The provider failed to complete the generation.');
		}
		const toolCalls = turn.toolCalls.filter(
			(toolCall) => roundCallIds.has(toolCall.callId),
		);
		const incompleteToolCalls = toolCalls.filter(
			(toolCall) => toolCall.status === ToolCallStatus.GENERATING,
		);
		if (incompleteToolCalls.length) {
			for (const toolCall of incompleteToolCalls) {
				const failed = this.chatRepository.updateToolCall(
					chatId,
					turn.id,
					toolCall.callId,
					{
						status: ToolCallStatus.ERROR,
						completedAt: new Date().toISOString(),
						error: 'The provider ended before completing the tool-call request.',
					},
				);
				this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: failed });
			}
			throw new Error('The provider ended before completing a tool-call request.');
		}
		if (finishReason === 'toolCalls' && toolCalls.length === 0) {
			throw new Error('The provider reported tool calls but did not return any requests.');
		}
		return {
			finishReason,
			usage,
			toolCalls,
		};
	}

	private async executeToolCall(
		chatId: string,
		turn: TurnRecord,
		toolCall: ToolCallRecord,
		signal: AbortSignal,
	): Promise<void> {
		const resolved = toolCall.toolName
			? this.toolRegistry.resolve(toolCall.toolName)
			: undefined;
		if (!resolved) {
			const updated = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.ERROR,
				completedAt: new Date().toISOString(),
				error: `Tool is not registered: ${toolCall.toolName ?? 'unknown'}`,
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: updated });
			return;
		}

		const classification = resolved.definition.approvalClassification;
		this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			approvalClassification: classification,
		});
		let decision: ToolApprovalDecision = 'approved';
		if (this.approvalPolicy.requiresApproval(classification, resolved.source)) {
			const approval = this.waitForApproval(chatId, turn.id, toolCall.callId, signal);
			const awaiting = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.AWAITING_APPROVAL,
			});
			this.emit({ type: 'toolApprovalRequested', chatId, turn, toolCall: awaiting });
			decision = await approval;
		}

		if (decision === 'denied') {
			const denied = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				approvalDecision: decision,
				status: ToolCallStatus.DENIED,
				completedAt: new Date().toISOString(),
				error: 'Tool call denied by the user.',
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: denied });
			return;
		}

		this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			approvalDecision: decision,
			status: ToolCallStatus.APPROVED,
		});
		const running = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			status: ToolCallStatus.RUNNING,
			startedAt: new Date().toISOString(),
		});
		this.emit({ type: 'toolExecutionStarted', chatId, turn, toolCall: running });
		try {
			const result = await resolved.definition.execute(toolCall.arguments ?? {}, {
				chatId,
				turnId: turn.id,
				callId: toolCall.callId,
				signal,
			});
			if (!isJsonValue(result)) {
				throw new Error('Tool returned a value that is not JSON serializable.');
			}
			const completed = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.COMPLETED,
				completedAt: new Date().toISOString(),
				result,
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: completed });
		} catch (error) {
			if (signal.aborted) {
				throw abortError(signal);
			}
			const failed = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.ERROR,
				completedAt: new Date().toISOString(),
				error: asErrorMessage(error),
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: failed });
		}
	}

	private waitForApproval(
		chatId: string,
		turnId: string,
		callId: string,
		signal: AbortSignal,
	): Promise<ToolApprovalDecision> {
		if (signal.aborted) {
			return Promise.reject(abortError(signal));
		}
		const key = approvalKey(chatId, turnId, callId);
		return new Promise<ToolApprovalDecision>((resolve, reject) => {
			const cleanup = (): void => {
				this.pendingApprovals.delete(key);
				signal.removeEventListener('abort', onAbort);
			};
			const onAbort = (): void => {
				cleanup();
				reject(abortError(signal));
			};
			this.pendingApprovals.set(key, {
				resolve: (decision) => {
					cleanup();
					resolve(decision);
				},
			});
			signal.addEventListener('abort', onAbort, { once: true });
		});
	}
}

function approvalKey(chatId: string, turnId: string, callId: string): string {
	return `${chatId}:${turnId}:${callId}`;
}

function mergeUsage(
	current: ProviderUsage | undefined,
	next: ProviderUsage | undefined,
): ProviderUsage | undefined {
	if (!current) {
		return next;
	}
	if (!next) {
		return current;
	}
	const inputTokens = addDefined(current.inputTokens, next.inputTokens);
	const outputTokens = addDefined(current.outputTokens, next.outputTokens);
	const cachedInputTokens = addDefined(current.cachedInputTokens, next.cachedInputTokens);
	const totalTokens = addDefined(current.totalTokens, next.totalTokens);
	return {
		...(inputTokens === undefined ? {} : { inputTokens }),
		...(outputTokens === undefined ? {} : { outputTokens }),
		...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
		...(totalTokens === undefined ? {} : { totalTokens }),
		source: current.source === 'provider' && next.source === 'provider'
			? 'provider'
			: 'estimated',
	};
}

function addDefined(left: number | undefined, right: number | undefined): number | undefined {
	return left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);
}

function isJsonValue(value: unknown, seen = new WeakSet<object>()): value is JsonValue {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') {
		return true;
	}
	if (typeof value === 'number') {
		return Number.isFinite(value);
	}
	if (Array.isArray(value)) {
		if (seen.has(value)) {
			return false;
		}
		seen.add(value);
		const isValid = value.every((entry) => isJsonValue(entry, seen));
		seen.delete(value);
		return isValid;
	}
	if (typeof value === 'object') {
		if (
			seen.has(value) ||
			(Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
		) {
			return false;
		}
		seen.add(value);
		const isValid = Object.values(value).every((entry) => isJsonValue(entry, seen));
		seen.delete(value);
		return isValid;
	}
	return false;
}

function isActiveToolCall(toolCall: ToolCallRecord): boolean {
	return toolCall.status === ToolCallStatus.GENERATING
		|| toolCall.status === ToolCallStatus.READY
		|| toolCall.status === ToolCallStatus.AWAITING_APPROVAL
		|| toolCall.status === ToolCallStatus.APPROVED
		|| toolCall.status === ToolCallStatus.RUNNING;
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new DOMException('Generation cancelled.', 'AbortError');
}

function asErrorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}

	return 'Unknown error';
}
