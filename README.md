# Nimble

Nimble is a minimal coding agent that's a VS Code extension. It's primarily for local LLM providers.

## System Prompt

Nimble ships a default system prompt in `prompts/system.md`. New chats persist the resolved system prompt into their message history.

To add workspace-specific instructions, create:

```text
.nimble/system.md
```

When present, this workspace prompt replaces Nimble's bundled default for new chats.

## Development

```bash
npm install
npm run build
```

For debugger-driven development in VS Code:

- use `Run Nimble Extension` to do a one-shot build and launch the extension host
- use `Run Nimble Extension With Watchers` to start TypeScript, esbuild, and webview watchers before launch

For terminal-driven iterative work:

```bash
npm run watch
```

The extension host is bundled with `esbuild`. The webview is built separately with Vite.

## Packaging

To produce a `.vsix` file:

```bash
npm run package:vsix
```

This runs the production build and then packages the extension with `vsce`.

## Contributions

I didn't create this with outside interest in mind, but feel free to submit PRs for improvements. Any major design changes just reach out about it first.
