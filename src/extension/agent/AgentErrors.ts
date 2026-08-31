export function abortError(signal: AbortSignal): Error {
	return signal.reason instanceof Error
		? signal.reason
		: new DOMException('Generation cancelled.', 'AbortError');
}

export function asErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : 'Unknown error';
}
