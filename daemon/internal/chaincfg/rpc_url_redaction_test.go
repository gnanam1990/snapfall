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

// No scheme of its own, a "://" further along (a pasted host and key followed by a redirect):
// the text before "://" is the host and key, so nothing of it may be printed as a "scheme".
func TestLoadNetwork_SchemelessRPCOmitsTheURL(t *testing.T) {
	const credential = "redaction-probe-path-credential"
	testnet := filepath.Join("..", "..", "..", "deployments", "arc-testnet.json")
	for _, v := range []string{
		"rpc.example/v2/" + credential + "?next=https://elsewhere.example",
		credential + "://rpc.example",
		"rpc.example:" + credential + "://x",
	} {
		_, _, err := LoadNetwork(testnet, func(k string) (string, bool) {
			if k == "ARC_TESTNET_RPC" {
				return v, true
			}
			return "", false
		})
		if err == nil {
			t.Fatalf("%q: must be refused", v)
		}
		if strings.Contains(err.Error(), credential) || strings.Contains(err.Error(), "rpc.example") {
			t.Fatalf("%q: error echoes the RPC URL: %v", v, err)
		}
	}
}

func TestRPCScheme(t *testing.T) {
	for in, want := range map[string]string{
		"wss://h/k":             "wss",
		"HTTPS://h":             "HTTPS",
		"svn+ssh://h":           "svn+ssh",
		"h.example/k?r=http://": "",
		"1http://h":             "",
		"a-very-long-scheme://": "",
		"://h":                  "",
		"no-separator":          "",
	} {
		if got := rpcScheme(in); got != want {
			t.Errorf("rpcScheme(%q) = %q, want %q", in, got, want)
		}
	}
}
