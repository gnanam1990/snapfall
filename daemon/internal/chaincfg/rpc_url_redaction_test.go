package chaincfg

import (
	"path/filepath"
	"strings"
	"testing"
)

// A wrong-scheme RPC override is refused without echoing it: the value comes from
// ARC_*_RPC, and a provider URL carries its key in the path. circle-setup prints this error.
func TestLoadNetwork_BadRPCSchemeOmitsTheURL(t *testing.T) {
	const credential = "redaction-probe-path-credential"
	testnet := filepath.Join("..", "..", "..", "deployments", "arc-testnet.json")
	_, _, err := LoadNetwork(testnet, func(k string) (string, bool) {
		if k == "ARC_TESTNET_RPC" {
			return "wss://rpc.example/v2/" + credential, true
		}
		return "", false
	})
	if err == nil {
		t.Fatal("a wss:// RPC override must be refused")
	}
	if strings.Contains(err.Error(), credential) || strings.Contains(err.Error(), "rpc.example") {
		t.Fatalf("error echoes the RPC URL: %v", err)
	}
	if !strings.Contains(err.Error(), `"wss"`) || !strings.Contains(err.Error(), "ARC_TESTNET_RPC") {
		t.Fatalf("error should name the scheme and the variable: %v", err)
	}
}
