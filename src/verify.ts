import { z } from 'zod';
import {
  Contract,
  SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
  TimeoutInfinite,
  Account,
  scValToNative,
  xdr,
  Keypair,
} from '@stellar/stellar-sdk';
import type { VerificationResult, Certificate } from './types.js';
import { HumonicsError } from './errors.js';
import { wrapStellarError, CONTRACTS, NETWORK_PASSPHRASE } from './stellar.js';
import type { Network } from './stellar.js';

const ContentHashSchema = z.string().regex(/^[a-f0-9]{64}$/, 'Must be a SHA-256 hex string');

// Ephemeral read-only keypair for simulation — never used to sign real transactions
const SIM_KEYPAIR = Keypair.random();
// Fallback account used when RPC is unavailable (simulation only)
const SIM_ACCOUNT = new Account(SIM_KEYPAIR.publicKey(), '0');

function parseCertificate(raw: unknown): Certificate {
  // scValToNative may return a JSON string, a Soroban enum tuple ['Certified'|'Revoked', cert], or a plain object
  let obj: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  let enumRevoked: boolean | undefined;
  if (Array.isArray(obj) && obj.length === 2 && typeof obj[0] === 'string') {
    enumRevoked = obj[0] === 'Revoked';
    obj = obj[1];
  }
  const r = obj as Record<string, unknown>;
  const idRaw = r['id'];
  const hashRaw = r['content_hash'] ?? r['contentHash'] ?? '';
  return {
    id: Buffer.isBuffer(idRaw) || idRaw instanceof Uint8Array ? Buffer.from(idRaw).toString('hex') : String(idRaw),
    contentHash: Buffer.isBuffer(hashRaw) || hashRaw instanceof Uint8Array ? Buffer.from(hashRaw).toString('hex') : String(hashRaw),
    did: String(r['did'] ?? ''),
    contentType: String(r['content_type'] ?? r['contentType'] ?? 'text') as Certificate['contentType'],
    issuedAt: Number(r['issued_at'] ?? r['issuedAt'] ?? 0),
    txHash: String(r['tx_hash'] ?? r['txHash'] ?? ''),
    revoked: enumRevoked ?? Boolean(r['revoked'] ?? r['revoked_at'] != null),
  };
}

export async function verify(
  rpc: SorobanRpc.Server,
  network: Network,
  contentHash: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<VerificationResult> {
  const parsed = ContentHashSchema.safeParse(contentHash);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid contentHash: ${parsed.error.message}`);
  }

  const resolvedContractId = contractId ?? CONTRACTS[network].verificationGateway;
  const contract = new Contract(resolvedContractId);

  try {
    // Build a minimal transaction for simulation (read-only, never submitted)
    const account = await rpc.getAccount(SIM_KEYPAIR.publicKey()).catch(() => SIM_ACCOUNT);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(contract.call('verify', xdr.ScVal.scvBytes(Buffer.from(contentHash, 'hex'))))
      .setTimeout(TimeoutInfinite)
      .build();

    const result = await rpc.simulateTransaction(tx);

    if (SorobanRpc.Api.isSimulationError(result)) {
      if (result.error.includes('NotFound') || result.error.includes('not_certified')) {
        return { certified: false };
      }
      throw new HumonicsError('CONTRACT_ERROR', result.error);
    }

    const returnVal = (result as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!returnVal) return { certified: false };

    const native = scValToNative(returnVal);
    if (Array.isArray(native) && native[0] === 'NotCertified') {
      return { certified: false };
    }
    const cert = parseCertificate(native);

    return cert.revoked
      ? { certified: true, certificate: cert, revoked: true }
      : { certified: true, certificate: cert };
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, 'verify');
  }
}

export async function getCertificate(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<Certificate | null> {
  const parsed = ContentHashSchema.safeParse(certId);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid certId: ${parsed.error.message}`);
  }

  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);

  debug?.(`getCertificate: querying ${resolvedContractId} for ${certId}`);

  try {
    const account = await rpc.getAccount(SIM_KEYPAIR.publicKey()).catch(() => SIM_ACCOUNT);

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(contract.call('get_certificate', xdr.ScVal.scvBytes(Buffer.from(certId, 'hex'))))
      .setTimeout(TimeoutInfinite)
      .build();

    const result = await rpc.simulateTransaction(tx);

    if (SorobanRpc.Api.isSimulationError(result)) {
      throw new HumonicsError('CONTRACT_ERROR', result.error);
    }

    const returnVal = (result as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!returnVal || returnVal.switch().name === 'scvVoid') return null;

    const native = scValToNative(returnVal);
    if (native == null) return null;

    return parseCertificate(native);
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, 'getCertificate');
  }
}

export async function verifyC2pa(
  rpc: SorobanRpc.Server,
  network: Network,
  c2paHash: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<VerificationResult> {
  const parsed = ContentHashSchema.safeParse(c2paHash);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid c2paHash: ${parsed.error.message}`);
  }

  const resolvedContractId = contractId ?? CONTRACTS[network].verificationGateway;
  const contract = new Contract(resolvedContractId);
  debug?.(`verifyC2pa: querying ${resolvedContractId}`);

  try {
    const account = await rpc.getAccount(SIM_KEYPAIR.publicKey()).catch(() => SIM_ACCOUNT);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(contract.call('verify_c2pa', xdr.ScVal.scvBytes(Buffer.from(c2paHash, 'hex'))))
      .setTimeout(TimeoutInfinite)
      .build();

    const result = await rpc.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(result)) {
      throw new HumonicsError('CONTRACT_ERROR', result.error);
    }

    const returnVal = (result as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!returnVal) return { certified: false };

    const native = scValToNative(returnVal);
    if (Array.isArray(native) && native[0] === 'NotCertified') {
      return { certified: false };
    }
    const cert = parseCertificate(native);
    return cert.revoked
      ? { certified: true, certificate: cert, revoked: true }
      : { certified: true, certificate: cert };
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, 'verifyC2pa');
  }
}

export async function getCertificatesByDid(
  rpc: SorobanRpc.Server,
  network: Network,
  did: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<string[]> {
  if (!did) {
    throw new HumonicsError('INVALID_INPUT', 'did is required');
  }

  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`getCertificatesByDid: querying ${resolvedContractId}`);

  try {
    const account = await rpc.getAccount(SIM_KEYPAIR.publicKey()).catch(() => SIM_ACCOUNT);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(contract.call('get_certificates_by_did', xdr.ScVal.scvString(did)))
      .setTimeout(TimeoutInfinite)
      .build();

    const result = await rpc.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(result)) {
      throw new HumonicsError('CONTRACT_ERROR', result.error);
    }

    const returnVal = (result as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!returnVal) return [];
    const native = scValToNative(returnVal) as unknown[];
    return native.map((id) =>
      Buffer.isBuffer(id) || id instanceof Uint8Array ? Buffer.from(id).toString('hex') : String(id),
    );
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, 'getCertificatesByDid');
  }
}

export async function batchVerify(
  rpc: SorobanRpc.Server,
  network: Network,
  contentHashes: string[],
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<VerificationResult[]> {
  if (contentHashes.length === 0) return [];

  const schema = z.array(ContentHashSchema).min(1).max(100);
  const parsed = schema.safeParse(contentHashes);
  if (!parsed.success) {
    throw new HumonicsError('INVALID_INPUT', `Invalid contentHashes: ${parsed.error.message}`);
  }

  debug?.(`batchVerify: ${contentHashes.length} hashes`);

  return Promise.all(contentHashes.map((h) => verify(rpc, network, h, debug, contractId)));
}
