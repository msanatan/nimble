import * as vscode from 'vscode';

const BUNDLED_SYSTEM_PROMPT_PATH = ['prompts', 'system.md'];
const WORKSPACE_SYSTEM_PROMPT_PATH = ['.nimble', 'system.md'];

export class SystemPromptService {
	public constructor(private readonly context: vscode.ExtensionContext) {}

	public async resolveSystemPrompt(): Promise<string> {
		const workspacePrompt = await this.readWorkspaceSystemPrompt();

		if (workspacePrompt) {
			return workspacePrompt;
		}

		return this.readBundledSystemPrompt();
	}

	private async readBundledSystemPrompt(): Promise<string> {
		const uri = vscode.Uri.joinPath(this.context.extensionUri, ...BUNDLED_SYSTEM_PROMPT_PATH);
		const bytes = await vscode.workspace.fs.readFile(uri);
		return new TextDecoder().decode(bytes);
	}

	private async readWorkspaceSystemPrompt(): Promise<string | null> {
		const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			return null;
		}

		const uri = vscode.Uri.joinPath(workspaceFolder.uri, ...WORKSPACE_SYSTEM_PROMPT_PATH);
		try {
			const bytes = await vscode.workspace.fs.readFile(uri);
			const prompt = new TextDecoder().decode(bytes).trim();
			return prompt.length > 0 ? prompt : null;
		} catch {
			return null;
		}
	}
}
