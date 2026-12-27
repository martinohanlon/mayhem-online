# 2. Stack: TypeScript, pnpm workspace, Vite, Vitest, Canvas2D

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

The game must run in a browser first, then on mobile and online, with one simulation shared by client and server. Options considered in DESIGN §4: TypeScript everywhere, Godot 4, Rust core compiled to WASM, Unity.

## Decision

Node and TypeScript everywhere: a pnpm workspace of packages (`core`, `client`, `shared`, later `server`), Vite for the client, Vitest for tests, Canvas2D for rendering. Browser first; a mobile wrapper comes later.

## Consequences

One language and one simulation for client and server, fast iteration, easy distribution as a web page. JavaScript numbers are doubles, so determinism relies on the rules in ADR 0003. Canvas2D is enough for pixel-art; revisit only if performance on phones demands it.
