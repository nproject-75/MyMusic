/** Username rules shared by signup UI and tests.
 *  Must mirror the database CHECK: ^[a-z0-9][a-z0-9_]{2,19}$
 */

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_]{2,19}$/;

export function sanitizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): string | null {
  const value = sanitizeUsername(raw);
  if (value.length < 3) return 'Username needs at least 3 characters.';
  if (value.length > 20) return 'Username can be at most 20 characters.';
  if (!USERNAME_PATTERN.test(value)) {
    return 'Use lowercase letters, numbers and underscores, starting with a letter or number.';
  }
  return null;
}

export function isValidUsername(raw: string): boolean {
  return validateUsername(raw) === null;
}
