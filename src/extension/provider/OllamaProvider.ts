import { Ollama, type AbortableAsyncIterator } from 'ollama';
import type {
	ModelInfo,
	ModelProvider,
	ProviderChatRequest,
	ProviderConfig,
	ProviderSettings,
	ProviderStreamEvent,
} from '../types/provider';

const DEFAULT_HOST = 'http://127.0.0.1:11434';

export function createProviderConfig(settings: ProviderSettings): ProviderConfig {
	const headers = settings.apiKey
		? { Authorization: `Bearer ${settings.apiKey}` }
		: undefined;

	return {
		host: settings.host || DEFAULT_HOST,
		model: settings.model,
		apiKey: settings.apiKey,
		headers,
	};
}

export class OllamaProvider implements ModelProvider {
	public readonly id = 'ollama';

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
		const iterator = response as AbortableAsyncIterator<{ message?: { content?: string } }>;
		const abort = () => iterator.abort();
		request.signal?.addEventListener('abort', abort, { once: true });

		try {
			for await (const part of iterator) {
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
		return new Ollama({
			host: config.host || DEFAULT_HOST,
			headers: config.headers,
		});
	}
}
