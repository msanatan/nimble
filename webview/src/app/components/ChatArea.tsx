import { useEffect, useRef } from 'react';
import type { ChatMessage } from '../../../../src/extension/types/chat';
import { ChatMessageBubble } from './ChatMessageBubble';

interface ChatAreaProps {
	messages: ChatMessage[];
	banner: string | null;
}

export function ChatArea({ messages, banner }: ChatAreaProps) {
	const transcriptRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		scrollToBottom(transcriptRef.current);
	}, [messages]);

	useEffect(() => {
		const transcript = transcriptRef.current;
		if (!transcript) {
			return;
		}

		const resizeObserver = new ResizeObserver(() => scrollToBottom(transcript));
		resizeObserver.observe(transcript);
		return () => resizeObserver.disconnect();
	}, []);

	return (
		<main className="chatPanel">
			<div ref={transcriptRef} className="transcript">
				{messages.length ? (
					messages.map((message) => (
						<ChatMessageBubble key={message.id} message={message} />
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
	);
}

function scrollToBottom(transcript: HTMLDivElement | null): void {
	if (transcript) {
		transcript.scrollTop = transcript.scrollHeight;
	}
}
