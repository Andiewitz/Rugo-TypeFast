// The Cognito pool is configured with a 12-character minimum and requires an
// upper-case letter, a lower-case letter, a number, and a symbol. Showing the
// same rules in the form avoids a sign-up that fails on the provider.
export type PasswordRule = { key: string; label: string; test: (value: string) => boolean }

export const PASSWORD_RULES: PasswordRule[] = [
  { key: 'length', label: 'At least 12 characters', test: (value) => value.length >= 12 },
  { key: 'lower', label: 'A lowercase letter', test: (value) => /[a-z]/.test(value) },
  { key: 'upper', label: 'An uppercase letter', test: (value) => /[A-Z]/.test(value) },
  { key: 'number', label: 'A number', test: (value) => /[0-9]/.test(value) },
  { key: 'symbol', label: 'A symbol', test: (value) => /[^A-Za-z0-9]/.test(value) },
]

export function passwordIsValid(value: string): boolean {
  return PASSWORD_RULES.every((rule) => rule.test(value))
}
