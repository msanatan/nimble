import * as vscode from 'vscode';
import { NimbleWebviewController } from './NimbleWebviewController';

export const NIMBLE_VIEW_CONTAINER_ID = 'nimble';
export const NIMBLE_SIDEBAR_VIEW_ID = 'nimble.sidebar';

export class NimbleSidebarProvider implements vscode.WebviewViewProvider {
	public static readonly viewType = NIMBLE_SIDEBAR_VIEW_ID;

	public constructor(private readonly context: vscode.ExtensionContext) {}

	public resolveWebviewView(webviewView: vscode.WebviewView): void {
		new NimbleWebviewController(webviewView.webview, this.context);
	}
}
