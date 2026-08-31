import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { AgentEvent } from '../extension/agent/AgentEvent';
import { AgentLoop } from '../extension/agent/AgentLoop';
import { PromptAssembler } from '../extension/agent/PromptAssembler';
import { ProviderFactory } from '../extension/provider/ProviderFactory';
import { ChatRepository } from '../extension/storage/ChatRepository';
import { ChatStorage, type StoredChatState } from '../extension/storage/ChatStorage';
import {
	ChatMessageRole,
	ChatMessageStatus,
	ToolCallStatus,
	TurnStatus,
	type ChatThread,
} from '../extension/types/chat';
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

suite('Chat storage tests', () => {
	test('serializes snapshot writes and skips superseded pending states', async () => {
		let releaseFirstWrite: (() => void) | undefined;
		const firstWriteBlocked = new Promise<void>((resolve) => {
			releaseFirstWrite = resolve;
		});
		const writes: Array<{ key: string; state: StoredChatState }> = [];
		const values = new Map<string, unknown>();
		const context = {
			workspaceState: {
				get<T>(key: string, defaultValue?: T): T | undefined {
					return (values.has(key) ? values.get(key) : defaultValue) as T | undefined;
				},
				async update(key: string, value: StoredChatState): Promise<void> {
					writes.push({ key, state: value });
					if (writes.length === 1) {
						await firstWriteBlocked;
					}
					values.set(key, value);
				},
			},
		} as unknown as vscode.ExtensionContext;
		const storage = new ChatStorage(context);
		const first = createStoredChatState('first');
		const superseded = createStoredChatState('superseded');
		const latest = createStoredChatState('latest');

		const firstSave = storage.save(first);
		const supersededSave = storage.save(superseded);
		const latestSave = storage.save(latest);
		releaseFirstWrite?.();
		await Promise.all([firstSave, supersededSave, latestSave]);

		assert.deepStrictEqual(
			writes.map(({ key, state }) => ({ key, activeChatId: state.activeChatId })),
			[
				{ key: 'nimble.chatState', activeChatId: 'first' },
				{ key: 'nimble.chatState', activeChatId: 'latest' },
			],
		);
		assert.deepStrictEqual(storage.load(), latest);
	});
});

suite('Agent correctness tests', () => {
	test('assembles the newest user prompt exactly once', () => {
		const chat: ChatThread = {
			id: 'chat-1',
			title: 'Test chat',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z',
			turns: [],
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
					turnId: 'turn-1',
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
			async getModelCapabilities() {
				return {
					toolCalling: 'unknown',
					reasoning: 'unknown',
					usageReporting: 'supported',
				};
			},
			async *streamChat(request: ProviderChatRequest) {
				receivedRequest = request;
				await streamFinished;
				yield { type: 'textDelta', text: 'Hello' } as const;
				yield {
					type: 'usage',
					usage: {
						inputTokens: 4,
						outputTokens: 2,
						totalTokens: 6,
						source: 'provider',
					},
				} as const;
				yield { type: 'finish', reason: 'stop' } as const;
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

		const preparedProvider = { providerId: 'test', provider, config };
		const firstTurn = agentLoop.runPrompt(chat.id, 'First', preparedProvider);
		await assert.rejects(
			agentLoop.runPrompt(chat.id, 'Second', preparedProvider),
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
			repository.getChat(chat.id)?.messages.find(
				(message) => message.role === ChatMessageRole.ASSISTANT,
			)?.content,
			'Hello',
		);
		assert.strictEqual(
			events.filter((event) => event.type === 'turnStarted').length,
			1,
		);
		assert.strictEqual(
			events.filter((event) => event.type === 'turnFinished').length,
			1,
		);
		const turnFinished = events.find((event) => event.type === 'turnFinished');
		assert.strictEqual(turnFinished?.turn.finishReason, 'stop');
		assert.strictEqual(turnFinished?.turn.status, TurnStatus.COMPLETE);
		assert.deepStrictEqual(turnFinished?.turn.usage, {
			inputTokens: 4,
			outputTokens: 2,
			totalTokens: 6,
			source: 'provider',
		});
	});

	test('persists tool-call lifecycle data and reconstructs provider history', async () => {
		const provider: ModelProvider = {
			async listModels() {
				return [];
			},
			async getModelCapabilities() {
				return {
					toolCalling: 'supported',
					reasoning: 'unknown',
					usageReporting: 'supported',
				};
			},
			async *streamChat() {
				yield { type: 'toolCallStarted', callId: 'call-1', toolName: 'readFile' } as const;
				yield {
					type: 'toolCallArgumentsDelta',
					callId: 'call-1',
					delta: '{"path":"README.md"}',
				} as const;
				yield {
					type: 'toolCallCompleted',
					callId: 'call-1',
					toolName: 'readFile',
					arguments: { path: 'README.md' },
					rawContent: '{"path":"README.md"}',
				} as const;
				yield { type: 'finish', reason: 'toolCalls' } as const;
			},
		};
		const repository = new ChatRepository();
		const chat = repository.createChat('Be helpful.');
		const events: AgentEvent[] = [];
		const agentLoop = new AgentLoop(repository, (event) => events.push(event));

		await agentLoop.runPrompt(chat.id, 'Read the README.', {
			providerId: 'test',
			provider,
			config: { host: 'http://127.0.0.1', model: 'tool-model' },
		});

		const storedChat = repository.getChat(chat.id);
		assert.ok(storedChat);
		assert.strictEqual(storedChat.turns.length, 1);
		const turn = storedChat.turns[0];
		assert.strictEqual(turn.status, TurnStatus.AWAITING_TOOL);
		assert.strictEqual(turn.providerId, 'test');
		assert.strictEqual(turn.modelId, 'tool-model');
		assert.strictEqual(turn.toolCalls[0].status, ToolCallStatus.AWAITING_APPROVAL);
		assert.deepStrictEqual(turn.toolCalls[0].arguments, { path: 'README.md' });
		assert.strictEqual(turn.toolCalls[0].rawContent, '{"path":"README.md"}');
		assert.ok(storedChat.messages.every(
			(message) => message.role === ChatMessageRole.SYSTEM || message.turnId === turn.id,
		));
		assert.strictEqual(
			events.filter((event) => event.type === 'toolCallCompleted').length,
			1,
		);

		repository.updateToolCall(chat.id, turn.id, 'call-1', {
			approvalClassification: 'read',
			approvalDecision: 'approved',
			status: ToolCallStatus.COMPLETED,
			startedAt: '2026-01-01T00:00:01.000Z',
			completedAt: '2026-01-01T00:00:02.000Z',
			result: '# Nimble',
		});
		const history = new PromptAssembler().assemble(storedChat);
		assert.deepStrictEqual(history.slice(-2), [
			{
				role: 'assistant',
				content: '',
				toolCalls: [{
					callId: 'call-1',
					toolName: 'readFile',
					arguments: { path: 'README.md' },
				}],
			},
			{
				role: 'tool',
				content: '# Nimble',
				callId: 'call-1',
				toolName: 'readFile',
			},
		]);
	});
});

function createStoredChatState(activeChatId: string): StoredChatState {
	return {
		chats: [],
		activeChatId,
	};
}
