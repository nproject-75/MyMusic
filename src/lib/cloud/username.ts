/**
 * Username rules shared by the signup/profile UI and AuthProvider.
 * Slightly stricter than the database CHECK in migration
 * 0002_friend_accounts.sql (`^[a-z0-9_]{3,20}$`): usernames must start
 * with a letter or number, which is a subset of what the CHECK allows.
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
