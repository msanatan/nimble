import type { ChatThread } from '../../../../src/extension/types/chat';
import type { WebviewEvent, WebviewState } from '../../../../src/extension/types/protocol';

export const emptyState: WebviewState = {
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
		connectionState: 'unknown',
	},
};

export function reduceWebviewEvent(current: WebviewState, event: WebviewEvent): WebviewState {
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
		case 'nimble/turnPatched':
			return {
				...current,
				chats: current.chats.map((chat) =>
					chat.id === event.chatId
						? {
							...chat,
							turns: upsertTurn(chat.turns, event.turn),
						}
						: chat,
				),
			};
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

function upsertTurn(
	chatTurns: ChatThread['turns'],
	nextTurn: ChatThread['turns'][number],
) {
	const existing = chatTurns.find((turn) => turn.id === nextTurn.id);
	if (!existing) {
		return [...chatTurns, nextTurn];
	}

	return chatTurns.map((turn) => (turn.id === nextTurn.id ? nextTurn : turn));
}

function upsertMessage(
	chatMessages: ChatThread['messages'],
	nextMessage: ChatThread['messages'][number],
) {
	const existing = chatMessages.find((message) => message.id === nextMessage.id);
	if (!existing) {
		return [...chatMessages, nextMessage];
	}

	return chatMessages.map((message) => (message.id === nextMessage.id ? nextMessage : message));
}
