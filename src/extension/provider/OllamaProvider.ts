import {
	Ollama,
	type AbortableAsyncIterator,
	type ChatResponse,
	type Message,
	type Tool,
} from 'ollama';
import type {
	JsonObject,
	ModelInfo,
	ModelCapabilities,
	ModelProvider,
	ProviderChatRequest,
	ProviderConfig,
	ProviderFinishReason,
	ProviderStreamEvent,
	ProviderToolDefinition,
} from '../types/provider';

export class OllamaProvider implements ModelProvider {
	public async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]> {
		signal?.throwIfAborted();
		const client = this.createClient(config);
		const response = await client.list();
		return Promise.all(response.models.map(async (model) => ({
			id: model.name,
			label: model.name,
			capabilities: await this.getCapabilities(client, model.name, signal),
		})));
	}

	public async getModelCapabilities(
		config: ProviderConfig,
		signal?: AbortSignal,
	): Promise<ModelCapabilities> {
		if (!config.model) {
			return unknownCapabilities();
		}
		return this.getCapabilities(this.createClient(config), config.model, signal);
	}

	public async *streamChat(
		request: ProviderChatRequest,
	): AsyncIterable<ProviderStreamEvent> {
		const client = this.createClient(request.config);
		const response = await client.chat({
			model: request.config.model,
			stream: true,
			messages: request.messages.map(toOllamaMessage),
			tools: request.tools?.map(toOllamaTool),
			options: {},
		});
		const iterator = response as AbortableAsyncIterator<ChatResponse>;
		const abort = () => iterator.abort();
		request.signal?.addEventListener('abort', abort, { once: true });
		let emittedFinish = false;
		let toolCallIndex = 0;
		let sawToolCall = false;

		try {
			for await (const part of iterator) {
				const thinking = part.message?.thinking ?? '';
				if (thinking) {
					yield { type: 'reasoningDelta', text: thinking };
				}

				const text = part.message?.content ?? '';
				if (text) {
					yield { type: 'textDelta', text };
				}

				for (const toolCall of part.message?.tool_calls ?? []) {
					sawToolCall = true;
					const callId = `ollama-${toolCallIndex}`;
					toolCallIndex += 1;
					const toolName = toolCall.function.name;
					const toolArguments = toolCall.function.arguments as JsonObject;
					const rawContent = JSON.stringify(toolArguments);
					yield { type: 'toolCallStarted', callId, toolName };
					if (rawContent) {
						yield { type: 'toolCallArgumentsDelta', callId, delta: rawContent };
					}
					yield {
						type: 'toolCallCompleted',
						callId,
						toolName,
						arguments: toolArguments,
						rawContent,
					};
				}

				if (part.done) {
					yield {
						type: 'usage',
						usage: {
							inputTokens: part.prompt_eval_count,
							outputTokens: part.eval_count,
							totalTokens: part.prompt_eval_count + part.eval_count,
							source: 'provider',
						},
					};
					yield {
						type: 'finish',
						reason: normalizeOllamaFinishReason(part.done_reason, sawToolCall),
					};
					emittedFinish = true;
				}
			}
		} catch (error) {
			if (request.signal?.aborted) {
				throw abortError(request.signal);
			}
			yield {
				type: 'error',
				message: `Ollama error: ${error instanceof Error ? error.message : 'Unknown error'}`,
			};
			return;
		} finally {
			request.signal?.removeEventListener('abort', abort);
		}

		if (!emittedFinish) {
			yield { type: 'finish', reason: sawToolCall ? 'toolCalls' : 'unknown' };
		}
	}

	private async getCapabilities(
		client: Ollama,
		model: string,
		signal?: AbortSignal,
	): Promise<ModelCapabilities> {
		try {
			signal?.throwIfAborted();
			const response = await client.show({ model });
			signal?.throwIfAborted();
			return {
				toolCalling: response.capabilities.includes('tools') ? 'supported' : 'unsupported',
				reasoning: response.capabilities.includes('thinking') ? 'supported' : 'unsupported',
				usageReporting: 'supported',
			};
		} catch (error) {
			if (signal?.aborted) {
				throw abortError(signal);
			}
			return unknownCapabilities();
		}
	}

	private createClient(config: ProviderConfig): Ollama {
		if (!config.host) {
			throw new Error('Ollama host is not configured.');
		}
		return new Ollama({
			host: config.host,
			headers: config.headers,
		});
	}
}

function toOllamaMessage(message: ProviderChatRequest['messages'][number]): Message {
	if (message.role === 'assistant') {
		return {
			role: message.role,
			content: message.content,
			tool_calls: message.toolCalls?.map((toolCall) => ({
				function: {
					name: toolCall.toolName,
					arguments: toolCall.arguments,
				},
			})),
		};
	}
	if (message.role === 'tool') {
		return {
			role: message.role,
			content: message.content,
			tool_name: message.toolName,
		};
	}
	return message;
}

function toOllamaTool(definition: ProviderToolDefinition): Tool {
	return {
		type: 'function',
		function: {
			name: definition.name,
			description: definition.description,
			parameters: definition.inputSchema as Tool['function']['parameters'],
		},
	};
}

function normalizeOllamaFinishReason(
	reason: string,
	sawToolCall: boolean,
): ProviderFinishReason {
	if (sawToolCall || reason === 'tool_calls') {
		return 'toolCalls';
	}
	if (reason === 'stop') {
		return 'stop';
	}
	if (reason === 'length') {
		return 'length';
	}
	return 'unknown';
}

function unknownCapabilities(): ModelCapabilities {
	return {
		toolCalling: 'unknown',
		reasoning: 'unknown',
		usageReporting: 'supported',
	};
}

function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new DOMException('Generation cancelled.', 'AbortError');
}
