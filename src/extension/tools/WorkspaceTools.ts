import { exec } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { JsonObject, JsonValue } from '../types/provider';
import type { ToolDefinition } from './ToolRegistry';

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();
const MAX_SEARCH_RESULTS = 200;

export function createWorkspaceTools(workspaceRoot: vscode.Uri): ToolDefinition[] {
	return [
		{
			name: 'readFiles',
			version: '1',
			description: 'Read one or more UTF-8 text files from the current workspace.',
			inputSchema: objectSchema({
				paths: { type: 'array', items: { type: 'string' } },
			}, ['paths']),
			approvalClassification: 'read',
			async execute(arguments_) {
				const paths = requireStringArray(arguments_, 'paths');
				const files = await Promise.all(paths.map(async (relativePath) => ({
					path: relativePath,
					content: textDecoder.decode(
						await vscode.workspace.fs.readFile(
							await resolveWorkspaceUri(workspaceRoot, relativePath),
						),
					),
				})));
				return { files };
			},
		},
		{
			name: 'searchCodebase',
			version: '1',
			description: 'Search UTF-8 workspace files for a case-insensitive text query.',
			inputSchema: objectSchema({
				query: { type: 'string' },
				include: { type: 'string' },
			}, ['query']),
			approvalClassification: 'read',
			async execute(arguments_, { signal }) {
				const query = requireString(arguments_, 'query').toLocaleLowerCase();
				const include = optionalString(arguments_, 'include') ?? '**/*';
				const uris = await vscode.workspace.findFiles(
					new vscode.RelativePattern(workspaceRoot, include),
					'**/{.git,node_modules,out,dist}/**',
					2_000,
				);
				const matches: JsonValue[] = [];
				for (const uri of uris) {
					signal.throwIfAborted();
					let content: string;
					try {
						const relativePath = path.relative(workspaceRoot.fsPath, uri.fsPath);
						const scopedUri = await resolveWorkspaceUri(workspaceRoot, relativePath);
						content = textDecoder.decode(await vscode.workspace.fs.readFile(scopedUri));
					} catch {
						continue;
					}
					for (const [index, line] of content.split(/\r?\n/u).entries()) {
						if (!line.toLocaleLowerCase().includes(query)) {
							continue;
						}
						matches.push({
							path: path.relative(workspaceRoot.fsPath, uri.fsPath),
							line: index + 1,
							text: line,
						});
						if (matches.length >= MAX_SEARCH_RESULTS) {
							return { matches, truncated: true };
						}
					}
				}
				return { matches, truncated: false };
			},
		},
		{
			name: 'writeFile',
			version: '1',
			description: 'Create or replace a UTF-8 text file in the current workspace.',
			inputSchema: objectSchema({
				path: { type: 'string' },
				content: { type: 'string' },
			}, ['path', 'content']),
			approvalClassification: 'write',
			async execute(arguments_) {
				requireTrustedWorkspace();
				const relativePath = requireString(arguments_, 'path');
				const uri = await resolveWorkspaceUri(workspaceRoot, relativePath);
				await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(uri.fsPath)));
				await vscode.workspace.fs.writeFile(uri, textEncoder.encode(requireString(arguments_, 'content')));
				return { path: relativePath, written: true };
			},
		},
		{
			name: 'editFile',
			version: '1',
			description: 'Replace one exact text occurrence in a UTF-8 workspace file.',
			inputSchema: objectSchema({
				path: { type: 'string' },
				oldText: { type: 'string' },
				newText: { type: 'string' },
			}, ['path', 'oldText', 'newText']),
			approvalClassification: 'write',
			async execute(arguments_) {
				requireTrustedWorkspace();
				const relativePath = requireString(arguments_, 'path');
				const uri = await resolveWorkspaceUri(workspaceRoot, relativePath);
				const content = textDecoder.decode(await vscode.workspace.fs.readFile(uri));
				const oldText = requireString(arguments_, 'oldText');
				const firstIndex = content.indexOf(oldText);
				if (firstIndex < 0) {
					throw new Error(`Text to replace was not found in ${relativePath}.`);
				}
				if (content.indexOf(oldText, firstIndex + oldText.length) >= 0) {
					throw new Error(`Text to replace is not unique in ${relativePath}.`);
				}
				const updated = `${content.slice(0, firstIndex)}${requireString(
					arguments_,
					'newText',
				)}${content.slice(firstIndex + oldText.length)}`;
				await vscode.workspace.fs.writeFile(uri, textEncoder.encode(updated));
				return { path: relativePath, edited: true };
			},
		},
		{
			name: 'runCommand',
			version: '1',
			description: 'Run a shell command in the current workspace and return its output.',
			inputSchema: objectSchema({ command: { type: 'string' } }, ['command']),
			approvalClassification: 'execute',
			async execute(arguments_, { signal }) {
				requireTrustedWorkspace();
				return executeCommand(
					requireString(arguments_, 'command'),
					workspaceRoot.fsPath,
					signal,
				);
			},
		},
	];
}

function objectSchema(properties: JsonObject, required: string[]): JsonObject {
	return {
		type: 'object',
		properties,
		required,
		additionalProperties: false,
	};
}

function requireString(arguments_: JsonObject, key: string): string {
	const value = arguments_[key];
	if (typeof value !== 'string') {
		throw new Error(`Tool argument "${key}" must be a string.`);
	}
	return value;
}

function optionalString(arguments_: JsonObject, key: string): string | undefined {
	const value = arguments_[key];
	if (value === undefined) {
		return undefined;
	}
	if (typeof value !== 'string') {
		throw new Error(`Tool argument "${key}" must be a string.`);
	}
	return value;
}

function requireStringArray(arguments_: JsonObject, key: string): string[] {
	const value = arguments_[key];
	if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
		throw new Error(`Tool argument "${key}" must be an array of strings.`);
	}
	return value;
}

async function resolveWorkspaceUri(
	workspaceRoot: vscode.Uri,
	relativePath: string,
): Promise<vscode.Uri> {
	if (workspaceRoot.scheme !== 'file') {
		throw new Error('Workspace tools currently require a local filesystem workspace.');
	}
	const rootPath = path.resolve(workspaceRoot.fsPath);
	const resolvedPath = path.resolve(rootPath, relativePath);
	if (resolvedPath !== rootPath && !resolvedPath.startsWith(`${rootPath}${path.sep}`)) {
		throw new Error(`Path is outside the workspace: ${relativePath}`);
	}

	const realRootPath = await realpath(rootPath);
	let existingPath = resolvedPath;
	while (true) {
		try {
			const realExistingPath = await realpath(existingPath);
			if (
				realExistingPath !== realRootPath &&
				!realExistingPath.startsWith(`${realRootPath}${path.sep}`)
			) {
				throw new Error(`Path resolves outside the workspace: ${relativePath}`);
			}
			break;
		} catch (error) {
			if (!isMissingPathError(error)) {
				throw error;
			}
			const parentPath = path.dirname(existingPath);
			if (parentPath === existingPath || !isWithinPath(rootPath, parentPath)) {
				throw new Error(`Could not resolve workspace path: ${relativePath}`);
			}
			existingPath = parentPath;
		}
	}
	return vscode.Uri.file(resolvedPath);
}

function isWithinPath(rootPath: string, candidatePath: string): boolean {
	return candidatePath === rootPath || candidatePath.startsWith(`${rootPath}${path.sep}`);
}

function isMissingPathError(error: unknown): boolean {
	return error instanceof Error && 'code' in error && (
		error.code === 'ENOENT' || error.code === 'ENOTDIR'
	);
}

function requireTrustedWorkspace(): void {
	if (!vscode.workspace.isTrusted) {
		throw new Error('Writing files and running commands requires a trusted workspace.');
	}
}

function executeCommand(
	command: string,
	cwd: string,
	signal: AbortSignal,
): Promise<JsonValue> {
	return new Promise((resolve, reject) => {
		exec(command, { cwd, signal, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
			if (error) {
				reject(new Error(stderr.trim() || error.message));
				return;
			}
			resolve({ stdout, stderr });
		});
	});
}
