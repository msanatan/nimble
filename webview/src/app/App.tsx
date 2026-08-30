import { useEffect, useMemo, useRef, useState } from 'react';
import {
	CircleX,
	History,
	Plus,
	RefreshCw,
	SendHorizontal,
	Settings,
	Trash2,
} from 'lucide-react';
import { Marked, Renderer } from 'marked';
import {
	ChatMessageRole,
	ChatMessageStatus,
	DEFAULT_CHAT_TITLE,
	type ChatThread,
} from '../../../src/extension/types/chat';
import type { ModelInfo, ProviderSettings } from '../../../src/extension/types/provider';
import type { WebviewEvent, WebviewState } from '../../../src/extension/types/protocol';
import { createVsCodeApi } from '../bridge/vscode';
import '../styles/app.css';

const vscode = createVsCodeApi();

const emptyState: WebviewState = {
	chats: [],
	activeChatId: null,
	provider: {
		provider: '',
		host: '',
		model: '',
	},
	providers: [],
	availableModels: [],
	status: {
		isStreaming: false,
		connectionState: 'unknown',
	},
};

const renderer = new Renderer();
renderer.html = ({ text }) => escapeHtml(text);
renderer.link = ({ href, title, text }) => {
	const safeHref = href ?? '#';
	const titleAttribute = title ? ` title="${escapeHtml(title)}"` : '';
	return `<a href="${escapeHtml(safeHref)}"${titleAttribute}>${text}</a>`;
};

const marked = new Marked({
	gfm: true,
	breaks: true,
	renderer,
});

export function App() {
	const [state, setState] = useState<WebviewState>(emptyState);
	const [draft, setDraft] = useState('');
	const [apiKeyDraft, setApiKeyDraft] = useState('');
	const [banner, setBanner] = useState<string | null>(null);
	const [activeDrawer, setActiveDrawer] = useState<'history' | 'settings' | null>(null);
	const [isRefreshingModels, setIsRefreshingModels] = useState(false);
	const transcriptRef = useRef<HTMLDivElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	useEffect(() => {
		const dispose = vscode.onMessage((event) => {
			setState((current) => reduceEvent(current, event));
			if (event.type === 'nimble/modelsLoaded' || event.type === 'nimble/error') {
				setIsRefreshingModels(false);
			}
			if (event.type === 'nimble/chatCreated' || event.type === 'nimble/chatSelected') {
				setActiveDrawer(null);
			}
			if (event.type === 'nimble/error') {
				setBanner(event.message);
			}
		});
		vscode.post({ type: 'nimble/ready' });
		vscode.post({ type: 'nimble/loadModels' });
		return dispose;
	}, []);

	const activeChat = useMemo(
		() => state.chats.find((chat) => chat.id === state.activeChatId) ?? null,
		[state.activeChatId, state.chats],
	);
	const visibleMessages = useMemo(
		() => activeChat?.messages.filter((message) => message.role !== ChatMessageRole.SYSTEM) ?? [],
		[activeChat],
	);
	const modelOptions = useMemo(() => {
		const options = [...state.availableModels];
		if (
			state.provider.model &&
			!options.some((model) => model.id === state.provider.model)
		) {
			options.unshift({
				id: state.provider.model,
				label: state.provider.model,
			});
		}
		return options;
	}, [state.availableModels, state.provider.model]);

	const canSend = Boolean(activeChat && draft.trim() && state.provider.model.trim());

	useEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) {
			return;
		}

		const maxHeight = Math.max(140, Math.floor(window.innerHeight / 3));
		textarea.style.height = '0px';
		textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
	}, [draft]);

	useEffect(() => {
		const transcript = transcriptRef.current;
		if (!transcript) {
			return;
		}

		transcript.scrollTop = transcript.scrollHeight;
	}, [draft, state.activeChatId, visibleMessages]);

	function updateProvider(provider: ProviderSettings): void {
		vscode.post({ type: 'nimble/updateProviderSettings', provider });
	}

	function submitPrompt(): void {
		if (!activeChat || !canSend) {
			return;
		}

		setActiveDrawer(null);
		vscode.post({
			type: 'nimble/submitPrompt',
			chatId: activeChat.id,
			prompt: draft.trim(),
		});
		setDraft('');
	}

	function createChat(): void {
		setActiveDrawer(null);
		vscode.post({ type: 'nimble/createChat' });
	}

	function refreshModels(): void {
		setIsRefreshingModels(true);
		setBanner(null);
		vscode.post({ type: 'nimble/loadModels' });
	}

	return (
		<div className="shell">
			<header className="topbar">
				<div className="titleBlock">
					<h1>{activeChat?.title || DEFAULT_CHAT_TITLE}</h1>
				</div>
				<div className="topbarActions">
					<button
						className="iconButton"
						title="New Chat"
						onClick={createChat}
					>
						<Plus size={15} />
					</button>
					<button
						className={`iconButton ${activeDrawer === 'history' ? 'active' : ''}`}
						title="History"
						onClick={() =>
							setActiveDrawer((current) => (current === 'history' ? null : 'history'))
						}
					>
						<History size={15} />
					</button>
					<button
						className={`iconButton ${activeDrawer === 'settings' ? 'active' : ''}`}
						title="Settings"
						onClick={() =>
							setActiveDrawer((current) => (current === 'settings' ? null : 'settings'))
						}
					>
						<Settings size={15} />
					</button>
				</div>
			</header>

			<div className="mainArea">
				{activeDrawer ? <button className="drawerBackdrop" onClick={() => setActiveDrawer(null)} /> : null}

				{activeDrawer === 'history' ? (
					<section className="drawerPanel overlayPanel">
						<div className="sectionHeader">
							<span>History</span>
							<small>{state.chats.length}</small>
						</div>
						<div className="historyList">
							{state.chats.map((chat: ChatThread) => (
								<div
									key={chat.id}
									className={`historyItem ${chat.id === state.activeChatId ? 'active' : ''}`}
								>
									<button onClick={() => {
										vscode.post({ type: 'nimble/selectChat', chatId: chat.id });
										setActiveDrawer(null);
									}}>
										<strong>{chat.title}</strong>
										<span>{getHistoryPreview(chat) || 'No messages yet'}</span>
									</button>
									<button
										className="iconButton dangerButton"
										title="Delete chat"
										onClick={() => vscode.post({ type: 'nimble/deleteChat', chatId: chat.id })}
									>
										<Trash2 size={14} />
									</button>
								</div>
							))}
						</div>
					</section>
				) : null}

				{activeDrawer === 'settings' ? (
					<section className="drawerPanel overlayPanel">
						<div className="sectionHeader">
							<span>Settings</span>
							<button
								className="iconButton"
								title={isRefreshingModels ? 'Reloading models…' : 'Reload models'}
								onClick={refreshModels}
								disabled={isRefreshingModels}
								aria-label={isRefreshingModels ? 'Reloading models' : 'Reload models'}
								aria-busy={isRefreshingModels}
							>
								<RefreshCw className={isRefreshingModels ? 'spin' : undefined} size={14} />
							</button>
						</div>
						<div className="settingsFields">
							<label>
								<span>Provider</span>
								<select
									value={state.provider.provider}
									onChange={(event) =>
										updateProvider({
											...state.provider,
											provider: event.target.value,
											host: '',
											model: '',
										})
									}
								>
									{state.providers.map((provider) => (
										<option key={provider.id} value={provider.id}>
											{provider.label}
										</option>
									))}
								</select>
							</label>
							<label>
								<span>Host</span>
								<input
									value={state.provider.host}
									onChange={(event) =>
										updateProvider({ ...state.provider, host: event.target.value })
									}
									placeholder="Provider host"
								/>
							</label>
							<label>
								<span>Model</span>
								{modelOptions.length > 0 ? (
									<select
										value={state.provider.model}
										onChange={(event) =>
											updateProvider({ ...state.provider, model: event.target.value })
										}
									>
										<option value="" disabled>
											Select a model
										</option>
										{modelOptions.map((model: ModelInfo) => (
											<option key={model.id} value={model.id}>
												{model.label}
											</option>
										))}
									</select>
								) : (
									<input
										value={state.provider.model}
									onChange={(event) =>
										updateProvider({ ...state.provider, model: event.target.value })
									}
									placeholder="Model ID"
									/>
								)}
							</label>
							<label>
								<span>API Key</span>
								<input
									type="password"
									value={apiKeyDraft}
									onChange={(event) => setApiKeyDraft(event.target.value)}
									onBlur={() => {
										if (!apiKeyDraft.trim()) {
											return;
										}
										updateProvider({ ...state.provider, apiKey: apiKeyDraft });
										setApiKeyDraft('');
									}}
									placeholder={state.provider.hasApiKey ? 'Stored in VS Code secrets' : 'Optional'}
								/>
							</label>
							{state.provider.hasApiKey ? (
								<button
									className="dangerTextButton"
									onClick={() => updateProvider({ ...state.provider, apiKey: '' })}
								>
									Clear API Key
								</button>
							) : null}
						</div>
					</section>
				) : null}

				<main className="chatPanel">
					<div ref={transcriptRef} className="transcript">
						{visibleMessages.length ? (
							visibleMessages.map((message) => (
								<article key={message.id} className={`bubble ${message.role}`}>
									<header>
										<span>{getMessageRoleLabel(message.role)}</span>
										<small>{message.status}</small>
									</header>
									<div
										className="markdownBody"
										dangerouslySetInnerHTML={{
											__html: renderMarkdown(
												message.content
													|| (message.status === ChatMessageStatus.PENDING
														? 'Thinking…'
														: ''),
											),
										}}
									/>
								</article>
							))
						) : (
							<div className="emptyState">
								<strong>Start a conversation</strong>
								<p>Ask Nimble to inspect code, explain a bug, or draft an edit.</p>
							</div>
						)}
					</div>

					{banner ? <div className="banner">{banner}</div> : null}
				</main>
			</div>

			<div className="composer">
				<textarea
					ref={textareaRef}
					value={draft}
					onFocus={() => setActiveDrawer(null)}
					onChange={(event) => {
						setActiveDrawer(null);
						setDraft(event.target.value);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter' && !event.shiftKey) {
							event.preventDefault();
							if (state.status.isStreaming && activeChat) {
								vscode.post({ type: 'nimble/cancelTurn', chatId: activeChat.id });
								return;
							}
							submitPrompt();
						}
					}}
					placeholder="Message Nimble"
					rows={4}
				/>
				<div className="composerFooter">
					<div className="composerMeta">
						<span>{state.provider.model || 'No model selected'}</span>
					</div>
					<div className="composerActions">
						<button
							className={state.status.isStreaming ? 'stopButton iconTextButton' : 'primaryButton iconTextButton'}
							onClick={() => {
								if (state.status.isStreaming) {
									if (activeChat) {
										vscode.post({ type: 'nimble/cancelTurn', chatId: activeChat.id });
									}
									return;
								}
								submitPrompt();
							}}
							disabled={state.status.isStreaming ? !activeChat : !canSend}
						>
							{state.status.isStreaming ? <CircleX size={14} /> : <SendHorizontal size={14} />}
							<span>{state.status.isStreaming ? 'Stop' : 'Send'}</span>
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}

function reduceEvent(current: WebviewState, event: WebviewEvent): WebviewState {
	switch (event.type) {
		case 'nimble/state':
			return event.state;
		case 'nimble/chatCreated':
			return {
				...current,
				chats: [event.chat, ...current.chats.filter((chat) => chat.id !== event.chat.id)],
				activeChatId: event.activeChatId,
			};
		case 'nimble/chatDeleted':
			return {
				...current,
				chats: current.chats.filter((chat) => chat.id !== event.chatId),
				activeChatId: event.activeChatId,
			};
		case 'nimble/chatSelected':
			return {
				...current,
				activeChatId: event.chatId,
			};
		case 'nimble/messagePatched':
			return {
				...current,
				chats: current.chats.map((chat) =>
					chat.id === event.chatId
						? {
							...chat,
							messages: upsertMessage(chat.messages, event.message),
						}
						: chat,
				),
			};
		case 'nimble/streamDelta':
		case 'nimble/turnFinished':
			return current;
		case 'nimble/modelsLoaded':
			return {
				...current,
				availableModels: event.models,
			};
		case 'nimble/providerUpdated':
			return {
				...current,
				provider: event.provider,
			};
		case 'nimble/error':
			return {
				...current,
				status: {
					...current.status,
					connectionState: 'error',
					errorMessage: event.message,
				},
			};
	}
}

function upsertMessage(chatMessages: ChatThread['messages'], nextMessage: ChatThread['messages'][number]) {
	const existing = chatMessages.find((message) => message.id === nextMessage.id);
	if (!existing) {
		return [...chatMessages, nextMessage];
	}

	return chatMessages.map((message) => (message.id === nextMessage.id ? nextMessage : message));
}

function renderMarkdown(source: string): string {
	return marked.parse(source) as string;
}

function getMessageRoleLabel(role: ChatMessageRole): string {
	switch (role) {
		case ChatMessageRole.USER:
			return 'You';
		case ChatMessageRole.ASSISTANT:
			return 'Nimble';
		case ChatMessageRole.SYSTEM:
			return 'System';
		case ChatMessageRole.TOOL:
			return 'Tool';
	}
}

function getHistoryPreview(chat: ChatThread): string {
	const previewMessage = [...chat.messages]
		.reverse()
		.find((message) => message.role !== ChatMessageRole.SYSTEM);
	return previewMessage?.content.slice(0, 72) ?? '';
}

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}
