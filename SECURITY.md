# Security / threat model

## Scope
Self-hosted private voice room (`/call`). Single trusted deployment on `serv` behind Tailscale Funnel.

## Sensitive data
- `.env` secrets: `HOST_PASSWORD`, `SESSION_SECRET`, `TURN_SECRET`, `LIVEKIT_API_KEY/SECRET` (never commit).
- Session/owner cookies, room tokens, guest resume tokens, TURN short-lived credentials.
- URL fragment E2E chat key (`#k=...`) — gives access to chat/file decryption.
- User content: names, chat, files, logs/IP metadata, `data/state.json`.

## Current protections
- TLS/WSS via Tailscale Funnel; strict CSP; no inline scripts/styles.
- Host auth + owner-cookie for public room; guest join requires room token + host approval.
- WebRTC media transport encrypted (DTLS-SRTP). Default mode is mesh (P2P) for E2E media path.
- Chat/files encrypted in browser (AES-GCM 256, key in URL fragment) before signaling relay.
- Rate limits, size limits, room limits, state persisted, graceful shutdown.
- No secrets in repo; CI runs `check` + `test` + smoke.

## Known limits (honest)
- **No third-party external pentest/audit completed** in this repo; only automated checks + internal review.
- **No multi-host HA**: single-instance `app` + `livekit` + `coturn` on one server. Mitigations: restart policies, healthchecks, backups, fast redeploy, maintenance mode.
- If SFU (LiveKit) is enabled, media is decrypted by SFU unless a separate LiveKit E2EE worker/key flow is configured; default is SFU off (`LIVEKIT_URL` empty) for P2P E2E media.
- Server/log compromise, leaked links/`#k`, malicious browser extensions, or endpoint malware break confidentiality.
- Signaling server is trusted.

## Operator checklist
- Keep `.env` private; rotate secrets on suspicion.
- Backup `data/` and `.env` (`scripts/backup-prod.sh`).
- Update deps/images regularly; review CI results.
- Use maintenance mode during deploys (`/app/data/maintenance.on` in container volume).
