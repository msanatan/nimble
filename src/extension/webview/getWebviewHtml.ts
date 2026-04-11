import * as vscode from 'vscode';

export function getWebviewHtml(
	webview: vscode.Webview,
	extensionUri: vscode.Uri,
): string {
	const nonce = getNonce();
	const assetsRoot = vscode.Uri.joinPath(extensionUri, 'webview', 'dist');
	const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, 'assets', 'index.js'));
	const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(assetsRoot, 'assets', 'index.css'));
	const csp = [
		"default-src 'none'",
		`img-src ${webview.cspSource} https: data:`,
		`style-src ${webview.cspSource} 'unsafe-inline'`,
		`font-src ${webview.cspSource}`,
		`script-src 'nonce-${nonce}'`,
		`connect-src ${webview.cspSource} http://127.0.0.1:11434 http://localhost:11434`,
	].join('; ');

	return `<!DOCTYPE html>
<html lang="en">
	<head>
		<meta charset="UTF-8" />
		<meta http-equiv="Content-Security-Policy" content="${csp}" />
		<meta name="viewport" content="width=device-width, initial-scale=1.0" />
		<title>Nimble</title>
		<link href="${styleUri}" rel="stylesheet" />
	</head>
	<body>
		<div id="root"></div>
		<script nonce="${nonce}" src="${scriptUri}"></script>
	</body>
</html>`;
}

function getNonce(): string {
	return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}
