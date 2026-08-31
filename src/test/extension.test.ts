import * as assert from 'assert';
import type * as vscode from 'vscode';
import type { AgentEvent } from '../extension/agent/AgentEvent';
import { AgentLoop } from '../extension/agent/AgentLoop';
import { PromptAssembler } from '../extension/agent/PromptAssembler';
import { ProviderFactory } from '../extension/provider/ProviderFactory';
import { ChatRepository } from '../extension/storage/ChatRepository';
import { ChatStorage, type StoredChatState } from '../extension/storage/ChatStorage';
import { ToolRegistry, type ToolDefinition } from '../extension/tools/ToolRegistry';
import { DefaultToolApprovalPolicy } from '../extension/tools/ToolApprovalPolicy';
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

	test('accepts a correlated tool approval decision', () => {
		assert.deepStrictEqual(parseWebviewRequest({
			type: 'nimble/resolveToolApproval',
			chatId: 'chat-1',
			turnId: 'turn-1',
			callId: 'call-1',
			decision: 'approved',
		}), {
			type: 'nimble/resolveToolApproval',
			chatId: 'chat-1',
			turnId: 'turn-1',
			callId: 'call-1',
			decision: 'approved',
		});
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

suite('Tool registry tests', () => {
	test('uses explicit source precedence and reports shadowed registrations', () => {
		const registry = new ToolRegistry();
		registry.register('builtIn', createTool('inspect', 'built-in'));
		registry.register('user', createTool('inspect', 'user'));
		registry.register('extension', createTool('inspect', 'extension'));
		registry.register('workspace', createTool('inspect', 'workspace'));

		const resolved = registry.resolve('inspect');
		assert.strictEqual(resolved?.source, 'workspace');
		assert.strictEqual(resolved?.definition.version, 'workspace');
		assert.deepStrictEqual(
			resolved?.shadowed.map(({ source }) => source),
			['user', 'extension', 'builtIn'],
		);
		assert.deepStrictEqual(registry.listProviderDefinitions(), [{
			name: 'inspect',
			description: 'inspect workspace',
			inputSchema: { type: 'object' },
		}]);
	});

	test('auto-approves reads and requires approval for mutations', () => {
		const policy = new DefaultToolApprovalPolicy();
		assert.strictEqual(policy.requiresApproval('none', 'builtIn'), false);
		assert.strictEqual(policy.requiresApproval('read', 'builtIn'), false);
		assert.strictEqual(policy.requiresApproval('write', 'builtIn'), true);
		assert.strictEqual(policy.requiresApproval('execute', 'builtIn'), true);
		assert.strictEqual(policy.requiresApproval('unknown', 'builtIn'), true);
		assert.strictEqual(policy.requiresApproval('none', 'workspace'), true);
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

	test('marks persisted in-flight work as cancelled on recovery', () => {
		const source = new ChatRepository();
		const chat = source.createChat('Be helpful.');
		const turn = source.createTurn(chat.id, 'test', 'model');
		const assistant = source.appendMessage(chat.id, {
			role: ChatMessageRole.ASSISTANT,
			content: '',
			turnId: turn.id,
			status: ChatMessageStatus.PENDING,
		});
		source.appendTurnMessageId(chat.id, turn.id, assistant.id);
		source.startToolCall(chat.id, turn.id, 'call-1', assistant.id, 'writeFile');
		const recovered = new ChatRepository(source.listChats());

		assert.strictEqual(recovered.recoverInterruptedTurns(), true);
		const recoveredChat = recovered.getChat(chat.id);
		assert.strictEqual(recoveredChat?.turns[0].status, TurnStatus.CANCELLED);
		assert.strictEqual(
			recoveredChat?.turns[0].toolCalls[0].status,
			ToolCallStatus.CANCELLED,
		);
		assert.strictEqual(
			recoveredChat?.messages.find((message) => message.id === assistant.id)?.status,
			ChatMessageStatus.CANCELLED,
		);
		assert.strictEqual(recovered.recoverInterruptedTurns(), false);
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
		const agentLoop = new AgentLoop(
			repository,
			new ToolRegistry(),
			(event) => events.push(event),
		);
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

	test('approves and executes a tool, then continues the same turn', async () => {
		let round = 0;
		let continuationRequest: ProviderChatRequest | undefined;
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
			async *streamChat(request) {
				round += 1;
				if (round === 1) {
					assert.strictEqual(request.tools?.[0].name, 'readFile');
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
					yield {
						type: 'usage',
						usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8, source: 'provider' },
					} as const;
					yield { type: 'finish', reason: 'toolCalls' } as const;
					return;
				}
				continuationRequest = request;
				yield { type: 'textDelta', text: 'The README starts with Nimble.' } as const;
				yield {
					type: 'usage',
					usage: { inputTokens: 9, outputTokens: 6, totalTokens: 15, source: 'provider' },
				} as const;
				yield { type: 'finish', reason: 'stop' } as const;
			},
		};
		const repository = new ChatRepository();
		const chat = repository.createChat('Be helpful.');
		const registry = new ToolRegistry();
		registry.register('builtIn', {
			name: 'readFile',
			version: '1',
			description: 'Read a file',
			inputSchema: { type: 'object' },
			approvalClassification: 'write',
			execute(arguments_) {
				assert.deepStrictEqual(arguments_, { path: 'README.md' });
				return '# Nimble';
			},
		});
		const events: AgentEvent[] = [];
		let agentLoop: AgentLoop;
		agentLoop = new AgentLoop(repository, registry, (event) => {
			events.push(event);
			if (event.type === 'toolApprovalRequested') {
				queueMicrotask(() => agentLoop.resolveToolApproval(
					event.chatId,
					event.turn.id,
					event.toolCall.callId,
					'approved',
				));
			}
		});

		await agentLoop.runPrompt(chat.id, 'Read the README.', {
			providerId: 'test',
			provider,
			config: { host: 'http://127.0.0.1', model: 'tool-model' },
		});

		const storedChat = repository.getChat(chat.id);
		assert.ok(storedChat);
		assert.strictEqual(storedChat.turns.length, 1);
		const turn = storedChat.turns[0];
		assert.strictEqual(turn.status, TurnStatus.COMPLETE);
		assert.strictEqual(turn.providerId, 'test');
		assert.strictEqual(turn.modelId, 'tool-model');
		assert.strictEqual(turn.messageIds.length, 3);
		assert.strictEqual(turn.toolCalls[0].status, ToolCallStatus.COMPLETED);
		assert.strictEqual(turn.toolCalls[0].approvalClassification, 'write');
		assert.strictEqual(turn.toolCalls[0].approvalDecision, 'approved');
		assert.deepStrictEqual(turn.toolCalls[0].arguments, { path: 'README.md' });
		assert.strictEqual(turn.toolCalls[0].result, '# Nimble');
		assert.strictEqual(turn.toolCalls[0].rawContent, '{"path":"README.md"}');
		assert.ok(storedChat.messages.every(
			(message) => message.role === ChatMessageRole.SYSTEM || message.turnId === turn.id,
		));
		assert.strictEqual(
			events.filter((event) => event.type === 'toolApprovalRequested').length,
			1,
		);
		assert.deepStrictEqual(continuationRequest?.messages.slice(-3), [
			{ role: 'user', content: 'Read the README.' },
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
		assert.deepStrictEqual(turn.usage, {
			inputTokens: 14,
			outputTokens: 9,
			totalTokens: 23,
			source: 'provider',
		});
	});

	test('cancels a turn while tool approval is pending', async () => {
		const provider: ModelProvider = {
			async listModels() {
				return [];
			},
			async getModelCapabilities() {
				return {
					toolCalling: 'supported',
					reasoning: 'unknown',
					usageReporting: 'unknown',
				};
			},
			async *streamChat() {
				yield { type: 'toolCallStarted', callId: 'call-1', toolName: 'writeFile' } as const;
				yield {
					type: 'toolCallCompleted',
					callId: 'call-1',
					toolName: 'writeFile',
					arguments: { path: 'file.txt', content: 'hello' },
				} as const;
				yield { type: 'finish', reason: 'toolCalls' } as const;
			},
		};
		const repository = new ChatRepository();
		const chat = repository.createChat('Be helpful.');
		const registry = new ToolRegistry();
		registry.register('builtIn', {
			name: 'writeFile',
			version: '1',
			description: 'Write a file',
			inputSchema: { type: 'object' },
			approvalClassification: 'write',
			execute: () => ({ written: true }),
		});
		let approvalRequested: (() => void) | undefined;
		const requested = new Promise<void>((resolve) => {
			approvalRequested = resolve;
		});
		const agentLoop = new AgentLoop(repository, registry, (event) => {
			if (event.type === 'toolApprovalRequested') {
				approvalRequested?.();
			}
		});
		const running = agentLoop.runPrompt(chat.id, 'Write a file.', {
			providerId: 'test',
			provider,
			config: { host: 'http://127.0.0.1', model: 'tool-model' },
		});
		await requested;
		agentLoop.cancel(chat.id);
		await running;

		const turn = repository.getChat(chat.id)?.turns[0];
		assert.strictEqual(turn?.status, TurnStatus.CANCELLED);
		assert.strictEqual(turn?.toolCalls[0].status, ToolCallStatus.CANCELLED);
		assert.strictEqual(turn?.toolCalls[0].error, 'Generation cancelled.');
	});
});

function createStoredChatState(activeChatId: string): StoredChatState {
	return {
		chats: [],
		activeChatId,
	};
}

function createTool(name: string, version: string): ToolDefinition {
	return {
		name,
		version,
		description: `${name} workspace`,
		inputSchema: { type: 'object' },
		approvalClassification: 'none',
		execute: () => null,
	};
}
