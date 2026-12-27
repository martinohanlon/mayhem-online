# 6. Browser first; mobile is portrait single-player; online starts as anonymous quick play

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

Maps are portrait by design. Local multiplayer on a phone is impractical, and accounts and matchmaking are large scope.

## Decision

Develop and test in the browser first, then a mobile wrapper. Mobile is portrait and single player (bots or online). 2–4 player local play is web (desktop or large screen) only. Online begins with anonymous quick play; matchmaking, leaderboards and accounts are later. Bots are in scope and also serve mobile single player and empty online slots. Hosting is decided later, starting from a small local container. The portrait viewport size is a tunable to find during development.

## Consequences

Scope stays small enough to play-test each step. Touch controls and the portrait viewport are future work (M5 in the build plan).
