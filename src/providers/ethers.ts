import { ethers } from 'ethers';
import type { WalletProvider, TypedDataDomain, TypedDataField, TransactionRequest, TransactionResponse } from '../wallet-provider';

const REDACTED = '[redacted]';
const TRUNCATED = '[truncated]';
const UNREADABLE = '[unreadable]';
const MAX_DEPTH = 32;
const MAX_NODES = 10_000;
const MAX_BINARY_INSPECT_BYTES = 1024 * 1024;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const DANGEROUS_FN_KEYS = new Set<PropertyKey>([
  'toJSON',
  'toString',
  'valueOf',
  Symbol.toPrimitive,
  INSPECT_CUSTOM,
]);

function defineSafeProperty(target: object, key: PropertyKey, value: unknown, enumerable: boolean): void {
  Object.defineProperty(target, key, {
    value,
    enumerable,
    writable: true,
    configurable: true,
  });
}

function safeReadGetter(target: object, key: PropertyKey): unknown {
  try {
    return Reflect.get(target, key, target);
  } catch {
    return UNREADABLE;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('hex');
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function scrubKeyFromError<T>(err: T, privateKey: string): T {
  const trimmed = privateKey.trim();
  if (!trimmed) return err;
  const bare = trimmed.replace(/^0x/i, '');
  const isHexKey = /^[0-9a-f]{64}$/i.test(bare);
  const needles = isHexKey ? [`0x${bare}`, bare] : [privateKey, trimmed];
  const hexBareLower = isHexKey ? bare.toLowerCase() : null;
  const re = new RegExp(needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const scrubString = (s: string): string => s.replace(re, REDACTED);
  const scrubKey = (key: PropertyKey): PropertyKey => {
    if (typeof key === 'string') return scrubString(key);
    if (typeof key === 'symbol' && typeof key.description === 'string') {
      const next = scrubString(key.description);
      if (next !== key.description) return Symbol(next);
    }
    return key;
  };
  const scrubBinary = (item: ArrayBuffer | ArrayBufferView): unknown => {
    const bytes = item instanceof ArrayBuffer
      ? new Uint8Array(item)
      : new Uint8Array(item.buffer, item.byteOffset, item.byteLength);
    if (bytes.byteLength > MAX_BINARY_INSPECT_BYTES) return TRUNCATED;
    const utf8 = new TextDecoder().decode(bytes);
    const scrubbedUtf8 = scrubString(utf8);
    if (scrubbedUtf8 !== utf8) return scrubbedUtf8;
    if (hexBareLower && bytes.byteLength >= 32 && bytesToHex(bytes).includes(hexBareLower)) {
      return REDACTED;
    }
    if (item instanceof ArrayBuffer) return item.slice(0);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(item)) return Buffer.from(bytes);
    return new Uint8Array(bytes);
  };

  const seen = new WeakMap<object, unknown>();
  let visitedNodes = 0;

  const copyOwnProperties = (
    src: object,
    dst: object,
    depth: number,
    visitedKeys: Set<PropertyKey>,
    skipArrayIndices = false,
  ): void => {
    for (const key of Reflect.ownKeys(src)) {
      if (skipArrayIndices && typeof key === 'string') {
        const idx = Number(key);
        if (key === 'length' || (Number.isInteger(idx) && idx >= 0 && String(idx) === key)) continue;
      }
      visitedKeys.add(key);
      const desc = Object.getOwnPropertyDescriptor(src, key);
      if (!desc) continue;
      const safeKey = scrubKey(key);
      if ('value' in desc) {
        if (DANGEROUS_FN_KEYS.has(key) && typeof desc.value === 'function') continue;
        defineSafeProperty(dst, safeKey, scrub(desc.value, depth + 1), Boolean(desc.enumerable));
      } else if (typeof desc.get === 'function') {
        const rawVal = safeReadGetter(src, key);
        if (DANGEROUS_FN_KEYS.has(key) && typeof rawVal === 'function') continue;
        defineSafeProperty(dst, safeKey, scrub(rawVal, depth + 1), Boolean(desc.enumerable));
      }
    }
  };

  const materializeProtoGetters = (
    src: object,
    dst: object,
    depth: number,
    visitedKeys: Set<PropertyKey>,
    scrubProtoErrorFields: boolean,
  ): void => {
    let cursor = Object.getPrototypeOf(src);
    while (cursor && cursor !== Object.prototype) {
      for (const key of Reflect.ownKeys(cursor)) {
        if (key === 'constructor' || visitedKeys.has(key)) continue;
        const desc = Object.getOwnPropertyDescriptor(cursor, key);
        if (!desc) continue;
        if (typeof desc.get === 'function') {
          visitedKeys.add(key);
          const rawVal = safeReadGetter(src, key);
          if (DANGEROUS_FN_KEYS.has(key) && typeof rawVal === 'function') continue;
          const safeKey = scrubKey(key);
          defineSafeProperty(dst, safeKey, scrub(rawVal, depth + 1), Boolean(desc.enumerable));
        } else if (
          scrubProtoErrorFields &&
          (key === 'name' || key === 'message' || key === 'stack') &&
          'value' in desc &&
          typeof desc.value === 'string'
        ) {
          visitedKeys.add(key);
          const scrubbed = scrubString(desc.value);
          if (scrubbed !== desc.value) {
            defineSafeProperty(dst, key, scrubbed, Boolean(desc.enumerable));
          }
        }
      }
      cursor = Object.getPrototypeOf(cursor);
    }
  };

  const scrub = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return scrubString(v);
    if (typeof v === 'symbol') return scrubKey(v);
    if (typeof v === 'function') return '[Function]';
    if (!v || typeof v !== 'object') return v;
    if (seen.has(v)) return seen.get(v);
    // Never return an unsanitized subtree when traversal depth or node budget is exhausted.
    if (depth > MAX_DEPTH || ++visitedNodes > MAX_NODES) return TRUNCATED;

    if (v instanceof String) return scrubString(v.valueOf());
    if (v instanceof Number || v instanceof Boolean) return v.valueOf();
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return scrubBinary(v);
    if (v instanceof Date) return new Date(v.getTime());
    if (v instanceof RegExp) {
      const scrubbed = scrubString(v.source);
      return scrubbed !== v.source ? scrubString(v.toString()) : new RegExp(v.source, v.flags);
    }
    if (v instanceof URL) {
      const scrubbed = scrubString(v.href);
      return scrubbed !== v.href ? scrubbed : new URL(v.href);
    }
    if (v instanceof URLSearchParams) {
      const out = new URLSearchParams();
      seen.set(v, out);
      for (const [k, val] of v.entries()) out.append(scrubString(k), scrubString(val));
      return out;
    }
    if (typeof Headers !== 'undefined' && v instanceof Headers) {
      const out: Record<string, string> = {};
      seen.set(v, out);
      v.forEach((val, k) => {
        defineSafeProperty(out, scrubString(k), scrubString(val), true);
      });
      return out;
    }
    if (v instanceof Map) {
      const out = new Map();
      seen.set(v, out);
      for (const [k, val] of v.entries()) out.set(scrub(k, depth + 1), scrub(val, depth + 1));
      return out;
    }
    if (v instanceof Set) {
      const out = new Set();
      seen.set(v, out);
      for (const val of v.values()) out.add(scrub(val, depth + 1));
      return out;
    }

    if (v instanceof Error) {
      const clone = Object.create(Object.getPrototypeOf(v)) as Error;
      // Register before traversing so cyclic Error graphs resolve to the sanitized clone.
      seen.set(v, clone);
      const visitedKeys = new Set<PropertyKey>();
      copyOwnProperties(v, clone, depth, visitedKeys);
      materializeProtoGetters(v, clone, depth, visitedKeys, true);
      const cloneRecord = clone as unknown as Record<PropertyKey, unknown>;
      if ('toJSON' in clone && typeof cloneRecord.toJSON === 'function') {
        defineSafeProperty(clone, 'toJSON', undefined, false);
      }
      if (INSPECT_CUSTOM in clone && typeof cloneRecord[INSPECT_CUSTOM] === 'function') {
        defineSafeProperty(clone, INSPECT_CUSTOM, undefined, false);
      }
      if (Symbol.toPrimitive in clone && typeof cloneRecord[Symbol.toPrimitive] === 'function') {
        defineSafeProperty(clone, Symbol.toPrimitive, undefined, false);
      }
      if (clone.toString !== Error.prototype.toString) {
        defineSafeProperty(clone, 'toString', Error.prototype.toString, false);
      }
      return clone;
    }

    if (Array.isArray(v)) {
      const out = new Array(v.length);
      seen.set(v, out);
      for (let i = 0; i < v.length; i++) {
        if (!(i in v)) continue;
        const desc = Object.getOwnPropertyDescriptor(v, i);
        if (desc && !('value' in desc)) {
          if (typeof desc.get === 'function') out[i] = scrub(safeReadGetter(v, i), depth + 1);
        } else {
          out[i] = scrub(v[i], depth + 1);
        }
      }
      copyOwnProperties(v, out, depth, new Set<PropertyKey>(), true);
      return out;
    }

    const proto = Object.getPrototypeOf(v);
    const out: Record<PropertyKey, unknown> = proto === null ? Object.create(null) : {};
    seen.set(v, out);
    const visitedKeys = new Set<PropertyKey>();
    copyOwnProperties(v, out, depth, visitedKeys);
    if (proto && proto !== Object.prototype) {
      materializeProtoGetters(v, out, depth, visitedKeys, false);
    }
    return out;
  };
  return scrub(err, 0) as T;
}

/**
 * Wallet provider backed by a raw private key via ethers.js.
 * This is the default provider — zero behavior change from pre-abstraction SDK.
 */
export class EthersWalletProvider implements WalletProvider {
  private readonly wallet: ethers.Wallet;

  constructor(privateKey: string, provider: ethers.Provider) {
    try {
      this.wallet = new ethers.Wallet(privateKey, provider);
    } catch {
      throw new TypeError('Invalid wallet private key.');
    }
  }

  get address(): string {
    return this.wallet.address;
  }

  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>
  ): Promise<string> {
    try {
      return await this.wallet.signTypedData(domain, types, value);
    } catch (err) {
      throw scrubKeyFromError(err, this.wallet.privateKey);
    }
  }

  async sendTransaction(tx: TransactionRequest): Promise<TransactionResponse> {
    try {
      const resp = await this.wallet.sendTransaction({
        to: tx.to,
        value: tx.value,
        data: tx.data,
        gasLimit: tx.gasLimit,
      });
      return {
        hash: resp.hash,
        wait: async () => {
          try {
            const receipt = await resp.wait();
            return { status: receipt?.status ?? 0 };
          } catch (err) {
            throw scrubKeyFromError(err, this.wallet.privateKey);
          }
        },
      };
    } catch (err) {
      throw scrubKeyFromError(err, this.wallet.privateKey);
    }
  }

  async getBalance(): Promise<bigint> {
    const provider = this.wallet.provider;
    if (!provider) throw new Error('No provider connected');
    try {
      return await provider.getBalance(this.wallet.address);
    } catch (err) {
      throw scrubKeyFromError(err, this.wallet.privateKey);
    }
  }
}
