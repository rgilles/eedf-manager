EEDF Manager
============

Simple feature to manage so aspect of an local EEDF association

The expense application design is described in [the glossary](GLOSSARY.md) and
[the architecture decision](docs/adr/0001-owner-authorized-google-expense-storage.md).

Before implementing the application, use the [Google storage technical probe](spikes/google-storage/README.md)
to validate owner authorization, storage writes, and folder-based membership.
It includes local protocol tests and an owner authorization helper; live validation
requires the association's Google OAuth setup.
