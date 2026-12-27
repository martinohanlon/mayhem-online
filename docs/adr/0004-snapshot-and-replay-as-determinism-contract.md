# 4. Snapshot/restore and input-log replay with golden logs as the determinism contract

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

Netcode will re-simulate from snapshots, and we need evidence the sim is bit-exact across machines and engines before building it.

## Decision

The world has a bit-exact snapshot (`encodeWorld` / `decodeWorld` / `hashWorld`) and a match is recordable as an input log with checkpoint hashes every 40 ticks. Three golden logs are checked in and replayed in Node (Vitest) and in the browser (`/?selftest`); CI is configured to run them on Linux, Windows and macOS. New simulation state must be added to the snapshot encoder (a guard test enforces this for `Ship`).

## Consequences

A divergence names its tick. Regression protection for our own sim replaces the dropped original-vs-fixed comparison (see ADR 0009). Evidence so far is Node and Chromium only; Firefox, Safari and the CI matrix are unproven until pushed. Deliberate behaviour changes need regenerated golden logs.
