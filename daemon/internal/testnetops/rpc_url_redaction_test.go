package testnetops

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
)

// The parts of a provider URL that carry its credential. Neither is a real key.
const (
	probePath  = "redaction-probe-path-credential"
	probeQuery = "redaction-probe-query-credential"
)

func assertNoRPCCredential(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("want an error, got nil")
	}
	for _, secret := range []string{probePath, probeQuery, "/v2/"} {
		if strings.Contains(err.Error(), secret) {
			t.Fatalf("error carries the RPC URL's credential %q: %v", secret, err)
		}
	}
}

// A failed request must not print the RPC URL (net/http's *url.Error carries all of it).
func TestRPCTransportErrorOmitsURL(t *testing.T) {
	srv := httptest.NewServer(nil)
	dead := srv.URL + "/v2/" + probePath + "?apikey=" + probeQuery
	srv.Close()
	client, err := NewRPCClient(dead, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, err = client.ChainID(context.Background())
	assertNoRPCCredential(t, err)
	if !strings.Contains(err.Error(), "eth_chainId") {
		t.Fatalf("error should still name the RPC method: %v", err)
	}
}

// A wrong-scheme URL is refused naming only its scheme.
func TestRPCBadSchemeOmitsURL(t *testing.T) {
	_, err := NewRPCClient("wss://rpc.example/v2/"+probePath, nil)
	assertNoRPCCredential(t, err)
	if !strings.Contains(err.Error(), `"wss"`) {
		t.Fatalf("error should name the scheme: %v", err)
	}
}

// No scheme of its own and a "://" further along: neither the host nor the key is printed.
func TestRPCSchemelessURLOmitsURL(t *testing.T) {
	for _, v := range []string{
		"rpc.example/v2/" + probePath + "?next=https://elsewhere.example",
		probePath + "://rpc.example",
	} {
		_, err := NewRPCClient(v, nil)
		assertNoRPCCredential(t, err)
		if strings.Contains(err.Error(), "rpc.example") {
			t.Fatalf("%q: error echoes the host: %v", v, err)
		}
	}
}
