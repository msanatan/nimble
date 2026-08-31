import { Ollama, type AbortableAsyncIterator } from 'ollama';
import type {
	ModelInfo,
	ModelProvider,
	ProviderChatRequest,
	ProviderConfig,
	ProviderStreamEvent,
} from '../types/provider';

export class OllamaProvider implements ModelProvider {
	public async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]> {
		signal?.throwIfAborted();
		const client = this.createClient(config);
		const response = await client.list();
		return response.models.map((model) => ({
			id: model.name,
			label: model.name,
		}));
	}

	public async *streamChat(
		request: ProviderChatRequest,
	): AsyncIterable<ProviderStreamEvent> {
		const client = this.createClient(request.config);
		const response = await client.chat({
			model: request.config.model,
			stream: true,
			messages: request.messages,
			options: {},
		});
		const iterator = response as AbortableAsyncIterator<{
			message?: { content?: string; thinking?: string };
		}>;
		const abort = () => iterator.abort();
		request.signal?.addEventListener('abort', abort, { once: true });

		try {
			for await (const part of iterator) {
				const thinking = part.message?.thinking ?? '';
				if (thinking) {
					yield { type: 'reasoningDelta', text: thinking };
				}

				const text = part.message?.content ?? '';
				if (text) {
					yield { type: 'delta', text };
				}
			}
		} finally {
			request.signal?.removeEventListener('abort', abort);
		}

		yield { type: 'done' };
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
