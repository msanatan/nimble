import type { ProviderUsage } from '../types/provider';

export function mergeProviderUsage(
	current: ProviderUsage | undefined,
	next: ProviderUsage | undefined,
): ProviderUsage | undefined {
	if (!current) {
		return next;
	}
	if (!next) {
		return current;
	}
	const inputTokens = addDefined(current.inputTokens, next.inputTokens);
	const outputTokens = addDefined(current.outputTokens, next.outputTokens);
	const cachedInputTokens = addDefined(current.cachedInputTokens, next.cachedInputTokens);
	const totalTokens = addDefined(current.totalTokens, next.totalTokens);
	return {
		...(inputTokens === undefined ? {} : { inputTokens }),
		...(outputTokens === undefined ? {} : { outputTokens }),
		...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
		...(totalTokens === undefined ? {} : { totalTokens }),
		source: current.source === 'provider' && next.source === 'provider'
			? 'provider'
			: 'estimated',
	};
}

function addDefined(left: number | undefined, right: number | undefined): number | undefined {
	return left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);
}
