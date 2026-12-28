import { xdr } from '@stellar/stellar-sdk';
import type { ZKProof } from './types.js';

function fieldToBe32(decOrHex: string): Buffer {
  const v = BigInt(decOrHex);
  const hex = v.toString(16).padStart(64, '0');
  return Buffer.from(hex, 'hex');
}

/**
 * Encodes a snarkjs Groth16 BN254 proof into the 256-byte uncompressed big-endian
 * format expected by the Soroban `groth16_verifier` contract:
 *   pi_a (64B: X || Y) || pi_b (128B: X.c1 || X.c0 || Y.c1 || Y.c0) || pi_c (64B: X || Y)
 */
export function encodeGroth16ProofToBytes(proof: ZKProof): Buffer {
  const piA = Buffer.concat([fieldToBe32(proof.pi_a[0]), fieldToBe32(proof.pi_a[1])]);
  // snarkjs G2 coordinates are [[x_c0, x_c1], [y_c0, y_c1]]; Ethereum/Soroban expects c1 || c0
  const piB = Buffer.concat([
    fieldToBe32(proof.pi_b[0][1]),
    fieldToBe32(proof.pi_b[0][0]),
    fieldToBe32(proof.pi_b[1][1]),
    fieldToBe32(proof.pi_b[1][0]),
  ]);
  const piC = Buffer.concat([fieldToBe32(proof.pi_c[0]), fieldToBe32(proof.pi_c[1])]);
  return Buffer.concat([piA, piB, piC]);
}

/**
 * Encodes HumanAuth public signals
 * `[humanCommitment, contentHash, timestamp, nullifier?, oracleAx?, oracleAy?]`
 * into Soroban `Vec<Val>` compatible with `CertificateRegistry` and `Groth16Verifier`.
 */
export function encodePublicSignalsToScVals(
  humanCommitmentHexOrDec: string,
  contentHashHex: string,
  timestamp: number,
  nullifier?: string,
  oracleAx?: string,
  oracleAy?: string,
): xdr.ScVal[] {
  const toBuf = (val: string) =>
    val.startsWith('0x') || /^[a-f0-9]{64}$/i.test(val)
      ? Buffer.from(val.replace(/^0x/, '').padStart(64, '0'), 'hex')
      : fieldToBe32(val);

  const vals: xdr.ScVal[] = [
    xdr.ScVal.scvBytes(toBuf(humanCommitmentHexOrDec)),
    xdr.ScVal.scvBytes(Buffer.from(contentHashHex, 'hex')),
    xdr.ScVal.scvU64(xdr.Uint64.fromString(String(timestamp))),
  ];

  if (nullifier !== undefined) {
    vals.push(xdr.ScVal.scvBytes(toBuf(nullifier)));
  }

  if (oracleAx !== undefined && oracleAy !== undefined) {
    vals.push(xdr.ScVal.scvBytes(fieldToBe32(oracleAx)));
    vals.push(xdr.ScVal.scvBytes(fieldToBe32(oracleAy)));
  }

  return vals;
}
