import { describe, it, expect, vi } from 'vitest';
import type { SorobanRpc } from '@stellar/stellar-sdk';
import { Account, Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import {
  setLicensePrice,
  getLicensePrice,
  purchaseLicense,
  hasLicense,
  getLicenseTimestamp,
} from '../src/license.js';
import { mockSimError } from './mocks/stellar.js';

const TEST_CONTRACT = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';
const CERT_ID = 'b'.repeat(64);
const TOKEN_ADDR = 'CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526';

function makeRpc(retval: xdr.ScVal, overrides: Partial<SorobanRpc.Server> = {}): SorobanRpc.Server {
  const kp = Keypair.random();
  return {
    getAccount: vi.fn().mockResolvedValue(new Account(kp.publicKey(), '1')),
    simulateTransaction: vi.fn().mockResolvedValue({
      id: '1',
      latestLedger: 100,
      result: { retval, auth: [] },
      cost: { cpuInsns: '0', memBytes: '0' },
      stateChanges: [],
      events: [],
      minResourceFee: '100',
      transactionData: new xdr.SorobanTransactionData(),
    }),
    sendTransaction: vi.fn().mockResolvedValue({ status: 'PENDING', hash: 'txhash_lic' }),
    getTransaction: vi.fn().mockResolvedValue({ status: 'SUCCESS', returnValue: retval }),
    ...overrides,
  } as unknown as SorobanRpc.Server;
}

describe('licensing helpers', () => {
  it('validates certId and negative price in setLicensePrice', async () => {
    const keypair = Keypair.random();
    const rpc = makeRpc(xdr.ScVal.scvVoid());

    await expect(
      setLicensePrice(rpc, 'testnet', { certId: 'bad', token: TOKEN_ADDR, price: 100n, keypair }, undefined, TEST_CONTRACT),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

    await expect(
      setLicensePrice(rpc, 'testnet', { certId: CERT_ID, token: TOKEN_ADDR, price: -1n, keypair }, undefined, TEST_CONTRACT),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('throws CONTRACT_ERROR when purchaseLicense simulation fails', async () => {
    const keypair = Keypair.random();
    const rpc = makeRpc(xdr.ScVal.scvVoid(), {
      simulateTransaction: vi.fn().mockResolvedValue(mockSimError()),
    });

    await expect(
      purchaseLicense(rpc, 'testnet', CERT_ID, keypair, undefined, TEST_CONTRACT),
    ).rejects.toMatchObject({ code: 'CONTRACT_ERROR' });
  });

  it('parses getLicensePrice response and returns null on scvVoid', async () => {
    const recipient = Keypair.random().publicKey();
    const termsVal = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('price'), val: nativeToScVal(1000n, { type: 'i128' }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('recipient'), val: Address.fromString(recipient).toScVal() }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('token'), val: Address.fromString(TOKEN_ADDR).toScVal() }),
    ]);

    const rpc = makeRpc(termsVal);
    const terms = await getLicensePrice(rpc, 'testnet', CERT_ID, undefined, TEST_CONTRACT);
    expect(terms).toEqual({ token: TOKEN_ADDR, recipient, price: '1000' });

    const emptyRpc = makeRpc(xdr.ScVal.scvVoid());
    expect(await getLicensePrice(emptyRpc, 'testnet', CERT_ID, undefined, TEST_CONTRACT)).toBeNull();
  });

  it('reads hasLicense and getLicenseTimestamp', async () => {
    const buyer = Keypair.random().publicKey();
    const boolRpc = makeRpc(xdr.ScVal.scvBool(true));
    expect(await hasLicense(boolRpc, 'testnet', CERT_ID, buyer, undefined, TEST_CONTRACT)).toBe(true);

    const tsRpc = makeRpc(xdr.ScVal.scvU64(xdr.Uint64.fromString('1700000000')));
    expect(await getLicenseTimestamp(tsRpc, 'testnet', CERT_ID, buyer, undefined, TEST_CONTRACT)).toBe(1700000000);

    const voidRpc = makeRpc(xdr.ScVal.scvVoid());
    expect(await getLicenseTimestamp(voidRpc, 'testnet', CERT_ID, buyer, undefined, TEST_CONTRACT)).toBeNull();
  });
});
