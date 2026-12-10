//go:build !windows

package storage

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"io"
	"os"
	"os/user"
)

func deriveLocalKey(entropy []byte) []byte {
	h := sha256.New()
	h.Write(entropy)
	if u, err := user.Current(); err == nil {
		h.Write([]byte(u.Uid))
		h.Write([]byte(u.HomeDir))
	}
	if host, err := os.Hostname(); err == nil {
		h.Write([]byte(host))
	}
	return h.Sum(nil)
}

func protectDPAPI(data, entropy []byte) ([]byte, error) {
	block, err := aes.NewCipher(deriveLocalKey(entropy))
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, data, entropy), nil
}

func unprotectDPAPI(data, entropy []byte) ([]byte, error) {
	block, err := aes.NewCipher(deriveLocalKey(entropy))
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonceSize := gcm.NonceSize()
	if len(data) < nonceSize {
		return nil, errors.New("凭据数据无效")
	}
	return gcm.Open(nil, data[:nonceSize], data[nonceSize:], entropy)
}
