# Extensions API

`@leaf-agent/plugin-extensions` implements the extension lifecycle in the [plugin API contract](plugin-api.md). The host selects bundles, pins the signing key, and ships a catalog of trusted Cordis components. Cordis runs these components in the host JavaScript environment. Install only trusted code and continue to enforce service permissions separately.

## Configure the host

When a user selects a bundle, the host issues an opaque string token and associates it with the selected data. `readBundle(reference, signal)` resolves that token through the host selection store. Reject unknown tokens and honor the abort signal. The service never interprets the token as a URL or path.

```ts
import { createLeafCore, loadPlugin } from '@leaf-agent/core'
import { extensionsPlugin, type ExtensionsOptions } from '@leaf-agent/plugin-extensions'

export async function configureExtensions(options: ExtensionsOptions) {
  const { ctx, stop } = createLeafCore()
  const manager = loadPlugin(ctx, extensionsPlugin, options)
  await manager
  return { extensions: ctx.extensions, stop }
}
```

| Option | Value |
|---|---|
| `pinnedPublicKey` | Host-pinned ECDSA P-256 public key as DER-encoded SPKI bytes |
| `hostApiVersion` | The exact `major.minor.patch` version the host supports |
| `catalog` | Host-shipped entries binding `id`, `version`, `module`, and `sha256` to a prebundled Cordis `component`. An optional `privateServices` array lists the Cordis services the component provides within its own realm. |
| `readBundle` | Host function returning `Promise<{ manifest, signature, module }>` for an authorized token. All three values are `Uint8Array`. |

## Sign and catalog a bundle

1. Compute the lowercase hexadecimal SHA-256 digest of the exact artifact bytes and use it in the manifest and catalog. The host release process must associate the digest with the corresponding bundled component.
2. Encode the manifest JSON as UTF-8 and sign those exact bytes with ECDSA P-256 and SHA-256. Supply the raw 64-byte IEEE P1363 signature (`r || s`), as produced by WebCrypto.
3. Return the manifest bytes, signature, and artifact bytes through the host's selection flow. The manager checks the signature with the pinned key, validates compatibility, and requires an exact catalog match and artifact digest before activating the catalog component. It never evaluates the bundle's artifact bytes.

A manifest has five fields. `id` and `module` are lowercase identifiers using letters, digits, dots, underscores, or hyphens, starting with a letter or digit. `version` and `hostApi` use `major.minor.patch` without prerelease identifiers or ranges. `hostApi` must match `hostApiVersion` exactly.

```json
{
  "id": "example.notes",
  "version": "1.2.0",
  "hostApi": "1.0.0",
  "module": "example.notes",
  "sha256": "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
}
```

The sample digest is for the three bytes `abc`. Each deployed entry uses the digest of its actual artifact.

## Manage installed extensions

| Call | Behavior |
|---|---|
| `await ctx.extensions.install(bundleRef)` | Activates the selected bundle. Rejects an ID that is already installed. |
| `await ctx.extensions.update(id, bundleRef)` | Requires an installed ID and a selected bundle with the same ID. Starts the candidate while the old version is active, then awaits old teardown after the candidate becomes active. |
| `await ctx.extensions.uninstall(id)` | Waits for the installed component's Cordis disposers. Resolves for an unknown ID. |

All three methods return `Promise<void>`. The manager serializes lifecycle changes per extension ID. Signature, catalog, digest, compatibility, and candidate initialization failures reject the operation without replacing the old version. Cordis can resolve a fiber's thenable while it is still waiting for required services. The manager verifies readiness and disposes a pending candidate so it cannot start after a rejected install or update.

Each activation owns its own fiber and gets a separate realm for catalog-declared private services. Declare all services whose registrations need to coexist across versions in `privateServices`. Use `ctx.effect()` to own reversible registrations and make async setup part of the component's returned initialization. Candidate effects on shared host services may be visible during staging and are disposed on failure. Irreversible work performed by a trusted component is outside lifecycle rollback. Cordis reports disposer failures through its logger.

Disposing the manager or stopping the core disposes the child fibers and signals host bundle reads to abort. The installation list lives in memory for the lifetime of the manager.
