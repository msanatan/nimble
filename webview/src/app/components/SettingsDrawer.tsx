import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
	UNKNOWN_MODEL_CAPABILITIES,
	type ModelInfo,
	type ProviderMetadata,
	type ProviderSettings,
} from '../../../../src/extension/types/provider';

interface SettingsDrawerProps {
	provider: ProviderSettings;
	providers: ProviderMetadata[];
	availableModels: ModelInfo[];
	isRefreshingModels: boolean;
	onUpdateProvider: (provider: ProviderSettings) => void;
	onRefreshModels: () => void;
}

export function SettingsDrawer({
	provider,
	providers,
	availableModels,
	isRefreshingModels,
	onUpdateProvider,
	onRefreshModels,
}: SettingsDrawerProps) {
	const [apiKeyDraft, setApiKeyDraft] = useState('');
	const modelOptions = useMemo(() => {
		const options = [...availableModels];
		if (provider.model && !options.some((model) => model.id === provider.model)) {
			options.unshift({
				id: provider.model,
				label: provider.model,
				capabilities: UNKNOWN_MODEL_CAPABILITIES,
			});
		}
		return options;
	}, [availableModels, provider.model]);

	return (
		<section className="drawerPanel overlayPanel">
			<div className="sectionHeader">
				<span>Settings</span>
				<button
					className="iconButton"
					title={isRefreshingModels ? 'Reloading models…' : 'Reload models'}
					onClick={onRefreshModels}
					disabled={isRefreshingModels}
					aria-label={isRefreshingModels ? 'Reloading models' : 'Reload models'}
					aria-busy={isRefreshingModels}
				>
					<RefreshCw className={isRefreshingModels ? 'spin' : undefined} size={14} />
				</button>
			</div>
			<div className="settingsFields">
				<label>
					<span>Provider</span>
					<select
						value={provider.provider}
						onChange={(event) =>
							onUpdateProvider({
								...provider,
								provider: event.target.value,
								host: '',
								model: '',
							})
						}
					>
						{providers.map((providerOption) => (
							<option key={providerOption.id} value={providerOption.id}>
								{providerOption.label}
							</option>
						))}
					</select>
				</label>
				<label>
					<span>Host</span>
					<input
						value={provider.host}
						onChange={(event) =>
							onUpdateProvider({ ...provider, host: event.target.value })
						}
						placeholder="Provider host"
					/>
				</label>
				<label>
					<span>Model</span>
					{modelOptions.length > 0 ? (
						<select
							value={provider.model}
							onChange={(event) =>
								onUpdateProvider({ ...provider, model: event.target.value })
							}
						>
							<option value="" disabled>
								Select a model
							</option>
							{modelOptions.map((model) => (
								<option key={model.id} value={model.id}>
									{model.label}
								</option>
							))}
						</select>
					) : (
						<input
							value={provider.model}
							onChange={(event) =>
								onUpdateProvider({ ...provider, model: event.target.value })
							}
							placeholder="Model ID"
						/>
					)}
				</label>
				<label>
					<span>API Key</span>
					<input
						type="password"
						value={apiKeyDraft}
						onChange={(event) => setApiKeyDraft(event.target.value)}
						onBlur={() => {
							if (!apiKeyDraft.trim()) {
								return;
							}
							onUpdateProvider({ ...provider, apiKey: apiKeyDraft });
							setApiKeyDraft('');
						}}
						placeholder={provider.hasApiKey ? 'Stored in VS Code secrets' : 'Optional'}
					/>
				</label>
				{provider.hasApiKey ? (
					<button
						className="dangerTextButton"
						onClick={() => onUpdateProvider({ ...provider, apiKey: '' })}
					>
						Clear API Key
					</button>
				) : null}
			</div>
		</section>
	);
}
