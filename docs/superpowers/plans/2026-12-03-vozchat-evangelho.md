# VozChat Evangelho Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans task by task. Steps use checkboxes for tracking.

**Goal:** Turn the existing installable VozChat into a feed of live preaching and short videos, with a studio for guests, music and Scripture.

**Architecture:** Keep existing session and profile authorization. Add authenticated live, content and media APIs under `/api/evangelho`, a dedicated PWA shell and a room module built with the existing LiveKit SDK. Keep the existing production entry point until staging verifies the integrations.

**Tech stack:** Node.js ES modules, PostgreSQL, LiveKit, FFmpeg, S3-compatible media storage, HTML, CSS and browser JavaScript.

**Spec:** `docs/superpowers/specs/2026-12-03-vozchat-evangelho-design.md`.

## Global Constraints

Use the active profile ID for authorization. Allow multiple hosts and one live per profile. Keep transport credentials server-side. Require account registration for watching and publishing. Use the original VozChat session and keep legacy links working. Use authorized Bible and audio content. Stage separately from the existing production app.

## Review Focus

- An invitation arrives before signup: retain the room target after successful authentication.
- A guest removed from the stage reconnects: request a current role and verify server-side removal of publication grants.
- The host briefly drops from the room: allow reconnection, expire the room after the grace period and remove it from discovery.
- A mobile video is invalid or over 90 seconds: report a useful error before publication.
- A viewer arrives during a passage or changes feed items: load the current passage and disconnect or pause prior media.

## Tasks

1. **Authenticated live rooms** (`evangelho-live.js`, `tests/evangelho-live.test.js`).
   - [x] Pin room concurrency, host expiry, current passage, invitation consent and role grants in tests.
   - [x] Implement `createLiveApi(deps)` with an authenticated route handler, live discovery and heartbeat expiry. Verify room and LiveKit privileges are scoped to the active profile.
2. **Short videos** (`evangelho-clips.js`, `tests/evangelho-clips.test.js`).
   - [x] Test duration rejection, account-scoped deletion, existing metadata and private delivery with byte-range support.
   - [x] Implement `createClipsApi(deps)` using FFmpeg normalization, PostgreSQL-backed metadata and local/S3-compatible media storage. Expose list, publish, read and delete to the shell.
3. **Scripture and audio catalog** (`evangelho-library.js`, authorized content assets).
   - [x] Add an authenticated search and playback interface that returns canonical passages and permits only registered audio tracks. Verify current text and translation attribution.
4. **PWA shell and feed** (`public/evangelho.html`, `public/evangelho.css`, `public/evangelho.js`).
   - [x] Verify auth transition, link recovery, filter navigation, profile actions and currently visible video playback controls.
   - [x] Connect the existing login and registration APIs, room discovery, upload and permissions to the feed and profile. Preserve the original app via its legacy route.
5. **Live studio and viewer** (`public/evangelho-room.js`).
   - [x] Exercise room lifecycle with a mock and verify a real host, audience and approved guest when LiveKit credentials are available.
   - [x] Connect to LiveKit on entry. Provide host and guest controls, room sharing, synchronized verses and a mixed audio track with independent levels. Dispose of media and timers on exit.
6. **Integration and release** (`server.js`, `package.json`, `Dockerfile`, PWA assets).
   - [x] Connect route modules and authorize every media request. Verify legacy routes, manifest and service worker alongside the new shell.
   - [x] Run the full Node suite, test the mobile layout in Chromium, and run the production container with PostgreSQL.
   - [ ] Configure LiveKit Cloud, verify hosted media and storage in staging, and promote the feed in Railway.
