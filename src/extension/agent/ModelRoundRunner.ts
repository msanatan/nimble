import type { ChatRepository } from '../storage/ChatRepository';
import { ToolCallStatus, type ToolCallRecord, type TurnRecord } from '../types/chat';
import type {
	PreparedProvider,
	ProviderFinishReason,
	ProviderUsage,
} from '../types/provider';
import type { ToolRegistry } from '../tools/ToolRegistry';
import { abortError } from './AgentErrors';
import type { AgentEventSink } from './AgentEvent';
import { PromptAssembler } from './PromptAssembler';

export interface ModelRoundResult {
	finishReason: ProviderFinishReason;
	usage?: ProviderUsage;
	toolCalls: ToolCallRecord[];
}

export class ModelRoundRunner {
	private readonly promptAssembler = new PromptAssembler();

	public constructor(
		private readonly chatRepository: ChatRepository,
		private readonly toolRegistry: ToolRegistry,
		private readonly emit: AgentEventSink,
	) {}

	public async run(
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
		return { finishReason, usage, toolCalls };
	}
}
