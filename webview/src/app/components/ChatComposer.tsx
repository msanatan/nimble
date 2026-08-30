import { useEffect, useRef, useState } from 'react';
import { CircleX, SendHorizontal } from 'lucide-react';

interface ChatComposerProps {
	modelLabel: string;
	isStreaming: boolean;
	canSubmit: boolean;
	canCancel: boolean;
	onSubmit: (prompt: string) => void;
	onCancel: () => void;
	onInteraction: () => void;
}

export function ChatComposer({
	modelLabel,
	isStreaming,
	canSubmit,
	canCancel,
	onSubmit,
	onCancel,
	onInteraction,
}: ChatComposerProps) {
	const [draft, setDraft] = useState('');
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const canSend = Boolean(canSubmit && draft.trim());

	useEffect(() => {
		const textarea = textareaRef.current;
		if (!textarea) {
			return;
		}

		const maxHeight = Math.max(140, Math.floor(window.innerHeight / 3));
		textarea.style.height = '0px';
		textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
	}, [draft]);

	function submitPrompt(): void {
		if (!canSend) {
			return;
		}

		onInteraction();
		onSubmit(draft.trim());
		setDraft('');
	}

	return (
		<div className="composer">
			<textarea
				ref={textareaRef}
				value={draft}
				onFocus={onInteraction}
				onChange={(event) => {
					onInteraction();
					setDraft(event.target.value);
				}}
				onKeyDown={(event) => {
					if (event.key === 'Enter' && !event.shiftKey) {
						event.preventDefault();
						if (isStreaming) {
							onCancel();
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
					<span>{modelLabel || 'No model selected'}</span>
				</div>
				<div className="composerActions">
					<button
						className={isStreaming ? 'stopButton iconTextButton' : 'primaryButton iconTextButton'}
						onClick={isStreaming ? onCancel : submitPrompt}
						disabled={isStreaming ? !canCancel : !canSend}
					>
						{isStreaming ? <CircleX size={14} /> : <SendHorizontal size={14} />}
						<span>{isStreaming ? 'Stop' : 'Send'}</span>
					</button>
				</div>
			</div>
		</div>
	);
}
