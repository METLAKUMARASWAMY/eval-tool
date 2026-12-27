const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; // Without characters that look alike.

/** Four groups of five random characters, easy to read out. About 99 bits. */
export function temporaryPassword(): string {
  const limit = 256 - (256 % LETTERS.length); // Skip the rest, so every character is equally likely.
  let text = "";
  while (text.length < 20) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) if (byte < limit && text.length < 20) text += LETTERS[byte % LETTERS.length];
  }
  return text.match(/.{5}/g)!.join("-");
}
