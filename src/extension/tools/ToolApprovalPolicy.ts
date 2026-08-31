import type { ToolApprovalClassification } from '../types/chat';
import type { ToolSource } from './ToolRegistry';

export interface ToolApprovalPolicy {
	requiresApproval(
		classification: ToolApprovalClassification,
		source: ToolSource,
	): boolean;
}

export class DefaultToolApprovalPolicy implements ToolApprovalPolicy {
	public requiresApproval(
		classification: ToolApprovalClassification,
		source: ToolSource,
	): boolean {
		if (source !== 'builtIn') {
			return true;
		}
		return classification !== 'none' && classification !== 'read';
	}
}
