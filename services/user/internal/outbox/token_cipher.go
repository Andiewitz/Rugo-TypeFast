package outbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
)

// EncryptedTokenPrefix marks a stored token that was locked with
// TokenCipher. A stored token without it is a legacy plain token from before
// encryption existed; the worker sends those once, unchanged.
const EncryptedTokenPrefix = "enc:v1:"

var errInvalidCipherKey = errors.New("outbox encryption key must be 32 bytes")

// TokenCipher locks and unlocks the one-time token in a stored outbox
// payload. The payload is written by ordinary traffic, so the raw token must
// not sit in it in usable form: anyone who can read the table holds working
// verification and reset links until they expire.
type TokenCipher struct {
	aead cipher.AEAD
}

// NewTokenCipher makes a cipher from a 32-byte key. A wrong length is an
// error, never a silent fallback to plain storage.
func NewTokenCipher(key []byte) (*TokenCipher, error) {
	if len(key) != 32 {
		return nil, errInvalidCipherKey
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &TokenCipher{aead: aead}, nil
}

// GenerateKey makes a fresh 32-byte key. Development uses it with a startup
// warning; production requires OUTBOX_ENCRYPTION_KEY instead.
func GenerateKey() ([]byte, error) {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	return key, nil
}

// DecodeKey parses the base64 key from OUTBOX_ENCRYPTION_KEY. Empty input
// decodes to an empty key, so the caller decides what empty means.
func DecodeKey(value string) ([]byte, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	key, err := base64.StdEncoding.DecodeString(value)
	if err != nil {
		return nil, fmt.Errorf("OUTBOX_ENCRYPTION_KEY: %w", err)
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("OUTBOX_ENCRYPTION_KEY must decode to 32 bytes, got %d", len(key))
	}
	return key, nil
}

// Encrypt returns the locked form of token: "enc:v1:" plus base64 of
// nonce joined with ciphertext.
func (c *TokenCipher) Encrypt(token string) (string, error) {
	if c == nil || c.aead == nil {
		return "", errors.New("outbox token cipher is not configured")
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := c.aead.Seal(nil, nonce, []byte(token), nil)
	joined := append(nonce, sealed...)
	return EncryptedTokenPrefix + base64.StdEncoding.EncodeToString(joined), nil
}

// Decrypt returns the plain token for a locked value. A value without the
// prefix is a legacy plain token and comes back unchanged.
func (c *TokenCipher) Decrypt(stored string) (string, error) {
	if !strings.HasPrefix(stored, EncryptedTokenPrefix) {
		return stored, nil
	}
	if c == nil || c.aead == nil {
		return "", errors.New("outbox token cipher is not configured")
	}
	joined, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, EncryptedTokenPrefix))
	if err != nil {
		return "", fmt.Errorf("decode encrypted outbox token: %w", err)
	}
	nonceSize := c.aead.NonceSize()
	if len(joined) < nonceSize {
		return "", errors.New("encrypted outbox token is too short")
	}
	plain, err := c.aead.Open(nil, joined[:nonceSize], joined[nonceSize:], nil)
	if err != nil {
		return "", fmt.Errorf("decrypt outbox token: %w", err)
	}
	return string(plain), nil
}
