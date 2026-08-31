import {
	ChatMessageRole,
	ToolCallStatus,
	type ChatThread,
	type ToolCallRecord,
} from '../types/chat';
import type { ProviderMessage } from '../types/provider';

export class PromptAssembler {
	public assemble(chat: ChatThread): ProviderMessage[] {
		const turnsById = new Map(chat.turns.map((turn) => [turn.id, turn]));
		return chat.messages.flatMap<ProviderMessage>((message) => {
				switch (message.role) {
					case ChatMessageRole.SYSTEM:
					case ChatMessageRole.USER:
						return message.content.trim().length > 0
							? [{ role: message.role, content: message.content }]
							: [];
					case ChatMessageRole.ASSISTANT: {
						const turn = message.turnId ? turnsById.get(message.turnId) : undefined;
						const messageToolCalls = turn?.toolCalls.filter(
							(toolCall) => toolCall.messageId === message.id,
						);
						const toolCalls = messageToolCalls?.flatMap((toolCall) =>
							toolCall.toolName && toolCall.arguments
								? [{
									callId: toolCall.callId,
									toolName: toolCall.toolName,
									arguments: toolCall.arguments,
								}]
								: [],
						);
						if (message.content.trim().length === 0 && !toolCalls?.length) {
							return [];
						}

						return [{
							role: 'assistant',
							content: message.content,
							toolCalls,
						}, ...(messageToolCalls?.flatMap(toolResultMessage) ?? [])];
					}
				}
			});
	}
}

function toolResultMessage(toolCall: ToolCallRecord): ProviderMessage[] {
	if (!toolCall.toolName) {
		return [];
	}

	let content: string | undefined;
	if (toolCall.status === ToolCallStatus.COMPLETED && toolCall.result !== undefined) {
		content = typeof toolCall.result === 'string'
			? toolCall.result
			: JSON.stringify(toolCall.result);
	} else if (toolCall.status === ToolCallStatus.DENIED) {
		content = toolCall.error ?? 'Tool call denied.';
	} else if (toolCall.status === ToolCallStatus.ERROR) {
		content = toolCall.error ?? 'Tool call failed.';
	} else if (toolCall.status === ToolCallStatus.CANCELLED) {
		content = toolCall.error ?? 'Tool call cancelled.';
	}

	return content === undefined ? [] : [{
		role: 'tool',
		content,
		callId: toolCall.callId,
		toolName: toolCall.toolName,
	}];
}
