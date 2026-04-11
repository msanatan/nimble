import { ChatMessageRole, type ChatThread } from '../types/chat';
import type { ProviderMessage } from '../types/provider';

export class PromptAssembler {
	public assemble(chat: ChatThread, prompt: string): ProviderMessage[] {
		const history = chat.messages
			.filter((message) => message.content.trim().length > 0)
			.flatMap<ProviderMessage>((message) => {
				switch (message.role) {
					case ChatMessageRole.SYSTEM:
					case ChatMessageRole.USER:
					case ChatMessageRole.ASSISTANT:
						return [{
							role: message.role,
							content: message.content,
						}];
					case ChatMessageRole.TOOL:
						return [];
				}
			});

		return [
			...history,
			{ role: ChatMessageRole.USER, content: prompt },
		];
	}
}
