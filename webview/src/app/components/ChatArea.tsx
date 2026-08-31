import { useEffect, useRef, useState } from 'react';
import { ArrowDown } from 'lucide-react';
import {
	ChatMessageRole,
	type ChatMessage,
	type ToolApprovalDecision,
	type TurnRecord,
} from '../../../../src/extension/types/chat';
import { ChatMessageBubble } from './ChatMessageBubble';

interface ChatAreaProps {
	chatId: string | null;
	messages: ChatMessage[];
	turns: TurnRecord[];
	onResolveToolApproval(
		turnId: string,
		callId: string,
		decision: ToolApprovalDecision,
	): void;
	banner: string | null;
}

const BOTTOM_THRESHOLD = 32;

export function ChatArea({
	chatId,
	messages,
	turns,
	onResolveToolApproval,
	banner,
}: ChatAreaProps) {
	const transcriptRef = useRef<HTMLDivElement | null>(null);
	const followOutputRef = useRef(true);
	const latestUserMessageIdRef = useRef<string | null>(null);
	const [isFollowingOutput, setIsFollowingOutput] = useState(true);

	function setFollowOutput(shouldFollow: boolean): void {
		followOutputRef.current = shouldFollow;
		setIsFollowingOutput(shouldFollow);
	}

	function jumpToLatest(): void {
		setFollowOutput(true);
		scrollToBottom(transcriptRef.current);
	}

	useEffect(() => {
		setFollowOutput(true);
		scrollToBottom(transcriptRef.current);
	}, [chatId]);

	useEffect(() => {
		const latestUserMessageId = [...messages]
			.reverse()
			.find((message) => message.role === ChatMessageRole.USER)?.id ?? null;
		if (latestUserMessageId !== latestUserMessageIdRef.current) {
			latestUserMessageIdRef.current = latestUserMessageId;
			setFollowOutput(true);
		}
		if (followOutputRef.current) {
			scrollToBottom(transcriptRef.current);
		}
	}, [messages, turns]);

	useEffect(() => {
		const transcript = transcriptRef.current;
		if (!transcript) {
			return;
		}

		const resizeObserver = new ResizeObserver(() => {
			if (followOutputRef.current) {
				scrollToBottom(transcript);
			}
		});
		resizeObserver.observe(transcript);
		return () => resizeObserver.disconnect();
	}, []);

	return (
		<main className="chatPanel">
			<div
				ref={transcriptRef}
				className="transcript"
				onScroll={(event) => {
					const transcript = event.currentTarget;
					const distanceFromBottom =
						transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight;
					setFollowOutput(distanceFromBottom <= BOTTOM_THRESHOLD);
				}}
			>
				{messages.length ? (
					messages.map((message) => (
						<ChatMessageBubble
							key={message.id}
							message={message}
							turn={message.turnId
								? turns.find((entry) => entry.id === message.turnId)
								: undefined}
							onResolveToolApproval={onResolveToolApproval}
						/>
					))
				) : (
					<div className="emptyState">
						<strong>Start a conversation</strong>
						<p>Ask Nimble to inspect code, explain a bug, or draft an edit.</p>
					</div>
				)}
			</div>
			{!isFollowingOutput ? (
				<button className="jumpToLatestButton" onClick={jumpToLatest}>
					<ArrowDown size={14} />
					<span>Jump to latest</span>
				</button>
			) : null}

			{banner ? <div className="banner">{banner}</div> : null}
		</main>
	);
}

function scrollToBottom(transcript: HTMLDivElement | null): void {
	if (transcript) {
		transcript.scrollTop = transcript.scrollHeight;
	}
}
