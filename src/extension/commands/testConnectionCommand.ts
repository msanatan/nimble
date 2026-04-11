import * as vscode from 'vscode';
import { SettingsService } from '../state/SettingsService';
import { createProviderConfig, OllamaProvider } from '../provider/OllamaProvider';

export function registerTestConnectionCommand(
	context: vscode.ExtensionContext,
): vscode.Disposable {
	return vscode.commands.registerCommand('nimble.testConnection', async () => {
		const settingsService = new SettingsService(context);
		const settings = await settingsService.getProviderConfigSettings();
		const provider = new OllamaProvider();
		const models = await provider.listModels(createProviderConfig(settings));

		vscode.window.showInformationMessage(
			models.length > 0
				? `Nimble connected to Ollama. Found ${models.length} model${models.length === 1 ? '' : 's'}.`
				: 'Nimble connected to Ollama, but no models were returned.',
		);
	});
}
