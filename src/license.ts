import {
  Address,
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  SorobanRpc,
  TimeoutInfinite,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { LicenseTerms } from './types.js';
import { HumonicsError } from './errors.js';
import { CONTRACTS, NETWORK_PASSPHRASE, wrapStellarError } from './stellar.js';
import type { Network } from './stellar.js';

const SIM_KEYPAIR = Keypair.random();
const SIM_ACCOUNT = new Account(SIM_KEYPAIR.publicKey(), '0');

export interface SetLicensePriceInput {
  certId: string;
  token: string;
  price: bigint | number | string;
  recipient?: string;
  keypair: Keypair;
}

function validateCertId(certId: string): void {
  if (!/^[a-f0-9]{64}$/.test(certId)) {
    throw new HumonicsError('INVALID_INPUT', 'certId must be a 64-character hex string');
  }
}

async function submitTx(
  rpc: SorobanRpc.Server,
  network: Network,
  keypair: Keypair,
  operation: xdr.Operation,
  opName: string,
): Promise<string> {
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

    return sendResult.hash;
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, opName);
  }
}

async function simulateCall(
  rpc: SorobanRpc.Server,
  network: Network,
  operation: xdr.Operation,
  opName: string,
): Promise<xdr.ScVal | undefined> {
  try {
    const account = await rpc.getAccount(SIM_KEYPAIR.publicKey()).catch(() => SIM_ACCOUNT);
    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE[network],
    })
      .addOperation(operation)
      .setTimeout(TimeoutInfinite)
      .build();

    const result = await rpc.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(result)) {
      throw new HumonicsError('CONTRACT_ERROR', result.error);
    }

    return (result as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
  } catch (err) {
    if (err instanceof HumonicsError) throw err;
    throw wrapStellarError(err, opName);
  }
}

/**
 * Sets (or clears with `price: 0`) on-chain SAC/USDC licensing terms for a certificate.
 * Must be signed by the certificate issuer.
 */
export async function setLicensePrice(
  rpc: SorobanRpc.Server,
  network: Network,
  input: SetLicensePriceInput,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<string> {
  validateCertId(input.certId);
  const price = BigInt(input.price);
  if (price < 0n) {
    throw new HumonicsError('INVALID_INPUT', 'price must be >= 0');
  }

  const recipient = input.recipient ?? input.keypair.publicKey();
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`setLicensePrice: cert ${input.certId} on ${resolvedContractId}`);

  const op = contract.call(
    'set_license_price',
    xdr.ScVal.scvBytes(Buffer.from(input.certId, 'hex')),
    Address.fromString(input.keypair.publicKey()).toScVal(),
    Address.fromString(input.token).toScVal(),
    nativeToScVal(price, { type: 'i128' }),
    Address.fromString(recipient).toScVal(),
  );

  return submitTx(rpc, network, input.keypair, op, 'setLicensePrice');
}

/**
 * Returns the active on-chain licensing terms for a certificate, or null if not listed.
 */
export async function getLicensePrice(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<LicenseTerms | null> {
  validateCertId(certId);
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`getLicensePrice: cert ${certId}`);

  const op = contract.call(
    'get_license_price',
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
  );
  const returnVal = await simulateCall(rpc, network, op, 'getLicensePrice');
  if (!returnVal || returnVal.switch().name === 'scvVoid') return null;

  const native = scValToNative(returnVal) as Record<string, unknown> | null;
  if (!native) return null;

  return {
    token: String(native['token']),
    recipient: String(native['recipient']),
    price: String(native['price']),
  };
}

/**
 * Purchases an on-chain license for a certified item in the issuer's configured SAC token.
 */
export async function purchaseLicense(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  keypair: Keypair,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<string> {
  validateCertId(certId);
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`purchaseLicense: cert ${certId} by ${keypair.publicKey()}`);

  const op = contract.call(
    'purchase_license',
    Address.fromString(keypair.publicKey()).toScVal(),
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
  );

  return submitTx(rpc, network, keypair, op, 'purchaseLicense');
}

/**
 * Checks whether `buyer` holds an active on-chain license for `certId`.
 */
export async function hasLicense(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  buyer: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<boolean> {
  validateCertId(certId);
  if (!buyer) {
    throw new HumonicsError('INVALID_INPUT', 'buyer address is required');
  }
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`hasLicense: cert ${certId}, buyer ${buyer}`);

  const op = contract.call(
    'has_license',
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
    Address.fromString(buyer).toScVal(),
  );
  const returnVal = await simulateCall(rpc, network, op, 'hasLicense');
  if (!returnVal) return false;
  return Boolean(scValToNative(returnVal));
}

/**
 * Returns the ledger timestamp when `buyer` purchased a license for `certId`, or null.
 */
export async function getLicenseTimestamp(
  rpc: SorobanRpc.Server,
  network: Network,
  certId: string,
  buyer: string,
  debug?: (msg: string) => void,
  contractId?: string,
): Promise<number | null> {
  validateCertId(certId);
  if (!buyer) {
    throw new HumonicsError('INVALID_INPUT', 'buyer address is required');
  }
  const resolvedContractId = contractId ?? CONTRACTS[network].certificateRegistry;
  const contract = new Contract(resolvedContractId);
  debug?.(`getLicenseTimestamp: cert ${certId}, buyer ${buyer}`);

  const op = contract.call(
    'get_license_timestamp',
    xdr.ScVal.scvBytes(Buffer.from(certId, 'hex')),
    Address.fromString(buyer).toScVal(),
  );
  const returnVal = await simulateCall(rpc, network, op, 'getLicenseTimestamp');
  if (!returnVal || returnVal.switch().name === 'scvVoid') return null;
  const native = scValToNative(returnVal);
  return native == null ? null : Number(native);
}
