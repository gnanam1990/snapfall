package chain

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
)

// The parts of a provider URL that carry its credential. Neither is a real key.
const (
	probePath  = "redaction-probe-path-credential"
	probeQuery = "redaction-probe-query-credential"
)

// deadRPC is the URL of an RPC that refuses connections, carrying a credential in its path
// and query the way Alchemy (/v2/<key>) and other providers (?apikey=) do.
func deadRPC(t *testing.T) string {
	t.Helper()
	srv := httptest.NewServer(nil)
	base := srv.URL
	srv.Close()
	return base + "/v2/" + probePath + "?apikey=" + probeQuery
}

func assertNoCredential(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("want a transport error from a closed RPC, got nil")
	}
	for _, secret := range []string{probePath, probeQuery, "/v2/"} {
		if strings.Contains(err.Error(), secret) {
			t.Fatalf("error carries the RPC URL's credential %q: %v", secret, err)
		}
	}
}

// A failed request must not print the RPC URL: circle-setup check prints this error on a
// FAIL line, and the daemon logs it as the reason a chain lane is not wired.
func TestTransportErrorOmitsRPCURL(t *testing.T) {
	c, err := NewReadOnly(deadRPC(t), 5042)
	if err != nil {
		t.Fatal(err)
	}
	err = c.VerifyChainID(context.Background())
	assertNoCredential(t, err)
	if !strings.Contains(err.Error(), "eth_chainId") {
		t.Fatalf("error should still name the RPC method: %v", err)
	}
	if _, err := c.CallView(context.Background(), [20]byte{}, nil); err != nil {
		assertNoCredential(t, err)
	} else {
		t.Fatal("want an error from CallView against a closed RPC")
	}
}

// Dropping the URL keeps the cause, so callers can still tell a cancelled or timed-out
// read from a refusal.
func TestTransportErrorKeepsCause(t *testing.T) {
	c, err := NewReadOnly(deadRPC(t), 5042)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err = c.VerifyChainID(ctx)
	assertNoCredential(t, err)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("want errors.Is(err, context.Canceled), got %v", err)
	}
}

// A URL net/http cannot parse is reported without the URL too.
func TestUnparseableRPCURLOmitted(t *testing.T) {
	c, err := NewReadOnly("http://[::1/v2/"+probePath, 5042)
	if err != nil {
		t.Fatal(err)
	}
	assertNoCredential(t, c.VerifyChainID(context.Background()))
}
