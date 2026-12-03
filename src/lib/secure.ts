const encoder = new TextEncoder();

/** Compares two secrets without leaking where they first differ. */
export function safeEqual(a: string, b: string) {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

/** A configured secret, or null when it is missing or too short to resist guessing. */
export function strongSecret(value: string | undefined, minLength = 32) {
  const secret = value?.trim();
  return secret && secret.length >= minLength ? secret : null;
}
