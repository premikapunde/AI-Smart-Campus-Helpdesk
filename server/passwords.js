import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const PASSWORD_COST = 16_384;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derivedKey = await scryptAsync(password, salt, 64, {
    N: PASSWORD_COST,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${PASSWORD_COST}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

export async function passwordMatches(password, storedHash) {
  const [algorithm, cost, saltHex, keyHex] = storedHash.split('$');
  if (algorithm !== 'scrypt' || Number(cost) !== PASSWORD_COST || !/^[a-f0-9]{32}$/.test(saltHex) || !/^[a-f0-9]{128}$/.test(keyHex)) {
    return false;
  }
  const expectedKey = Buffer.from(keyHex, 'hex');
  const actualKey = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expectedKey.length, {
    N: PASSWORD_COST,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return timingSafeEqual(expectedKey, actualKey);
}
