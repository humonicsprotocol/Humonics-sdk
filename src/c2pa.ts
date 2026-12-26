import { createHash } from 'crypto';

export interface C2PAAssertion {
  label: string;
  data: Record<string, unknown>;
}

export interface C2PAManifest {
  claimGenerator: string;
  title?: string;
  format?: string;
  contentHash: string;
  creatorDid: string;
  createdAt: number;
  assertions: C2PAAssertion[];
}

/**
 * Builds a deterministic C2PA-compatible provenance manifest for content
 * certified through Humonics.
 */
export function createC2PAManifest(input: {
  contentHash: string;
  creatorDid: string;
  claimGenerator?: string;
  title?: string;
  format?: string;
  assertions?: C2PAAssertion[];
  createdAt?: number;
}): C2PAManifest {
  return {
    claimGenerator: input.claimGenerator ?? 'humonics-sdk/0.1.0',
    ...(input.title ? { title: input.title } : {}),
    ...(input.format ? { format: input.format } : {}),
    contentHash: input.contentHash,
    creatorDid: input.creatorDid,
    createdAt: input.createdAt ?? Math.floor(Date.now() / 1000),
    assertions: input.assertions ?? [
      { label: 'c2pa.actions', data: { actions: [{ action: 'c2pa.created' }] } },
    ],
  };
}

/**
 * Computes a canonical SHA-256 digest of a C2PA manifest for on-chain or ZK binding.
 */
export function hashC2PAManifest(manifest: C2PAManifest): string {
  const canonical = JSON.stringify(manifest, Object.keys(manifest).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Verifies that a C2PA manifest is bound to the expected content hash and creator DID.
 */
export function verifyC2PAManifestBinding(
  manifest: C2PAManifest,
  expectedContentHash: string,
  expectedDid?: string,
): boolean {
  if (manifest.contentHash !== expectedContentHash) return false;
  if (expectedDid && manifest.creatorDid !== expectedDid) return false;
  return manifest.assertions.length > 0 && manifest.createdAt > 0;
}
