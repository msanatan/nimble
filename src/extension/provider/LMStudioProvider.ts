import {
	Chat,
	LMStudioClient,
	unimplementedRawFunctionTool,
	type LLMPredictionStats,
	type LLMPredictionStopReason,
	type PredictionResult,
	type ChatHistoryData,
	type ChatMessageData,
} from '@lmstudio/sdk';
import type {
	JsonObject,
	ModelCapabilities,
	ModelInfo,
	ModelProvider,
	ProviderChatRequest,
	ProviderConfig,
	ProviderFinishReason,
	ProviderStreamEvent,
	ProviderToolDefinition,
	ProviderUsage,
} from '../types/provider';

export class LMStudioProvider implements ModelProvider {
	public async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]> {
		signal?.throwIfAborted();
		const client = this.createClient(config);
		const response = await client.system.listDownloadedModels('llm');
		signal?.throwIfAborted();
		return response.map((model) => ({
			id: model.modelKey,
			label: model.displayName,
			format: model.format,
			maxContextLength: model.maxContextLength,
			capabilities: capabilitiesForModel(model.trainedForToolUse),
		}));
	}

	public async getModelCapabilities(
		config: ProviderConfig,
		signal?: AbortSignal,
	): Promise<ModelCapabilities> {
		if (!config.model) {
			return capabilitiesForModel(undefined);
		}

		signal?.throwIfAborted();
		const models = await this.createClient(config).system.listDownloadedModels('llm');
		signal?.throwIfAborted();
		const model = models.find(({ modelKey }) => modelKey === config.model);
		return capabilitiesForModel(model?.trainedForToolUse);
	}

	public async *streamChat(
		request: ProviderChatRequest,
	): AsyncIterable<ProviderStreamEvent> {
		try {
			request.signal?.throwIfAborted();
			const client = this.createClient(request.config);
			const model = await client.llm.model(request.config.model);

			if (request.tools?.length) {
				yield* this.streamChatWithTools(model, request);
				return;
			}

			const prediction = model.respond(toLMStudioChat(request.messages), {
				signal: request.signal,
			});
			for await (const { content, reasoningType } of prediction) {
				if (!content) {
					continue;
				}
				if (reasoningType === 'reasoning') {
					yield { type: 'reasoningDelta', text: content };
				} else if (reasoningType === 'none') {
					yield { type: 'textDelta', text: content };
				}
			}

			const result = await prediction.result();
			yield* completionEvents(result);
		} catch (error) {
			if (request.signal?.aborted) {
				throw abortError(request.signal);
			}
			yield {
				type: 'error',
				message: `LM Studio error: ${error instanceof Error ? error.message : 'Unknown error'}`,
			};
		}
	}

	private async *streamChatWithTools(
		model: Awaited<ReturnType<LMStudioClient['llm']['model']>>,
		request: ProviderChatRequest,
	): AsyncIterable<ProviderStreamEvent> {
		const events = new AsyncEventQueue<ProviderStreamEvent>();
		const callIds = new Map<number, string>();
		const callNames = new Map<number, string>();
		const startedCalls = new Set<number>();
		const getCallId = (callId: number): string => callIds.get(callId) ?? `lmstudio-${callId}`;
		const startCall = (callId: number, toolName?: string): void => {
			if (startedCalls.has(callId)) {
				return;
			}
			startedCalls.add(callId);
			events.push({
				type: 'toolCallStarted',
				callId: getCallId(callId),
				toolName,
			});
		};

		void model.act(
			toLMStudioChat(request.messages),
			(request.tools ?? []).map(toLMStudioTool),
			{
				signal: request.signal,
				onPredictionFragment: ({ content, reasoningType }) => {
					if (!content) {
						return;
					}
					if (reasoningType === 'reasoning') {
						events.push({ type: 'reasoningDelta', text: content });
					} else if (reasoningType === 'none') {
						events.push({ type: 'textDelta', text: content });
					}
				},
				onToolCallRequestStart: (_roundIndex, callId, { toolCallId }) => {
					callIds.set(callId, toolCallId ?? `lmstudio-${callId}`);
				},
				onToolCallRequestNameReceived: (_roundIndex, callId, name) => {
					callNames.set(callId, name);
					startCall(callId, name);
				},
				onToolCallRequestArgumentFragmentGenerated: (_roundIndex, callId, content) => {
					startCall(callId, callNames.get(callId));
					events.push({
						type: 'toolCallArgumentsDelta',
						callId: getCallId(callId),
						delta: content,
					});
				},
				onToolCallRequestEnd: (_roundIndex, callId, { toolCallRequest, rawContent }) => {
					startCall(callId, toolCallRequest.name);
					events.push({
						type: 'toolCallCompleted',
						callId: getCallId(callId),
						toolName: toolCallRequest.name,
						arguments: (toolCallRequest.arguments ?? {}) as JsonObject,
						rawContent,
					});
				},
				onToolCallRequestFailure: (_roundIndex, _callId, error) => {
					events.fail(error);
				},
				onPredictionCompleted: (result) => {
					for (const event of completionEventsArray(result)) {
						events.push(event);
					}
				},
			},
		).then(
			() => events.end(),
			(error: unknown) => events.fail(error),
		);

		for await (const event of events) {
			yield event;
		}
	}

	private createClient(config: ProviderConfig): LMStudioClient {
		if (!config.host) {
			throw new Error('LM Studio host is not configured.');
		}
		const baseUrl = new URL(config.host);
		if (baseUrl.protocol === 'http:') {
			baseUrl.protocol = 'ws:';
		} else if (baseUrl.protocol === 'https:') {
			baseUrl.protocol = 'wss:';
		}

		return new LMStudioClient({ baseUrl: baseUrl.toString().replace(/\/$/, '') });
	}
}

function toLMStudioChat(messages: ProviderChatRequest['messages']): Chat {
	const history: ChatHistoryData = {
		messages: messages.map<ChatMessageData>((message) => {
			if (message.role === 'assistant') {
				return {
					role: 'assistant',
					content: [
						...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
						...(message.toolCalls?.map((toolCall) => ({
							type: 'toolCallRequest' as const,
							toolCallRequest: {
								id: toolCall.callId,
								type: 'function' as const,
								name: toolCall.toolName,
								arguments: toolCall.arguments,
							},
						})) ?? []),
					],
				};
			}
			if (message.role === 'tool') {
				return {
					role: 'tool',
					content: [{
						type: 'toolCallResult',
						content: message.content,
						toolCallId: message.callId,
					}],
				};
			}
			return {
				role: message.role,
				content: [{ type: 'text', text: message.content }],
			};
		}),
	};
	return Chat.from(history);
}

function capabilitiesForModel(trainedForToolUse: boolean | undefined): ModelCapabilities {
	return {
		toolCalling: trainedForToolUse === undefined
			? 'unknown'
			: trainedForToolUse ? 'supported' : 'unsupported',
		reasoning: 'unknown',
		usageReporting: 'supported',
	};
}

function toLMStudioTool(definition: ProviderToolDefinition) {
	return unimplementedRawFunctionTool({
		name: definition.name,
		description: definition.description,
		parametersJsonSchema: definition.inputSchema,
	});
}

function* completionEvents(result: PredictionResult): Iterable<ProviderStreamEvent> {
	yield* completionEventsArray(result);
}

function completionEventsArray(result: PredictionResult): ProviderStreamEvent[] {
	const usage = usageFromStats(result.stats);
	return [
		...(usage ? [{ type: 'usage', usage } as const] : []),
		{
			type: 'finish',
			reason: normalizeLMStudioFinishReason(result.stats.stopReason),
		},
	];
}

function usageFromStats(stats: LLMPredictionStats): ProviderUsage | undefined {
	if (
		stats.promptTokensCount === undefined &&
		stats.predictedTokensCount === undefined &&
		stats.totalTokensCount === undefined
	) {
		return undefined;
	}

	return {
		inputTokens: stats.promptTokensCount,
		outputTokens: stats.predictedTokensCount,
		totalTokens: stats.totalTokensCount,
		source: 'provider',
	};
}

function normalizeLMStudioFinishReason(
	reason: LLMPredictionStopReason,
): ProviderFinishReason {
	switch (reason) {
		case 'eosFound':
		case 'stopStringFound':
			return 'stop';
		case 'toolCalls':
			return 'toolCalls';
		case 'maxPredictedTokensReached':
		case 'contextLengthReached':
			return 'length';
		case 'userStopped':
			return 'cancelled';
		case 'failed':
		case 'modelUnloaded':
			return 'error';
	}
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new DOMException('Generation cancelled.', 'AbortError');
}

class AsyncEventQueue<T> implements AsyncIterable<T> {
	private readonly values: T[] = [];
	private readonly waiters: Array<{
		resolve: (result: IteratorResult<T>) => void;
		reject: (error: unknown) => void;
	}> = [];
	private isEnded = false;
	private failure: unknown;

	public push(value: T): void {
		if (this.isEnded || this.failure !== undefined) {
			return;
		}
		const waiter = this.waiters.shift();
		if (waiter) {
			waiter.resolve({ done: false, value });
		} else {
			this.values.push(value);
		}
	}

	public end(): void {
		if (this.isEnded || this.failure !== undefined) {
			return;
		}
		this.isEnded = true;
		for (const waiter of this.waiters.splice(0)) {
			waiter.resolve({ done: true, value: undefined });
		}
	}

	public fail(error: unknown): void {
		if (this.isEnded || this.failure !== undefined) {
			return;
		}
		this.failure = error;
		for (const waiter of this.waiters.splice(0)) {
			waiter.reject(error);
		}
	}

	public [Symbol.asyncIterator](): AsyncIterator<T> {
		return {
			next: () => {
				const value = this.values.shift();
				if (value !== undefined) {
					return Promise.resolve({ done: false, value });
				}
				if (this.failure !== undefined) {
					return Promise.reject(this.failure);
				}
				if (this.isEnded) {
					return Promise.resolve({ done: true, value: undefined });
				}
				return new Promise<IteratorResult<T>>((resolve, reject) => {
					this.waiters.push({ resolve, reject });
				});
			},
		};
	}
}
