import { Chat, LMStudioClient } from '@lmstudio/sdk';
import type {
    ModelInfo,
    ModelProvider,
    ProviderChatRequest,
    ProviderConfig,
    ProviderStreamEvent,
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
        }));
    }

    public async *streamChat(
        request: ProviderChatRequest,
    ): AsyncIterable<ProviderStreamEvent> {
        try {
            request.signal?.throwIfAborted();
            const client = this.createClient(request.config);
            const model = await client.llm.model(request.config.model);
            const prediction = model.respond(Chat.from(request.messages), {
                signal: request.signal,
            });
            for await (const { content, reasoningType } of prediction) {
                if (!content) {
                    continue;
                }
                if (reasoningType === 'reasoning') {
                    yield { type: 'reasoningDelta', text: content };
                } else if (reasoningType === 'none') {
                    yield { type: 'delta', text: content };
                }
            }
            request.signal?.throwIfAborted();
            yield { type: 'done' };
        } catch (error) {
            if (request.signal?.aborted) {
                throw request.signal.reason instanceof Error
                    ? request.signal.reason
                    : new DOMException('Generation cancelled.', 'AbortError');
            }
            const message = error instanceof Error ? error.message : 'Unknown error';
            yield { type: 'error', message: `LM Studio error: ${message}` };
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
