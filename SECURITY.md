# Reporting a vulnerability

Please do **not** open a public issue for a security problem.

Use GitHub's private reporting instead: **Security → Report a vulnerability** in
this repository.

I usually reply within a few days. If you want the credit, I will name you in
the fix commit.

## Especially relevant

* Anything that would give the relay access to plaintext locations.
* Bypassing the safety-number comparison during pairing.
* Replay or reorder attacks that beat the anti-replay window.
* Key material that leaves the OS keystore or ends up in a backup.
* Ways to slip a third device into an existing pairing.

## Known and documented limits

These are intentional and need no report. See [docs/CRYPTO.md](docs/CRYPTO.md)
and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md):

* No forward secrecy against a stolen root key.
* The relay sees metadata (which device IDs, when, how many packets).
* A compromised, unlocked phone gives up everything.
* No padding, no obfuscation of packet sizes.

## Scope

This repository. Out of scope: other people's running instances, and third-party
dependencies (report those upstream).
