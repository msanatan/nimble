import type { ToolApprovalClassification } from '../types/chat';
import type {
	JsonObject,
	JsonValue,
	ProviderToolDefinition,
} from '../types/provider';

export type ToolSource = 'builtIn' | 'extension' | 'user' | 'workspace';

export interface ToolExecutionContext {
	chatId: string;
	turnId: string;
	callId: string;
	signal: AbortSignal;
}

export interface ToolDefinition {
	name: string;
	version: string;
	description: string;
	inputSchema: JsonObject;
	outputSchema?: JsonObject;
	approvalClassification: ToolApprovalClassification;
	capabilityRequirements?: string[];
	execute(
		arguments_: JsonObject,
		context: ToolExecutionContext,
	): JsonValue | Promise<JsonValue>;
}

export interface ToolRegistration {
	source: ToolSource;
	definition: ToolDefinition;
}

export interface ResolvedTool extends ToolRegistration {
	shadowed: ToolRegistration[];
}

const SOURCE_PRECEDENCE: Record<ToolSource, number> = {
	builtIn: 0,
	extension: 1,
	user: 2,
	workspace: 3,
};

export class ToolRegistry {
	private readonly registrations = new Map<string, ToolRegistration[]>();

	public register(source: ToolSource, definition: ToolDefinition): ResolvedTool {
		const registrations = this.registrations.get(definition.name) ?? [];
		registrations.push({ source, definition });
		this.registrations.set(definition.name, registrations);
		return this.resolveRequired(definition.name);
	}

	public resolve(name: string): ResolvedTool | undefined {
		const registrations = this.registrations.get(name);
		if (!registrations?.length) {
			return undefined;
		}

		const ordered = registrations
			.map((registration, index) => ({ registration, index }))
			.sort((left, right) =>
				SOURCE_PRECEDENCE[right.registration.source]
					- SOURCE_PRECEDENCE[left.registration.source]
				|| right.index - left.index,
			)
			.map(({ registration }) => registration);
		return {
			...ordered[0],
			shadowed: ordered.slice(1),
		};
	}

	public list(): ResolvedTool[] {
		return [...this.registrations.keys()]
			.sort((left, right) => left.localeCompare(right))
			.map((name) => this.resolveRequired(name));
	}

	public listProviderDefinitions(): ProviderToolDefinition[] {
		return this.list().map(({ definition }) => ({
			name: definition.name,
			description: definition.description,
			inputSchema: definition.inputSchema,
		}));
	}

	private resolveRequired(name: string): ResolvedTool {
		const resolved = this.resolve(name);
		if (!resolved) {
			throw new Error(`Tool not found: ${name}`);
		}
		return resolved;
	}
}
