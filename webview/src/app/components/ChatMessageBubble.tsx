import { useState } from 'react';
import { Marked, Renderer } from 'marked';
import {
	ChatMessageRole,
	ChatMessageStatus,
	type ChatMessage,
} from '../../../../src/extension/types/chat';

interface ChatMessageBubbleProps {
	message: ChatMessage;
}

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

export function ChatMessageBubble({ message }: ChatMessageBubbleProps) {
	const hasReasoning = Boolean(message.reasoning?.trim());
	const hasContent = Boolean(message.content.trim());

	return (
		<article className={`bubble ${message.role}`}>
			<header>
				<span>{getMessageRoleLabel(message.role)}</span>
				<small>{message.status}</small>
			</header>
			{hasReasoning ? (
				<ReasoningBlock
					reasoning={message.reasoning ?? ''}
					isStreaming={message.status === ChatMessageStatus.PENDING}
				/>
			) : null}

			{hasContent ? (
				<section className={hasReasoning ? 'responseBlock' : undefined}>
					{hasReasoning ? <div className="messageSectionLabel">Response</div> : null}
					<div
						className="markdownBody"
						dangerouslySetInnerHTML={{
							__html: renderMarkdown(message.content),
						}}
					/>
				</section>
			) : !hasReasoning && message.status === ChatMessageStatus.PENDING ? (
				<div className="generationPlaceholder">Generating…</div>
			) : null}
		</article>
	);
}

function ReasoningBlock({ reasoning, isStreaming }: { reasoning: string; isStreaming: boolean }) {
	const [isOpen, setIsOpen] = useState(isStreaming);

	return (
		<details
			className="reasoningBlock"
			open={isOpen}
			onToggle={(event) => setIsOpen(event.currentTarget.open)}
		>
			<summary>Thinking</summary>
			<div
				className="markdownBody"
				dangerouslySetInnerHTML={{ __html: renderMarkdown(reasoning) }}
			/>
		</details>
	);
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

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}
