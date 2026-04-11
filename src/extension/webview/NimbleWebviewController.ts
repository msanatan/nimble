import * as vscode from 'vscode';
import { AgentLoop } from '../agent/AgentLoop';
import { SystemPromptService } from '../agent/SystemPromptService';
import { ChatRepository } from '../storage/ChatRepository';
import { ChatStorage } from '../storage/ChatStorage';
import { ChatMessageStatus } from '../types/chat';
import { parseWebviewRequest, type WebviewState } from '../types/protocol';
import { SettingsService } from '../state/SettingsService';
import { OllamaProvider } from '../provider/OllamaProvider';
import { WebviewBridge } from './WebviewBridge';
import { getWebviewHtml } from './getWebviewHtml';
import type { ModelInfo, ProviderSettings } from '../types/provider';

export class NimbleWebviewController {
	private readonly chatStorage: ChatStorage;
	private readonly chatRepository: ChatRepository;
	private readonly systemPromptPromise: Promise<string>;
	private readonly settingsService: SettingsService;
	private readonly provider = new OllamaProvider();
	private readonly bridge: WebviewBridge;
	private readonly agentLoop: AgentLoop;
	private activeChatId: string | null = null;
	private providerSettingsPromise: Promise<ProviderSettings>;
	private availableModels: ModelInfo[] = [];

	public constructor(
		private readonly webview: vscode.Webview,
		context: vscode.ExtensionContext,
	) {
		this.chatStorage = new ChatStorage(context);
		this.systemPromptPromise = new SystemPromptService(context).resolveSystemPrompt();
		const storedState = this.chatStorage.load();
		this.chatRepository = new ChatRepository(storedState.chats);
		this.settingsService = new SettingsService(context);
		this.providerSettingsPromise = this.settingsService.getProviderSettings();
		this.bridge = new WebviewBridge((message) => this.webview.postMessage(message));
		this.agentLoop = new AgentLoop(this.chatRepository, this.provider, this.bridge);
		this.activeChatId = storedState.activeChatId;
		this.chatRepository.setOnDidChange((chats) => {
			void this.persistChats(chats);
		});

		this.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'webview', 'dist')],
		};
		this.webview.html = getWebviewHtml(this.webview, context.extensionUri);

		this.webview.onDidReceiveMessage(async (rawMessage) => {
			const message = parseWebviewRequest(rawMessage);
			if (!message) {
				this.bridge.postError('Received an invalid message from the Nimble webview.');
				return;
			}

			try {
				switch (message.type) {
					case 'nimble/ready':
						await this.ensureChat();
						await this.postState();
						break;
					case 'nimble/createChat': {
						const chat = await this.createChat();
						this.activeChatId = chat.id;
						await this.persistChats(this.chatRepository.listChats());
						this.bridge.postChatCreated({ chat, activeChatId: chat.id });
						await this.postState();
						break;
					}
					case 'nimble/selectChat':
						this.activeChatId = message.chatId;
						await this.persistChats(this.chatRepository.listChats());
						this.bridge.postChatSelected(message.chatId);
						break;
					case 'nimble/deleteChat':
						this.chatRepository.deleteChat(message.chatId);
						this.activeChatId = this.chatRepository.listChats()[0]?.id ?? null;
						await this.persistChats(this.chatRepository.listChats());
						this.bridge.postChatDeleted(message.chatId, this.activeChatId);
						await this.postState();
						break;
					case 'nimble/submitPrompt':
						await this.ensureChat();
						await this.agentLoop.runPrompt(
							message.chatId,
							message.prompt,
							await this.settingsService.getProviderConfigSettings(),
						);
						await this.postState();
						break;
					case 'nimble/cancelTurn':
						this.agentLoop.cancel(message.chatId);
						break;
					case 'nimble/updateProviderSettings': {
						const settings = await this.settingsService.updateProviderSettings(message.provider);
						this.providerSettingsPromise = Promise.resolve(settings);
						this.bridge.postProviderUpdated(settings);
						await this.postState();
						break;
					}
					case 'nimble/loadModels': {
						const settings = await this.settingsService.getProviderConfigSettings();
						const models = await this.provider.listModels({
							host: settings.host,
							model: settings.model,
							apiKey: settings.apiKey,
							headers: settings.apiKey
								? { Authorization: `Bearer ${settings.apiKey}` }
								: undefined,
						});
						this.availableModels = models;
						this.bridge.postModelsLoaded(models);
						await this.postState(models);
						break;
					}
				}
			} catch (error) {
				this.bridge.postError(error instanceof Error ? error.message : 'Unknown error');
			}
		});
	}

	private async ensureChat(): Promise<void> {
		await this.ensureSystemMessages();
		const chats = this.chatRepository.listChats();
		if (this.activeChatId && chats.some((chat) => chat.id === this.activeChatId)) {
			return;
		}

		if (chats.length > 0) {
			this.activeChatId = chats[0].id;
			await this.persistChats(chats);
			return;
		}

		if (!this.activeChatId) {
			const chat = await this.createChat();
			this.activeChatId = chat.id;
			await this.persistChats(this.chatRepository.listChats());
		}
	}

	private async createChat(): Promise<ReturnType<ChatRepository['createChat']>> {
		const systemPrompt = await this.systemPromptPromise;
		return this.chatRepository.createChat(systemPrompt);
	}

	private async ensureSystemMessages(): Promise<void> {
		const systemPrompt = await this.systemPromptPromise;
		if (this.chatRepository.ensureSystemMessages(systemPrompt)) {
			await this.persistChats(this.chatRepository.listChats());
		}
	}

	private async postState(modelsOverride?: Awaited<ReturnType<OllamaProvider['listModels']>>): Promise<void> {
		const provider = await this.providerSettingsPromise;
		const chats = this.chatRepository.listChats();
		const activeChat = chats.find((chat) => chat.id === this.activeChatId) ?? null;
		const availableModels = modelsOverride ?? this.availableModels;
		const state: WebviewState = {
			chats,
			activeChatId: activeChat?.id ?? null,
			provider,
			availableModels,
			status: {
				isStreaming:
					activeChat?.messages.some(
						(message) => message.status === ChatMessageStatus.PENDING,
					) ?? false,
				connectionState: 'ready',
			},
		};
		this.bridge.postState(state);
	}

	private async persistChats(chats: ReturnType<ChatRepository['listChats']>): Promise<void> {
		const activeChatId =
			this.activeChatId && chats.some((chat) => chat.id === this.activeChatId)
				? this.activeChatId
				: chats[0]?.id ?? null;
		this.activeChatId = activeChatId;
		await this.chatStorage.save({
			chats,
			activeChatId,
		});
	}
}
