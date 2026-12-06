# Herdr update bot

## Goal

The daily run opens a draft PR for a new Herdr release.

## Status

Deferred by the maintainer. Until the App is configured, the workflow opens an issue instead.

## Steps

1. Create a GitHub App owned by the account that hosts this repository, with "Only on this account".
2. Set Repository permissions: Contents and Pull requests, both read/write.
3. Install the App only on this repository.
4. Create the environment `bot` (Settings → Environments) with deployment branches limited to
   `master`, and add `HERDR_BOT_CLIENT_ID` and `HERDR_BOT_PRIVATE_KEY` as its secrets, not as
   repository secrets. Only the `update` job of `herdr-latest.yml` uses that environment.
