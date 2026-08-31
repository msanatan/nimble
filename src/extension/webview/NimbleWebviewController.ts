import * as vscode from 'vscode';
import type { AgentEvent } from '../agent/AgentEvent';
import { AgentLoop } from '../agent/AgentLoop';
import { SystemPromptService } from '../agent/SystemPromptService';
import { ChatRepository } from '../storage/ChatRepository';
import { ChatStorage } from '../storage/ChatStorage';
import { parseWebviewRequest, type WebviewState } from '../types/protocol';
import { SettingsService } from '../state/SettingsService';
import { ProviderFactory } from '../provider/ProviderFactory';
import { WebviewBridge } from './WebviewBridge';
import { getWebviewHtml } from './getWebviewHtml';
import type { ModelInfo, ProviderSettings } from '../types/provider';

export class NimbleWebviewController {
	private readonly chatStorage: ChatStorage;
	private readonly chatRepository: ChatRepository;
	private readonly systemPromptPromise: Promise<string>;
	private readonly settingsService: SettingsService;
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

		this.agentLoop = new AgentLoop(
			this.chatRepository,
			(event) => this.handleAgentEvent(event),
		);

		this.activeChatId = storedState.activeChatId;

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
					case 'nimble/submitPrompt': {
						await this.ensureChat();
						const providerSettings = await this.settingsService.getProviderConfigSettings();
						const preparedProvider = ProviderFactory.prepare(providerSettings);
						await this.agentLoop.runPrompt(
							message.chatId,
							message.prompt,
							preparedProvider,
						);
						await this.postState();
						break;
					}
					case 'nimble/cancelTurn':
						this.agentLoop.cancel(message.chatId);
						break;
					case 'nimble/updateProviderSettings': {
						const previousSettings = await this.providerSettingsPromise;
						const settings = await this.settingsService.updateProviderSettings(message.provider);
						this.providerSettingsPromise = Promise.resolve(settings);
						this.bridge.postProviderUpdated(settings);
						if (settings.provider !== previousSettings.provider) {
							this.availableModels = [];
							this.bridge.postModelsLoaded(this.availableModels);
							this.availableModels = await this.loadModels(settings);
							this.bridge.postModelsLoaded(this.availableModels);
						}
						await this.postState();
						break;
					}
					case 'nimble/loadModels': {
						const settings = await this.settingsService.getProviderConfigSettings();
						const models = await this.loadModels(settings);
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

	private handleAgentEvent(event: AgentEvent): void {
		switch (event.type) {
			case 'messagePatched':
				this.bridge.postMessagePatched(event.chatId, event.message);
				break;
			case 'turnStarted':
				this.bridge.postTurnPatched(event.chatId, event.turn);
				this.checkpointChats();
				break;
			case 'toolCallStarted':
				this.bridge.postTurnPatched(event.chatId, event.turn);
				this.checkpointChats();
				break;
			case 'toolCallArgumentsUpdated':
				this.bridge.postTurnPatched(event.chatId, event.turn);
				break;
			case 'toolCallCompleted':
				this.bridge.postTurnPatched(event.chatId, event.turn);
				this.checkpointChats();
				break;
			case 'turnFinished':
				this.bridge.postTurnPatched(event.chatId, event.turn);
				this.bridge.postTurnFinished(
					event.chatId,
					event.messageId,
					event.status,
				);
				this.checkpointChats();
				break;
			case 'turnFailed':
				void vscode.window.showErrorMessage(event.message);
				break;
		}
	}

	private checkpointChats(): void {
		void this.persistChats(this.chatRepository.listChats()).catch((error) => {
			this.bridge.postError(
				`Failed to save chats: ${error instanceof Error ? error.message : 'Unknown error'}`,
			);
		});
	}

	private async loadModels(settings: ProviderSettings): Promise<ModelInfo[]> {
		const { provider, config } = ProviderFactory.prepare(settings);
		return provider.listModels(config);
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

	private async postState(modelsOverride?: ModelInfo[]): Promise<void> {
		const provider = await this.providerSettingsPromise;
		const chats = this.chatRepository.listChats();
		const activeChatId = chats.some((chat) => chat.id === this.activeChatId)
			? this.activeChatId
			: null;
		const availableModels = modelsOverride ?? this.availableModels;
		const state: WebviewState = {
			chats,
			activeChatId,
			provider,
			providers: this.settingsService.listProviders(),
			availableModels,
			status: {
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
