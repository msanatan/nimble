import * as vscode from 'vscode';
import { ProviderFactory } from '../provider/ProviderFactory';
import { SettingsService } from '../state/SettingsService';

export function registerTestConnectionCommand(
	context: vscode.ExtensionContext,
): vscode.Disposable {
	return vscode.commands.registerCommand('nimble.testConnection', async () => {
		const settingsService = new SettingsService(context);
		const settings = await settingsService.getProviderConfigSettings();
		const provider = ProviderFactory.create(settings.provider);
		const metadata = settingsService.listProviders().find(({ id }) => id === settings.provider);
		const providerLabel = metadata?.label ?? settings.provider;
		const models = await provider.listModels(ProviderFactory.createConfig(settings));

		vscode.window.showInformationMessage(
			models.length > 0
				? `Nimble connected to ${providerLabel}. Found ${models.length} model${models.length === 1 ? '' : 's'}.`
				: `Nimble connected to ${providerLabel}, but no models were returned.`,
		);
	});
}
