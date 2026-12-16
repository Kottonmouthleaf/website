package main

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"os"
)

// selftest checks the key-file reader with made-up keys (no network, no real keys).
func selftest() {
	seed := make([]byte, 32)
	for i := range seed {
		seed[i] = byte(i + 1)
	}
	k := ed25519.NewKeyFromSeed(seed)
	pub := k.Public().(ed25519.PublicKey)
	pk8 := append([]byte{0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20}, seed...)
	cases := map[string]string{
		"json":    `{"publicKey":"` + base64.StdEncoding.EncodeToString(pub) + `","ownerPrivateKey":"` + base64.StdEncoding.EncodeToString(seed) + `"}`,
		"pkcs8":   `{"owner":{"pkcs8":"` + base64.StdEncoding.EncodeToString(pk8) + `"}}`,
		"hex":     hex.EncodeToString(seed),
		"pem":     "-----BEGIN PRIVATE KEY-----\n" + base64.StdEncoding.EncodeToString(pk8) + "\n-----END PRIVATE KEY-----\n",
		"keyline": "OWNER_KEY=" + base64.RawURLEncoding.EncodeToString(append(seed, pub...)),
	}
	bad := 0
	for name, text := range cases {
		l := keyCandidates(text)
		if len(l) == 0 || hex.EncodeToString(l[0].seed) != hex.EncodeToString(seed) {
			fmt.Println("FAIL", name, len(l))
			bad++
		} else {
			fmt.Println("ok  ", name)
		}
	}
	if bad > 0 {
		os.Exit(1)
	}
}
