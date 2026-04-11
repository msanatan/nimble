import * as vscode from 'vscode';
import { NIMBLE_VIEW_CONTAINER_ID } from '../webview/NimbleSidebarProvider';

export function registerOpenNimbleCommand(
): vscode.Disposable {
	return vscode.commands.registerCommand('nimble.openPanel', () => {
		return vscode.commands.executeCommand(`workbench.view.extension.${NIMBLE_VIEW_CONTAINER_ID}`);
	});
}
