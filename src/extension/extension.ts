import * as vscode from 'vscode';
import { registerOpenNimbleCommand } from './commands/openNimbleCommand';
import { registerTestConnectionCommand } from './commands/testConnectionCommand';
import { NimbleSidebarProvider } from './webview/NimbleSidebarProvider';

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.window.registerWebviewViewProvider(
			NimbleSidebarProvider.viewType,
			new NimbleSidebarProvider(context),
			{
				webviewOptions: {
					retainContextWhenHidden: true,
				},
			},
		),
		registerOpenNimbleCommand(),
		registerTestConnectionCommand(context),
	);
}

export function deactivate(): void {}
