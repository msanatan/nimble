import { useState } from 'react';
import { Marked, Renderer } from 'marked';
import {
	ChatMessageRole,
	ChatMessageStatus,
	type ChatMessage,
	type ToolCallRecord,
	type TurnRecord,
} from '../../../../src/extension/types/chat';

interface ChatMessageBubbleProps {
	message: ChatMessage;
	turn?: TurnRecord;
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

export function ChatMessageBubble({ message, turn }: ChatMessageBubbleProps) {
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

			{turn?.toolCalls.map((toolCall) => (
				<ToolCallBlock key={toolCall.callId} toolCall={toolCall} />
			))}
		</article>
	);
}

function ToolCallBlock({ toolCall }: { toolCall: ToolCallRecord }) {
	const request = toolCall.arguments ?? toolCall.rawContent;
	const outcome = toolCall.error ?? toolCall.result;
	return (
		<section className="toolCallBlock">
			<div className="toolCallHeader">
				<strong>{toolCall.toolName ?? 'Tool call'}</strong>
				<span>{toolCall.status}</span>
			</div>
			{request !== undefined ? (
				<pre>{formatToolValue(request)}</pre>
			) : null}
			{outcome !== undefined ? (
				<div className={toolCall.error ? 'toolCallOutcome error' : 'toolCallOutcome'}>
					<div>{toolCall.error ? 'Error' : 'Result'}</div>
					<pre>{formatToolValue(outcome)}</pre>
				</div>
			) : null}
		</section>
	);
}

function formatToolValue(value: unknown): string {
	return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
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
