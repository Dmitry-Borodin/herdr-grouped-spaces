# Herdr update bot

## Goal

The daily run opens a draft PR for a new Herdr release.

## Status

Deferred by the maintainer. Until the App is configured, the workflow opens an issue instead.

## Steps

1. Decide whether this repository will move, then create a GitHub App owned by the account that will host it.
2. Set Repository permissions: Contents and Pull requests, both read/write.
3. Install the App only on this repository.
4. Add repository secrets `HERDR_BOT_CLIENT_ID` and `HERDR_BOT_PRIVATE_KEY`.
