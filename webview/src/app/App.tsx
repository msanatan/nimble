import { useEffect, useMemo, useState } from 'react';
import {
	ChatMessageRole,
	ChatMessageStatus,
	DEFAULT_CHAT_TITLE,
	TurnStatus,
	type ToolApprovalDecision,
} from '../../../src/extension/types/chat';
import type { ProviderSettings } from '../../../src/extension/types/provider';
import type { WebviewState } from '../../../src/extension/types/protocol';
import { createVsCodeApi } from '../bridge/vscode';
import { ChatArea } from './components/ChatArea';
import { ChatComposer } from './components/ChatComposer';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TopBar } from './components/TopBar';
import { emptyState, reduceWebviewEvent } from './state/webviewState';
import '../styles/app.css';

const vscode = createVsCodeApi();

type DrawerName = 'history' | 'settings';

export function App() {
	const [state, setState] = useState<WebviewState>(emptyState);
	const [banner, setBanner] = useState<string | null>(null);
	const [activeDrawer, setActiveDrawer] = useState<DrawerName | null>(null);
	const [isRefreshingModels, setIsRefreshingModels] = useState(false);

	useEffect(() => {
		const dispose = vscode.onMessage((event) => {
			setState((current) => reduceWebviewEvent(current, event));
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
	const isTurnActive = useMemo(
		() => Boolean(
			activeChat?.turns.some(
				(turn) =>
					turn.status === TurnStatus.PENDING || turn.status === TurnStatus.AWAITING_TOOL,
			) || activeChat?.messages.some(
				(message) => message.status === ChatMessageStatus.PENDING,
			),
		),
		[activeChat],
	);

	function updateProvider(provider: ProviderSettings): void {
		vscode.post({ type: 'nimble/updateProviderSettings', provider });
	}

	function submitPrompt(prompt: string): void {
		if (!activeChat || !state.provider.model.trim() || isTurnActive) {
			return;
		}

		setActiveDrawer(null);
		vscode.post({
			type: 'nimble/submitPrompt',
			chatId: activeChat.id,
			prompt,
		});
	}

	function cancelTurn(): void {
		if (activeChat) {
			vscode.post({ type: 'nimble/cancelTurn', chatId: activeChat.id });
		}
	}

	function resolveToolApproval(
		turnId: string,
		callId: string,
		decision: ToolApprovalDecision,
	): void {
		if (!activeChat) {
			return;
		}
		vscode.post({
			type: 'nimble/resolveToolApproval',
			chatId: activeChat.id,
			turnId,
			callId,
			decision,
		});
	}

	function createChat(): void {
		setActiveDrawer(null);
		vscode.post({ type: 'nimble/createChat' });
	}

	function selectChat(chatId: string): void {
		setActiveDrawer(null);
		vscode.post({ type: 'nimble/selectChat', chatId });
	}

	function refreshModels(): void {
		setIsRefreshingModels(true);
		setBanner(null);
		vscode.post({ type: 'nimble/loadModels' });
	}

	function toggleDrawer(drawer: DrawerName): void {
		setActiveDrawer((current) => (current === drawer ? null : drawer));
	}

	return (
		<div className="shell">
			<TopBar
				title={activeChat?.title || DEFAULT_CHAT_TITLE}
				activeDrawer={activeDrawer}
				onCreateChat={createChat}
				onToggleDrawer={toggleDrawer}
			/>

			<div className="mainArea">
				{activeDrawer ? (
					<button className="drawerBackdrop" onClick={() => setActiveDrawer(null)} />
				) : null}

				{activeDrawer === 'history' ? (
					<HistoryDrawer
						chats={state.chats}
						activeChatId={state.activeChatId}
						onSelectChat={selectChat}
						onDeleteChat={(chatId) =>
							vscode.post({ type: 'nimble/deleteChat', chatId })
						}
					/>
				) : null}

				{activeDrawer === 'settings' ? (
					<SettingsDrawer
						provider={state.provider}
						providers={state.providers}
						availableModels={state.availableModels}
						isRefreshingModels={isRefreshingModels}
						onUpdateProvider={updateProvider}
						onRefreshModels={refreshModels}
					/>
				) : null}

				<ChatArea
					chatId={activeChat?.id ?? null}
					messages={visibleMessages}
					turns={activeChat?.turns ?? []}
					onResolveToolApproval={resolveToolApproval}
					banner={banner}
				/>
			</div>

			<ChatComposer
				modelLabel={state.provider.model}
				isStreaming={isTurnActive}
				canSubmit={Boolean(activeChat && state.provider.model.trim())}
				canCancel={Boolean(activeChat)}
				onSubmit={submitPrompt}
				onCancel={cancelTurn}
				onInteraction={() => setActiveDrawer(null)}
			/>
		</div>
	);
}
