import * as snarkjs from 'snarkjs';
import type { ZKProof } from './types.js';

const BN254_FR_MODULUS = BigInt(
  '0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001',
);

export interface OracleAttestationReceipt {
  nonce: string;
  timestamp: number;
  providerId: number;
  oracleAx: string;
  oracleAy: string;
  signature: {
    r8x: string;
    r8y: string;
    s: string;
  };
}

export interface ProveHumanAuthInput {
  receipt: OracleAttestationReceipt;
  did: string;
  contentHash: string;
  biometricHash: string;
  deviceBinding: string;
  wasmPath: string;
  zkeyPath: string;
}

function toBn254FieldDecimal(hexOrUtf8: string): string {
  const hex = /^[a-f0-9]+$/i.test(hexOrUtf8.replace(/^0x/, ''))
    ? hexOrUtf8.replace(/^0x/, '')
    : Buffer.from(hexOrUtf8, 'utf8').toString('hex');
  const val = BigInt(`0x${hex || '0'}`) % BN254_FR_MODULUS;
  return val.toString();
}

/**
 * Generates a Groth16 BN254 proof locally using `snarkjs` from an oracle
 * `AttestationReceipt` and the creator's private inputs.
 */
export async function generateHumanAuthProof(
  input: ProveHumanAuthInput,
): Promise<{ proof: ZKProof; publicSignals: string[] }> {
  const circuitInputs = {
    oracleAx: input.receipt.oracleAx,
    oracleAy: input.receipt.oracleAy,
    biometricHash: toBn254FieldDecimal(input.biometricHash),
    deviceBinding: toBn254FieldDecimal(input.deviceBinding),
    oracleSignatureR8: [input.receipt.signature.r8x, input.receipt.signature.r8y],
    oracleSignatureS: input.receipt.signature.s,
    did: toBn254FieldDecimal(input.did),
    nonce: toBn254FieldDecimal(input.receipt.nonce),
    providerCode: String(input.receipt.providerId),
    contentHash: toBn254FieldDecimal(input.contentHash),
    timestamp: String(input.receipt.timestamp),
  };

  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    circuitInputs,
    input.wasmPath,
    input.zkeyPath,
  );

  return {
    proof: proof as ZKProof,
    publicSignals: publicSignals as string[],
  };
}
