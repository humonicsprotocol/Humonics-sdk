# @humonics/sdk

The official TypeScript SDK for the Humonics protocol on Stellar / Soroban. Generate Groth16 ZK proofs, bind C2PA provenance manifests, issue/batch-issue/revoke certificates, and verify content authenticity in one minimal API.

---

## Installation

```bash
npm install @humonics/sdk
```

---

## Quick Start

```typescript
import { HumonicsClient } from '@humonics/sdk';

const client = new HumonicsClient({ network: 'testnet' });

const result = await client.verify('a3f1...'); // 64-char SHA-256 hex

if (result.certified) {
  console.log('Certified by:', result.certificate?.did);
  console.log('Issued at:', result.certificate?.issuedAt);
} else {
  console.log('Not certified');
}
```

---

## API

### `new HumonicsClient(config)`

```typescript
const client = new HumonicsClient({
  network: 'mainnet' | 'testnet',
  rpcUrl?: string,
  horizonUrl?: string,
  debug?: (msg: string) => void,
});
```

Default Stellar Testnet contract addresses are pre-configured and can be overridden via environment variables:
- `CERTIFICATE_REGISTRY_TESTNET` (`CBCAQJVMLVYTLN7QPSROVPJOG3VG4TRG4ULFO7XIKIXB66XQVM3QYFI4`)
- `VERIFICATION_GATEWAY_TESTNET` (`CA3JNL6IJKX3UQFOAW3PEEWTEFM4F5QW6R3PNQDNGY47C2ZFRMCKJ7QJ`)
- `HUM_TOKEN_TESTNET` (`CCGOH7MEXCBUPPP2CSPWKZGOV7PVJMWNKH4A2HDKJHB7NCJ2UBHGGKXA`)
- `GROTH16_VERIFIER_TESTNET` (`CDSKOI5QW24CMNG4WSO2YD7XQGNJK2LJ3TRGHEKRON2HGXRTDG762O7M`)

### Verification & Queries

- `client.verify(contentHash)` — Returns `{ certified, certificate?, revoked? }` (never throws for uncertified content).
- `client.verifyC2pa(c2paHash)` — Verifies a certificate by its C2PA manifest SHA-256 hash.
- `client.batchVerify(contentHashes)` — Verifies up to 100 content hashes in parallel.
- `client.getCertificate(certId)` — Fetches a `Certificate | null` by its 64-char hex ID.
- `client.getCertificatesByDid(did)` — Returns `string[]` of certificate IDs issued by a DID.

### Proof Generation & Issuance

- `client.proveAndIssue(input)` — Generates a Groth16 BN254 proof locally via `snarkjs` from an oracle `AttestationReceipt` and submits it to `CertificateRegistry` (supports `expiresAt` and `c2paHash`).
- `client.issue(input)` — Submits an existing `ZKProof` + `publicSignals` to `issue_certificate`.
- `client.issuePaid(input)` — Calls `issue_certificate_paid` with optional `expiresAt`, `c2paHash`, and XLM/USDC SAC fee payment.
- `client.issueBatch(items, keypair)` — Batch-issues up to 20 certificates in one transaction.
- `client.revoke(certId, keypair)` — Governance revocation (`revoke_certificate`).
- `client.revokeByIssuer(certId, keypair, reason?)` — Issuer self-revocation (`revoke_by_issuer`).

### C2PA & Groth16 Helpers

- `createC2PAManifest(input)` / `hashC2PAManifest(manifest)` / `verifyC2PAManifestBinding(manifest, contentHash, did?)`
- `generateHumanAuthProof(input)`
- `encodeGroth16ProofToBytes(proof)` / `encodePublicSignalsToScVals(commitment, contentHash, timestamp)`

---

## Error Handling

All errors are wrapped in `HumonicsError` with typed codes:
`CONTENT_NOT_CERTIFIED`, `CERTIFICATE_REVOKED`, `INVALID_PROOF`, `INVALID_INPUT`, `CONTRACT_ERROR`, `NETWORK_ERROR`.

---

## Development

```bash
npm install
npm test        # Vitest (18 tests)
npm run build   # Compile to dist/
```

## License

MIT License — see [LICENSE](./LICENSE).
