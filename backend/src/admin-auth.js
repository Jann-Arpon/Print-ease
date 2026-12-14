import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(pbkdf2);
const iterations = 310_000;
const keyLength = 64;
const digest = 'sha512';

export const hashAdminPassword = async password => {
  const salt = randomBytes(16).toString('hex');
  const hash = await deriveKey(password, salt, iterations, keyLength, digest);
  return `pbkdf2-sha512$${iterations}$${salt}$${hash.toString('hex')}`;
};

export const verifyAdminPassword = async (password, storedHash) => {
  if (typeof storedHash !== 'string') {
    return false;
  }
  const [algorithm, iterationValue, salt, hashHex, ...extra] = storedHash.split('$');
  const storedIterations = Number(iterationValue);
  if (algorithm !== 'pbkdf2-sha512' || extra.length
    || !Number.isInteger(storedIterations) || storedIterations < 100_000
    || storedIterations > 1_000_000 || !/^[a-f0-9]{32}$/i.test(salt)
    || !/^[a-f0-9]{128}$/i.test(hashHex)) {
    return false;
  }

  const expected = Buffer.from(hashHex, 'hex');
  const actual = await deriveKey(password, salt, storedIterations, expected.length, digest);
  return timingSafeEqual(actual, expected);
};
