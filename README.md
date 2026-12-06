EEDF Manager
============

Simple feature to manage so aspect of an local EEDF association

The expense application design is described in [the glossary](GLOSSARY.md) and
[the architecture decision](docs/adr/0001-owner-authorized-google-expense-storage.md).

The [expense PWA](apps/expenses/README.md) supports Google sign-in, receipt capture,
offline drafts, English/French, dark mode, submission recovery, and a shared
expense list. Its README explains setup, deployment, testing, and the hosted
validation that remains open.

The [Google storage technical probe](spikes/google-storage/README.md) validates
owner authorization, storage writes, folder-based membership, and retry recovery.
See its [recorded results](spikes/google-storage/RESULTS.md).
