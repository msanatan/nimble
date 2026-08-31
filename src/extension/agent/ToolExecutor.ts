import type { ChatRepository } from '../storage/ChatRepository';
import {
	ToolCallStatus,
	type ToolApprovalDecision,
	type ToolCallRecord,
	type TurnRecord,
} from '../types/chat';
import type { JsonValue } from '../types/provider';
import {
	DefaultToolApprovalPolicy,
	type ToolApprovalPolicy,
} from '../tools/ToolApprovalPolicy';
import type { ToolRegistry } from '../tools/ToolRegistry';
import { abortError, asErrorMessage } from './AgentErrors';
import type { AgentEventSink } from './AgentEvent';

interface PendingApproval {
	resolve: (decision: ToolApprovalDecision) => void;
}

export class ToolExecutor {
	private readonly pendingApprovals = new Map<string, PendingApproval>();

	public constructor(
		private readonly chatRepository: ChatRepository,
		private readonly toolRegistry: ToolRegistry,
		private readonly emit: AgentEventSink,
		private readonly approvalPolicy: ToolApprovalPolicy = new DefaultToolApprovalPolicy(),
	) {}

	public resolveApproval(
		chatId: string,
		turnId: string,
		callId: string,
		decision: ToolApprovalDecision,
	): boolean {
		const pending = this.pendingApprovals.get(approvalKey(chatId, turnId, callId));
		if (!pending) {
			return false;
		}
		pending.resolve(decision);
		return true;
	}

	public cancelActiveCalls(chatId: string, turn: TurnRecord, message: string): void {
		for (const toolCall of turn.toolCalls.filter(isActiveToolCall)) {
			const cancelled = this.chatRepository.updateToolCall(
				chatId,
				turn.id,
				toolCall.callId,
				{
					status: ToolCallStatus.CANCELLED,
					completedAt: new Date().toISOString(),
					error: message,
				},
			);
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: cancelled });
		}
	}

	public async execute(
		chatId: string,
		turn: TurnRecord,
		toolCall: ToolCallRecord,
		signal: AbortSignal,
	): Promise<void> {
		const resolved = toolCall.toolName
			? this.toolRegistry.resolve(toolCall.toolName)
			: undefined;
		if (!resolved) {
			const updated = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.ERROR,
				completedAt: new Date().toISOString(),
				error: `Tool is not registered: ${toolCall.toolName ?? 'unknown'}`,
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: updated });
			return;
		}

		const classification = resolved.definition.approvalClassification;
		this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			approvalClassification: classification,
		});
		let decision: ToolApprovalDecision = 'approved';
		if (this.approvalPolicy.requiresApproval(classification, resolved.source)) {
			const approval = this.waitForApproval(chatId, turn.id, toolCall.callId, signal);
			const awaiting = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.AWAITING_APPROVAL,
			});
			this.emit({ type: 'toolApprovalRequested', chatId, turn, toolCall: awaiting });
			decision = await approval;
		}

		if (decision === 'denied') {
			const denied = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				approvalDecision: decision,
				status: ToolCallStatus.DENIED,
				completedAt: new Date().toISOString(),
				error: 'Tool call denied by the user.',
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: denied });
			return;
		}

		this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			approvalDecision: decision,
			status: ToolCallStatus.APPROVED,
		});
		const running = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
			status: ToolCallStatus.RUNNING,
			startedAt: new Date().toISOString(),
		});
		this.emit({ type: 'toolExecutionStarted', chatId, turn, toolCall: running });
		try {
			const result = await resolved.definition.execute(toolCall.arguments ?? {}, {
				chatId,
				turnId: turn.id,
				callId: toolCall.callId,
				signal,
			});
			if (!isJsonValue(result)) {
				throw new Error('Tool returned a value that is not JSON serializable.');
			}
			const completed = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.COMPLETED,
				completedAt: new Date().toISOString(),
				result,
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: completed });
		} catch (error) {
			if (signal.aborted) {
				throw abortError(signal);
			}
			const failed = this.chatRepository.updateToolCall(chatId, turn.id, toolCall.callId, {
				status: ToolCallStatus.ERROR,
				completedAt: new Date().toISOString(),
				error: asErrorMessage(error),
			});
			this.emit({ type: 'toolExecutionFinished', chatId, turn, toolCall: failed });
		}
	}

	private waitForApproval(
		chatId: string,
		turnId: string,
		callId: string,
		signal: AbortSignal,
	): Promise<ToolApprovalDecision> {
		if (signal.aborted) {
			return Promise.reject(abortError(signal));
		}
		const key = approvalKey(chatId, turnId, callId);
		return new Promise<ToolApprovalDecision>((resolve, reject) => {
			const cleanup = (): void => {
				this.pendingApprovals.delete(key);
				signal.removeEventListener('abort', onAbort);
			};
			const onAbort = (): void => {
				cleanup();
				reject(abortError(signal));
			};
			this.pendingApprovals.set(key, {
				resolve: (decision) => {
					cleanup();
					resolve(decision);
				},
			});
			signal.addEventListener('abort', onAbort, { once: true });
		});
	}
}

function approvalKey(chatId: string, turnId: string, callId: string): string {
	return `${chatId}:${turnId}:${callId}`;
}

function isJsonValue(value: unknown, seen = new WeakSet<object>()): value is JsonValue {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') {
		return true;
	}
	if (typeof value === 'number') {
		return Number.isFinite(value);
	}
	if (Array.isArray(value)) {
		if (seen.has(value)) {
			return false;
		}
		seen.add(value);
		const isValid = value.every((entry) => isJsonValue(entry, seen));
		seen.delete(value);
		return isValid;
	}
	if (typeof value === 'object') {
		if (
			seen.has(value) ||
			(Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
		) {
			return false;
		}
		seen.add(value);
		const isValid = Object.values(value).every((entry) => isJsonValue(entry, seen));
		seen.delete(value);
		return isValid;
	}
	return false;
}

function isActiveToolCall(toolCall: ToolCallRecord): boolean {
	return toolCall.status === ToolCallStatus.GENERATING
		|| toolCall.status === ToolCallStatus.READY
		|| toolCall.status === ToolCallStatus.AWAITING_APPROVAL
		|| toolCall.status === ToolCallStatus.APPROVED
		|| toolCall.status === ToolCallStatus.RUNNING;
}
