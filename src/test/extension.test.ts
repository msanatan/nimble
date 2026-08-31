import * as assert from 'assert';
import type { AgentEvent } from '../extension/agent/AgentEvent';
import { AgentLoop } from '../extension/agent/AgentLoop';
import { PromptAssembler } from '../extension/agent/PromptAssembler';
import { ProviderFactory } from '../extension/provider/ProviderFactory';
import { ChatRepository } from '../extension/storage/ChatRepository';
import { ChatMessageRole, ChatMessageStatus, type ChatThread } from '../extension/types/chat';
import { parseWebviewRequest } from '../extension/types/protocol';
import type { ModelProvider, ProviderChatRequest, ProviderConfig } from '../extension/types/provider';

suite('Protocol Tests', () => {
	test('accepts a valid submit prompt message', () => {
		const message = parseWebviewRequest({
			type: 'nimble/submitPrompt',
			chatId: 'chat-1',
			prompt: 'hello',
		});

		assert.deepStrictEqual(message, {
			type: 'nimble/submitPrompt',
			chatId: 'chat-1',
			prompt: 'hello',
		});
	});

	test('rejects malformed messages', () => {
		const message = parseWebviewRequest({
			type: 'nimble/updateProviderSettings',
			provider: {
				host: 1,
				model: 'qwen3:8b',
			},
		});

		assert.strictEqual(message, null);
	});
});

suite('Provider factory tests', () => {
	test('owns the built-in provider defaults', () => {
		assert.deepStrictEqual(ProviderFactory.getDefaults('ollama'), {
			host: 'http://127.0.0.1:11434',
			model: '',
		});
		assert.deepStrictEqual(ProviderFactory.getDefaults('lmstudio'), {
			host: 'http://127.0.0.1:1234',
			model: '',
		});
	});
});

suite('Agent correctness tests', () => {
	test('assembles the newest user prompt exactly once', () => {
		const chat: ChatThread = {
			id: 'chat-1',
			title: 'Test chat',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z',
			messages: [
				{
					id: 'system-1',
					role: ChatMessageRole.SYSTEM,
					content: 'Be helpful.',
					status: ChatMessageStatus.COMPLETE,
					createdAt: '2026-01-01T00:00:00.000Z',
				},
				{
					id: 'user-1',
					role: ChatMessageRole.USER,
					content: 'Explain this code.',
					status: ChatMessageStatus.COMPLETE,
					createdAt: '2026-01-01T00:00:01.000Z',
				},
			],
		};

		const messages = new PromptAssembler().assemble(chat);

		assert.strictEqual(
			messages.filter((message) => message.content === 'Explain this code.').length,
			1,
		);
	});

	test('rejects a second turn while the same chat is pending', async () => {
		let finishStream: (() => void) | undefined;
		let receivedRequest: ProviderChatRequest | undefined;
		const streamFinished = new Promise<void>((resolve) => {
			finishStream = resolve;
		});
		const provider: ModelProvider = {
			async listModels() {
				return [];
			},
			async *streamChat(request: ProviderChatRequest) {
				receivedRequest = request;
				await streamFinished;
				yield { type: 'done' } as const;
			},
		};
		const repository = new ChatRepository();
		const chat = repository.createChat('Be helpful.');
		const events: AgentEvent[] = [];
		const agentLoop = new AgentLoop(repository, (event) => events.push(event));
		const config: ProviderConfig = {
			host: 'http://127.0.0.1',
			model: 'test-model',
		};

		const firstTurn = agentLoop.runPrompt(chat.id, 'First', provider, config);
		await assert.rejects(
			agentLoop.runPrompt(chat.id, 'Second', provider, config),
			/A turn is already in progress/,
		);
		finishStream?.();
		await firstTurn;

		assert.strictEqual(receivedRequest?.config, config);
		assert.deepStrictEqual(
			repository.getChat(chat.id)?.messages
				.filter((message) => message.role === ChatMessageRole.USER)
				.map((message) => message.content),
			['First'],
		);
		assert.strictEqual(
			events.filter((event) => event.type === 'turnFinished').length,
			1,
		);
	});
});
