package sanctions

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func apiStub(t *testing.T, reply func(r *http.Request) (int, string)) (*APIClient, *int) {
	t.Helper()
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		status, body := reply(r)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return NewAPIClient(srv.URL), &calls
}

func TestAPIClientStatusesAndHeaders(t *testing.T) {
	var gotPath, gotQuery, gotAuth string
	c, _ := apiStub(t, func(r *http.Request) (int, string) {
		gotPath = r.URL.Path
		gotQuery = r.URL.RawQuery
		gotAuth = r.Header.Get("Authorization")
		if strings.HasSuffix(r.URL.Path, strings.ToLower(listed)) {
			return 200, `{"sanctions":{"status":"SANCTIONED","complete":true}}`
		}
		if gotAuth != "" {
			return 200, `{"sanctions":{"status":"UNSANCTIONED","complete":true}}`
		}
		return 200, `{"sanctions":{"status":"NONE","complete":true}}`
	})
	ctx := context.Background()

	if c.Provider() != "eagle-virtual" {
		t.Fatalf("provider = %q, want eagle-virtual", c.Provider())
	}
	hit, err := c.Sanctioned(ctx, listed)
	if err != nil || !hit {
		t.Fatalf("listed: got %v, %v; want true", hit, err)
	}
	if gotPath != "/v1/check/"+strings.ToLower(listed) || gotQuery != "only=sanctions" || gotAuth != "" {
		t.Fatalf("unexpected request path=%q query=%q auth=%q", gotPath, gotQuery, gotAuth)
	}

	hit, err = c.Sanctioned(ctx, clean)
	if err != nil || hit {
		t.Fatalf("clean NONE: got %v, %v; want false", hit, err)
	}

	c.APIKey = " ev_test_key "
	hit, err = c.Sanctioned(ctx, clean)
	if err != nil || hit || gotAuth != "Bearer ev_test_key" {
		t.Fatalf("delisted w/ key: got %v, %v, auth=%q", hit, err, gotAuth)
	}
}

func TestAPIClientFailsClosed(t *testing.T) {
	cases := map[string]struct {
		status int
		body   string
	}{
		"http error":     {503, "unavailable"},
		"not json":       {200, "<html>"},
		"missing object": {200, `{}`},
		"incomplete":     {200, `{"sanctions":{"status":"NONE","complete":false}}`},
		"unknown status": {200, `{"sanctions":{"status":"UNKNOWN","complete":true}}`},
		"empty status":   {200, `{"sanctions":{"status":"","complete":true}}`},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			c, _ := apiStub(t, func(*http.Request) (int, string) { return tc.status, tc.body })
			if hit, err := c.Sanctioned(context.Background(), clean); err == nil {
				t.Fatalf("got %v with nil error; expected fail-closed error", hit)
			}
		})
	}
}

func TestAPIClientRefusesNonAddressWithoutCalling(t *testing.T) {
	c, calls := apiStub(t, func(*http.Request) (int, string) {
		return 200, `{"sanctions":{"status":"NONE","complete":true}}`
	})
	for _, bad := range []string{"", "not-an-address", "0x1234", clean + "00"} {
		if _, err := c.Sanctioned(context.Background(), bad); err == nil {
			t.Fatalf("%q was accepted; expected error", bad)
		}
	}
	if *calls != 0 {
		t.Fatalf("called API %d times on invalid addresses", *calls)
	}
}

func TestAPIClientErrorsNeverQuoteURLOrKey(t *testing.T) {
	const marker = "placeholder-marker"
	dead := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	deadURL := dead.URL + "/proxy/" + marker
	dead.Close()

	for name, base := range map[string]string{
		"unreachable": deadURL,
		"unparseable": "http://[::1/" + marker,
	} {
		t.Run(name, func(t *testing.T) {
			c := NewAPIClient(base)
			c.APIKey = marker
			_, err := c.Sanctioned(context.Background(), clean)
			if err == nil {
				t.Fatal("expected error")
			}
			if strings.Contains(err.Error(), marker) {
				t.Fatalf("error leaked marker: %v", err)
			}
		})
	}
}

func TestAPIClientRejectsInsecureOrCredentialedBaseURL(t *testing.T) {
	cases := []struct {
		name    string
		baseURL string
		leak    string
	}{
		{"remote_http", "http://sanctions.example.com", "sanctions.example.com"},
		{"embedded_creds", "https://alice:secret@eaglevirtual.com", "secret"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := NewAPIClient(tc.baseURL)
			_, err := c.Sanctioned(context.Background(), "0x0000000000000000000000000000000000000001")
			if err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
			if strings.Contains(err.Error(), tc.leak) {
				t.Fatalf("error leaked %q: %v", tc.leak, err)
			}
		})
	}
}

func TestLiveAPIClient(t *testing.T) {
	if os.Getenv("SNAPFALL_LIVE_SANCTIONS") != "1" {
		t.Skip("set SNAPFALL_LIVE_SANCTIONS=1 to query the live API")
	}
	c := NewAPIClient("")
	ctx := context.Background()
	if hit, err := c.Sanctioned(ctx, listed); err != nil || !hit {
		t.Fatalf("listed: got %v, %v; want true", hit, err)
	}
	if hit, err := c.Sanctioned(ctx, clean); err != nil || hit {
		t.Fatalf("clean: got %v, %v; want false", hit, err)
	}
}
