import type { WebviewEvent, WebviewRequest } from '../../../src/extension/types/protocol';

export interface VsCodeApi {
	post(message: WebviewRequest): void;
	onMessage(listener: (event: WebviewEvent) => void): () => void;
}

export function createVsCodeApi(): VsCodeApi {
	const vscode = acquireVsCodeApi();

	return {
		post(message) {
			vscode.postMessage(message);
		},
		onMessage(listener) {
			const handler = (event: MessageEvent<WebviewEvent>) => listener(event.data);
			window.addEventListener('message', handler);
			return () => window.removeEventListener('message', handler);
		},
	};
}
