package outbox_test

import (
	"strings"
	"testing"

	"typefast/services/user/internal/outbox"
)

func mustCipher(t *testing.T) *outbox.TokenCipher {
	t.Helper()
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	cipher, err := outbox.NewTokenCipher(key)
	if err != nil {
		t.Fatal(err)
	}
	return cipher
}

func TestTokenCipherRoundTrip(t *testing.T) {
	t.Parallel()
	cipher := mustCipher(t)
	const raw = "AbcDeFgH12345678-secret-token"

	locked, err := cipher.Encrypt(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(locked, outbox.EncryptedTokenPrefix) {
		t.Fatalf("locked token = %q, want prefix %q", locked, outbox.EncryptedTokenPrefix)
	}
	if strings.Contains(locked, raw) {
		t.Fatal("locked token must not contain the raw token")
	}
	plain, err := cipher.Decrypt(locked)
	if err != nil {
		t.Fatal(err)
	}
	if plain != raw {
		t.Fatalf("plain = %q, want %q", plain, raw)
	}
}

func TestTokenCipherWrongKeyFails(t *testing.T) {
	t.Parallel()
	cipher := mustCipher(t)
	locked, err := cipher.Encrypt("secret")
	if err != nil {
		t.Fatal(err)
	}
	otherKey := make([]byte, 32)
	for i := range otherKey {
		otherKey[i] = 0xff - byte(i)
	}
	other, err := outbox.NewTokenCipher(otherKey)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := other.Decrypt(locked); err == nil {
		t.Fatal("decrypt with the wrong key must fail")
	}
	_ = cipher
}

func TestTokenCipherLegacyPlainPassesThrough(t *testing.T) {
	t.Parallel()
	cipher := mustCipher(t)
	plain, err := cipher.Decrypt("legacy-plain-token")
	if err != nil {
		t.Fatal(err)
	}
	if plain != "legacy-plain-token" {
		t.Fatalf("plain = %q", plain)
	}
}

func TestNewTokenCipherRejectsBadKeyLength(t *testing.T) {
	t.Parallel()
	if _, err := outbox.NewTokenCipher(make([]byte, 16)); err == nil {
		t.Fatal("a short key must be rejected")
	}
}
