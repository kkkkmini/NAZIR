/** Dedicated 32-byte HMAC key for browser-bound email OTP challenges. */
export function parseEmailOtpKey(raw:string):Buffer{
  if(!/^[A-Za-z0-9_-]{43}$/.test(raw))throw new Error('INVALID_EMAIL_OTP_KEY');
  const key=Buffer.from(raw,'base64url');
  if(key.length!==32||key.toString('base64url')!==raw)throw new Error('INVALID_EMAIL_OTP_KEY');
  return key;
}
