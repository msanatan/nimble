# Nimble

Nimble is a desktop-only VS Code extension that hosts a minimal coding agent inside an editor webview. The current implementation delivers the first end-to-end slice from the implementation plan:

- open a React panel inside VS Code
- configure an Ollama host and model
- submit prompts through a typed bridge
- stream assistant output back into the transcript
- cancel an in-flight turn

## Commands

- `Nimble: Open Panel`
- `Nimble: Test Ollama Connection`

## Settings

- `nimble.ollamaHost`: default Ollama host, defaults to `http://127.0.0.1:11434`
- `nimble.defaultModel`: default model loaded into the Nimble panel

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

## Current Scope

Implemented now:

- extension/webview split
- typed message protocol with runtime validation on inbound webview requests
- in-memory chat threads
- Ollama model listing and streaming chat
- cancellation with `AbortController`

Planned next:

- workspace-backed persistence
- tool execution and approvals
- compaction and richer agent state
