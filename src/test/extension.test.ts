import * as assert from 'assert';
import { parseWebviewRequest } from '../extension/types/protocol';

suite('Protocol Tests', () => {
	test('accepts a valid submit prompt message', () => {
		const message = parseWebviewRequest({
			type: 'nimble/submitPrompt',
			chatId: 'chat-1',
			prompt: 'hello',
		});

		assert.deepStrictEqual(message, {
			type: 'nimble/submitPrompt',
			chatId: 'chat-1',
			prompt: 'hello',
		});
	});

	test('rejects malformed messages', () => {
		const message = parseWebviewRequest({
			type: 'nimble/updateProviderSettings',
			provider: {
				host: 1,
				model: 'qwen3:8b',
			},
		});

		assert.strictEqual(message, null);
	});
});
