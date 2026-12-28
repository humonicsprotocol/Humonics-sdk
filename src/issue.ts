import { z } from 'zod';
import {
  Contract,
  SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
  TimeoutInfinite,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Keypair } from '@stellar/stellar-sdk';
import type { Certificate, ZKProof, ContentType } from './types.js';
import { HumonicsError } from './errors.js';
import { wrapStellarError, CONTRACTS, NETWORK_PASSPHRASE } from './stellar.js';
import type { Network } from './stellar.js';
import { encodeGroth16ProofToBytes, encodePublicSignalsToScVals } from './groth16.js';

const IssueInputSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  zkProof: z.object({
    pi_a: z.array(z.string()),
    pi_b: z.array(z.array(z.string())),
    pi_c: z.array(z.string()),
    protocol: z.string(),
    curve: z.string(),
  }),
  did: z.string().startsWith('did:stellar:'),
  contentType: z.enum(['text', 'code', 'art', 'audio', 'video']),
});

export interface IssueInput {
  contentHash: string;
  zkProof: ZKProof;
  publicSignals?: string[];
  did: string;
  contentType: ContentType;
  keypair: Keypair;
}

export interface PaidIssueInput extends IssueInput {
  expiresAt?: number;
  c2paHash?: string;
}

export interface BatchIssueInput {
  contentHash: string;
  zkProof: ZKProof;
  publicSignals?: string[];
  did: string;
  contentType: ContentType;
  expiresAt?: number;
  c2paHash?: string;
}

function validateProofLocally(proof: ZKProof): void {
  if (!proof.pi_a.length || !proof.pi_b.length || !proof.pi_c.length) {
    throw new HumonicsError('INVALID_PROOF', 'zkProof is missing required fields');
  }
  if (proof.protocol !== 'groth16') {
    throw new HumonicsError('INVALID_PROOF', `Unsupported proof protocol: ${proof.protocol}`);
  }
}

async function submitContractCall(
  rpc: SorobanRpc.Server,
  network: Network,
  keypair: Keypair,
  operation: xdr.Operation,
  opName: string,
): Promise<{ hash: string; returnValue?: xdr.ScVal }> {
  try {
    const account = await rpc.getAccount(keypair.publicKey());
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(operation)
      .setTimeout(TimeoutInfinite)
      .build();

    const simResult = await rpc.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(simResult)) {
      throw new HumonicsError('CONTRACT_ERROR', simResult.error);
    }

    const preparedTx = SorobanRpc.assembleTransaction(tx, simResult).build();
    preparedTx.sign(keypair);

    const sendResult = await rpc.sendTransaction(preparedTx);
    if (sendResult.status === 'ERROR') {
      throw new HumonicsError('CONTRACT_ERROR', `Transaction failed: ${sendResult.errorResult}`);
    }

    let getResult = await rpc.getTransaction(sendResult.hash);
    while (getResult.status === SorobanRpc.Api.GetTransactionStatus.NOT_FOUND) {
      await new Promise((r) => setTimeout(r, 1000));
      getResult = await rpc.getTransaction(sendResult.hash);
    }

    if (getResult.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      throw new HumonicsError('CONTRACT_ERROR', `Transaction not successful: ${getResult.status}`);
    }

    return { hash: sendResult.hash, returnValue: getResult.returnValue };
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, opName);
  }
}

function buildSignalVals(contentHash: string, publicSignals?: string[]): xdr.ScVal[] {
  const commitment = publicSignals?.[0] ?? '0';
  const timestamp = publicSignals?.[2] ? Number(publicSignals[2]) : Math.floor(Date.now() / 1000);
  return encodePublicSignalsToScVals(
    commitment,
    contentHash,
    timestamp,
    publicSignals?.[3],
    publicSignals?.[4],
    publicSignals?.[5],
  );
}

function toCertResult(
  input: { contentHash: string; did: string; contentType: ContentType },
  txHash: string,
  retval?: xdr.ScVal,
): Certificate {
  if (!retval) throw new HumonicsError('CONTRACT_ERROR', 'No return value from contract');
  const native = scValToNative(retval);
  if (typeof native === 'string' || Buffer.isBuffer(native) || native instanceof Uint8Array) {
    const id = typeof native === 'string' ? native : Buffer.from(native).toString('hex');
    return {
      id,
      contentHash: input.contentHash,
      did: input.did,
      contentType: input.contentType,
      issuedAt: Math.floor(Date.now() / 1000),
      txHash,
      revoked: false,
    };
  }
  const r = native as Record<string, unknown>;
  return {
    id: String(r['id']),
    contentHash: input.contentHash,
    did: input.did,
    contentType: input.contentType,
    issuedAt: Number(r['issued_at'] ?? Math.floor(Date.now() / 1000)),
    txHash,
    revoked: false,
  };
}

export async function issue(
  rpc: SorobanRpc.Server,
  network: Network,
  input: IssueInput,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<Certificate> {
  const parsed = IssueInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid issue input: ${parsed.error.message}`);
  }
  validateProofLocally(input.zkProof);

  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`issue: submitting to contract ${resolvedContractId}`);

  const op = contract.call(
    'issue_certificate',
    xdr.ScVal.scvBytes(Buffer.from(input.contentHash, 'hex')),
    xdr.ScVal.scvBytes(encodeGroth16ProofToBytes(input.zkProof)),
    xdr.ScVal.scvVec(buildSignalVals(input.contentHash, input.publicSignals)),
    xdr.ScVal.scvString(input.did),
    xdr.ScVal.scvSymbol(input.contentType),
  );

  const { hash, returnValue } = await submitContractCall(rpc, network, input.keypair, op, 'issue');
  return toCertResult(input, hash, returnValue);
}

/**
 * Issues a certificate with optional expiration, C2PA manifest hash, and
 * automatic XLM/USDC SAC protocol fee payment.
 */
export async function issuePaid(
  rpc: SorobanRpc.Server,
  network: Network,
  input: PaidIssueInput,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<Certificate> {
  const parsed = IssueInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid issue input: ${parsed.error.message}`);
  }
  validateProofLocally(input.zkProof);

  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`issuePaid: submitting to contract ${resolvedContractId}`);

  const c2paBuf = input.c2paHash
    ? Buffer.from(input.c2paHash, 'hex')
    : Buffer.alloc(32, 0);

  const op = contract.call(
    'issue_certificate_paid',
    xdr.ScVal.scvAddress(input.keypair.publicKey() as unknown as xdr.ScAddress),
    xdr.ScVal.scvBytes(Buffer.from(input.contentHash, 'hex')),
    xdr.ScVal.scvBytes(encodeGroth16ProofToBytes(input.zkProof)),
    xdr.ScVal.scvVec(buildSignalVals(input.contentHash, input.publicSignals)),
    xdr.ScVal.scvString(input.did),
    xdr.ScVal.scvSymbol(input.contentType),
    xdr.ScVal.scvU64(xdr.Uint64.fromString(String(input.expiresAt ?? 0))),
    xdr.ScVal.scvBytes(c2paBuf),
  );

  const { hash, returnValue } = await submitContractCall(rpc, network, input.keypair, op, 'issuePaid');
  return toCertResult(input, hash, returnValue);
}

/**
 * Batch-issues up to 20 certificates in a single Soroban transaction.
 */
export async function issueBatch(
  rpc: SorobanRpc.Server,
  network: Network,
  items: BatchIssueInput[],
  keypair: Keypair,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<string[]> {
  if (items.length === 0 || items.length > 20) {
    throw new HumonicsError('INVALID_INPUT', 'Batch must contain between 1 and 20 items');
  }
  for (const item of items) {
    const parsed = IssueInputSchema.safeParse(item);
    if (!parsed.success) {
      throw new HumonicsError('INVALID_INPUT', `Invalid batch item: ${parsed.error.message}`);
    }
    validateProofLocally(item.zkProof);
  }

  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`issueBatch: submitting ${items.length} items to ${resolvedContractId}`);

  const scItems = items.map((item) =>
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('c2pa_hash'), val: xdr.ScVal.scvBytes(item.c2paHash ? Buffer.from(item.c2paHash, 'hex') : Buffer.alloc(32, 0)) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('content_hash'), val: xdr.ScVal.scvBytes(Buffer.from(item.contentHash, 'hex')) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('content_type'), val: xdr.ScVal.scvSymbol(item.contentType) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('did'), val: xdr.ScVal.scvString(item.did) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('expires_at'), val: xdr.ScVal.scvU64(xdr.Uint64.fromString(String(item.expiresAt ?? 0))) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('public_signals'), val: xdr.ScVal.scvVec(buildSignalVals(item.contentHash, item.publicSignals)) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('zk_proof'), val: xdr.ScVal.scvBytes(encodeGroth16ProofToBytes(item.zkProof)) }),
    ]),
  );

  const op = contract.call('issue_batch', xdr.ScVal.scvVec(scItems));
  const { returnValue } = await submitContractCall(rpc, network, keypair, op, 'issueBatch');
  if (!returnValue) return [];
  const native = scValToNative(returnValue) as unknown[];
  return native.map((id) =>
    Buffer.isBuffer(id) || id instanceof Uint8Array ? Buffer.from(id).toString('hex') : String(id),
  );
}

export async function revoke(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  keypair: Keypair,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<void> {
  if (!certId) {
    throw new HumonicsError('INVALID_INPUT', 'certId is required');
  }
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`revoke: revoking cert ${certId}`);

  const op = contract.call(
    'revoke_certificate',
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
    xdr.ScVal.scvSymbol('revoked'),
  );
  await submitContractCall(rpc, network, keypair, op, 'revoke');
}

export async function revokeByIssuer(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  keypair: Keypair,
  reason = 'revoked',
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<void> {
  if (!certId) {
    throw new HumonicsError('INVALID_INPUT', 'certId is required');
  }
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`revokeByIssuer: revoking cert ${certId}`);

  const op = contract.call(
    'revoke_by_issuer',
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
    xdr.ScVal.scvAddress(keypair.publicKey() as unknown as xdr.ScAddress),
    xdr.ScVal.scvSymbol(reason),
  );
  await submitContractCall(rpc, network, keypair, op, 'revokeByIssuer');
}
