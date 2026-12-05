# OpenBot browser frontend

The source archive contains the OpenBot renderer, shared UI, brand, contracts, translations and build inputs from [OpenBot commit 770cd971](https://github.com/nightly-labs/openbot/tree/770cd971599c7a9cc57cce619adf59c1d0c8a28c). The upstream terms and required copyright notices are in LICENSE-OpenBot and NOTICE-OpenBot. Third-party components retain their own licenses.

The local entry mounts OpenBot's WebWorkspace with an authenticated Pods transport. The upstream patch connects OpenBot's thread tabs to that transport, adds local workspace branding, and integrates the avatar controls and detail layers from `../avatar/`. Run `bun run build:pods-web` after changing the entry, transport or vendored sources. The ordinary CLI build packages the prebuilt browser archive.
