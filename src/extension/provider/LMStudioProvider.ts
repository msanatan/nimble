import { Chat, LMStudioClient } from "@lmstudio/sdk";
import type {
    ModelInfo,
    ModelProvider,
    ProviderChatRequest,
    ProviderConfig,
    ProviderSettings,
    ProviderStreamEvent,
} from '../types/provider';

const DEFAULT_HOST = 'http://127.0.0.1:1234';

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


export class LMStudioProvider implements ModelProvider {
    public readonly id = 'lmstudio';

    public async listModels(config: ProviderConfig, signal?: AbortSignal): Promise<ModelInfo[]> {
        signal?.throwIfAborted();
        const client = this.createClient(config);
        const response = await client.system.listDownloadedModels();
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
        const client = this.createClient(request.config);
        const model = await client.llm.model(request.config.model);
        const chat = Chat.from(request.messages);
        const prediction = model.respond(chat, {
            onMessage: (message) => chat.append(message),
        });
        for await (const { content } of prediction) {
            yield { type: 'delta', text: content };
        }
    }

    private createClient(config: ProviderConfig): LMStudioClient {
        return new LMStudioClient({
            baseUrl: config.host || DEFAULT_HOST,
        });
    }
}