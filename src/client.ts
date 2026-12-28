import type { Keypair } from '@stellar/stellar-sdk';
import type { VerificationResult, Certificate, ZKProof, ContentType } from './types.js';
import { createRpcClient, createHorizonClient } from './stellar.js';
import type { Network } from './stellar.js';
import { verify, verifyC2pa, batchVerify, getCertificate, getCertificatesByDid } from './verify.js';
import {
  issue,
  issuePaid,
  issueBatch,
  revoke,
  revokeByIssuer,
  type PaidIssueInput,
  type BatchIssueInput,
} from './issue.js';
import { generateHumanAuthProof, type OracleAttestationReceipt } from './prover.js';
import {
  setLicensePrice,
  getLicensePrice,
  purchaseLicense,
  hasLicense,
  getLicenseTimestamp,
  type SetLicensePriceInput,
} from './license.js';
import type { LicenseTerms } from './types.js';

export interface HumonicsClientConfig {
  network: Network;
  rpcUrl?: string;
  horizonUrl?: string;
  /** Optional debug callback — never logs to console internally */
  debug?: (msg: string) => void;
}

export class HumonicsClient {
  private readonly network: Network;
  private readonly rpc: ReturnType<typeof createRpcClient>;
  private readonly debug?: (msg: string) => void;

  constructor(config: HumonicsClientConfig) {
    this.network = config.network;
    this.rpc = createRpcClient(config.network, config.rpcUrl);
    createHorizonClient(config.network, config.horizonUrl);
    this.debug = config.debug;
  }

  verify(contentHash: string): Promise<VerificationResult> {
    return verify(this.rpc, this.network, contentHash, this.debug);
  }

  verifyC2pa(c2paHash: string): Promise<VerificationResult> {
    return verifyC2pa(this.rpc, this.network, c2paHash, this.debug);
  }

  getCertificate(certId: string): Promise<Certificate | null> {
    return getCertificate(this.rpc, this.network, certId, this.debug);
  }

  getCertificatesByDid(did: string): Promise<string[]> {
    return getCertificatesByDid(this.rpc, this.network, did, this.debug);
  }

  batchVerify(contentHashes: string[]): Promise<VerificationResult[]> {
    return batchVerify(this.rpc, this.network, contentHashes, this.debug);
  }

  issue(input: {
    contentHash: string;
    zkProof: ZKProof;
    publicSignals?: string[];
    did: string;
    contentType: ContentType;
    keypair: Keypair;
  }): Promise<Certificate> {
    return issue(this.rpc, this.network, input, this.debug);
  }

  issuePaid(input: PaidIssueInput): Promise<Certificate> {
    return issuePaid(this.rpc, this.network, input, this.debug);
  }

  issueBatch(items: BatchIssueInput[], keypair: Keypair): Promise<string[]> {
    return issueBatch(this.rpc, this.network, items, keypair, this.debug);
  }

  async proveAndIssue(input: {
    receipt: OracleAttestationReceipt;
    contentHash: string;
    contentType: ContentType;
    biometricHash: string;
    deviceBinding: string;
    wasmPath: string;
    zkeyPath: string;
    keypair: Keypair;
    expiresAt?: number;
    c2paHash?: string;
  }): Promise<Certificate> {
    const did = `did:stellar:${input.keypair.publicKey()}`;
    const { proof, publicSignals } = await generateHumanAuthProof({
      receipt: input.receipt,
      did,
      contentHash: input.contentHash,
      biometricHash: input.biometricHash,
      deviceBinding: input.deviceBinding,
      wasmPath: input.wasmPath,
      zkeyPath: input.zkeyPath,
    });

    if (input.expiresAt !== undefined || input.c2paHash !== undefined) {
      return issuePaid(
        this.rpc,
        this.network,
        {
          contentHash: input.contentHash,
          zkProof: proof,
          publicSignals,
          did,
          contentType: input.contentType,
          keypair: input.keypair,
          expiresAt: input.expiresAt,
          c2paHash: input.c2paHash,
        },
        this.debug,
      );
    }

    return issue(
      this.rpc,
      this.network,
      {
        contentHash: input.contentHash,
        zkProof: proof,
        publicSignals,
        did,
        contentType: input.contentType,
        keypair: input.keypair,
      },
      this.debug,
    );
  }

  revoke(certId: string, keypair: Keypair): Promise<void> {
    return revoke(this.rpc, this.network, certId, keypair, this.debug);
  }

  revokeByIssuer(certId: string, keypair: Keypair, reason?: string): Promise<void> {
    return revokeByIssuer(this.rpc, this.network, certId, keypair, reason, this.debug);
  }

  setLicensePrice(input: SetLicensePriceInput): Promise<string> {
    return setLicensePrice(this.rpc, this.network, input, this.debug);
  }

  getLicensePrice(certId: string): Promise<LicenseTerms | null> {
    return getLicensePrice(this.rpc, this.network, certId, this.debug);
  }

  purchaseLicense(certId: string, keypair: Keypair): Promise<string> {
    return purchaseLicense(this.rpc, this.network, certId, keypair, this.debug);
  }

  hasLicense(certId: string, buyer: string): Promise<boolean> {
    return hasLicense(this.rpc, this.network, certId, buyer, this.debug);
  }

  getLicenseTimestamp(certId: string, buyer: string): Promise<number | null> {
    return getLicenseTimestamp(this.rpc, this.network, certId, buyer, this.debug);
  }
}
