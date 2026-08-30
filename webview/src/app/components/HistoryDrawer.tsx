import { Trash2 } from 'lucide-react';
import { ChatMessageRole, type ChatThread } from '../../../../src/extension/types/chat';

interface HistoryDrawerProps {
	chats: ChatThread[];
	activeChatId: string | null;
	onSelectChat: (chatId: string) => void;
	onDeleteChat: (chatId: string) => void;
}

export function HistoryDrawer({
	chats,
	activeChatId,
	onSelectChat,
	onDeleteChat,
}: HistoryDrawerProps) {
	return (
		<section className="drawerPanel overlayPanel">
			<div className="sectionHeader">
				<span>History</span>
				<small>{chats.length}</small>
			</div>
			<div className="historyList">
				{chats.map((chat) => (
					<div
						key={chat.id}
						className={`historyItem ${chat.id === activeChatId ? 'active' : ''}`}
					>
						<button onClick={() => onSelectChat(chat.id)}>
							<strong>{chat.title}</strong>
							<span>{getHistoryPreview(chat) || 'No messages yet'}</span>
						</button>
						<button
							className="iconButton dangerButton"
							title="Delete chat"
							onClick={() => onDeleteChat(chat.id)}
						>
							<Trash2 size={14} />
						</button>
					</div>
				))}
			</div>
		</section>
	);
}

function getHistoryPreview(chat: ChatThread): string {
	const previewMessage = [...chat.messages]
		.reverse()
		.find((message) => message.role !== ChatMessageRole.SYSTEM);
	return previewMessage?.content.slice(0, 72) ?? '';
}
