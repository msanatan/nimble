import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ProviderFactory } from '../extension/provider/ProviderFactory';

interface PackageManifest {
	contributes?: {
		configuration?: {
			properties?: Record<string, { default?: unknown }>;
		};
	};
}

void main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	if (args.has('help')) {
		printUsage();
		return;
	}

	const requestedProvider = getString(args, 'provider') ?? process.env.NIMBLE_PROVIDER;
	const providerIds = requestedProvider
		? [requestedProvider]
		: ProviderFactory.listProviders().map(({ id }) => id);
	const failures: string[] = [];

	for (const providerId of providerIds) {
		try {
			await testConnection(providerId, args);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`[${providerId}] ${message}`);
			failures.push(providerId);
		}
	}

	if (failures.length > 0) {
		throw new Error(
			`${failures.length} provider connection test${failures.length === 1 ? '' : 's'} failed.`,
		);
	}
}

async function testConnection(
	providerId: string,
	args: Map<string, string | true>,
): Promise<void> {
	if (!ProviderFactory.has(providerId)) {
		const supported = ProviderFactory.listProviders().map(({ id }) => id).join(', ');
		throw new Error(`Unknown provider "${providerId}". Available providers: ${supported}`);
	}

	const host = getString(args, 'host')
		?? process.env.NIMBLE_HOST
		?? await getConfiguredHost(providerId);
	const model = getString(args, 'model') ?? process.env.NIMBLE_MODEL ?? '';
	const apiKey = getString(args, 'api-key') ?? process.env.NIMBLE_API_KEY;
	const provider = ProviderFactory.create(providerId);
	const metadata = ProviderFactory.listProviders().find(({ id }) => id === providerId);

	if (!host) {
		throw new Error(`No host is configured for provider "${providerId}".`);
	}

	console.info(`Connecting to ${metadata?.label ?? providerId} at ${host}...`);
	const models = await provider.listModels(ProviderFactory.createConfig({
		provider: providerId,
		host,
		model,
		apiKey,
	}));

	console.info(`Connected. Found ${models.length} model${models.length === 1 ? '' : 's'}.`);
	for (const modelInfo of models) {
		console.info(`- ${modelInfo.label} (${modelInfo.id})`);
	}
}

async function getConfiguredHost(providerId: string): Promise<string> {
	const packagePath = resolve(__dirname, '../../package.json');
	const manifest = JSON.parse(await readFile(packagePath, 'utf8')) as PackageManifest;
	const configurationKey = ProviderFactory.getHostConfigurationKey(providerId);
	const value = manifest.contributes?.configuration?.properties?.[`nimble.${configurationKey}`]?.default;
	return typeof value === 'string' ? value : '';
}

function parseArgs(values: string[]): Map<string, string | true> {
	const parsed = new Map<string, string | true>();
	for (let index = 0; index < values.length; index += 1) {
		const value = values[index];
		if (!value?.startsWith('--')) {
			throw new Error(`Unexpected argument: ${value}`);
		}

		const key = value.slice(2);
		if (key === 'help') {
			parsed.set(key, true);
			continue;
		}

		const optionValue = values[index + 1];
		if (!optionValue || optionValue.startsWith('--')) {
			throw new Error(`Missing value for --${key}`);
		}
		parsed.set(key, optionValue);
		index += 1;
	}
	return parsed;
}

function getString(args: Map<string, string | true>, key: string): string | undefined {
	const value = args.get(key);
	return typeof value === 'string' ? value : undefined;
}

function printUsage(): void {
	console.info(`Usage: npm run connection:test -- [options]

Options:
  --provider <id>  Test only this provider (defaults to all registered providers)
  --host <url>     Provider host (defaults to its package.json configuration)
  --model <id>     Optional model ID
  --api-key <key>  Optional API key
  --help           Show this help

Environment variables:
  NIMBLE_PROVIDER, NIMBLE_HOST, NIMBLE_MODEL, NIMBLE_API_KEY`);
}
