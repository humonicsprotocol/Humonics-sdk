// Public API surface — only these exports are part of the public contract.
export { HumonicsClient } from './client.js';
export { HumonicsError } from './errors.js';
export {
  createC2PAManifest,
  hashC2PAManifest,
  verifyC2PAManifestBinding,
} from './c2pa.js';
export {
  encodeGroth16ProofToBytes,
  encodePublicSignalsToScVals,
} from './groth16.js';
export { generateHumanAuthProof } from './prover.js';
export type { HumonicsErrorCode } from './errors.js';
export type { Certificate, VerificationResult, ZKProof, ContentType, LicenseTerms } from './types.js';
export type { C2PAManifest, C2PAAssertion } from './c2pa.js';
export type { OracleAttestationReceipt, ProveHumanAuthInput } from './prover.js';
export type { IssueInput, PaidIssueInput, BatchIssueInput } from './issue.js';
export type { SetLicensePriceInput } from './license.js';
