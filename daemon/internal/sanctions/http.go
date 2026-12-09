package sanctions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultAPIURL is Eagle Virtual's public OpenAPI 2.0.0 base URL (keyless GET,
// 10 official government sanctions lists). See https://eaglevirtual.com/api#chainalysis-migration.
const DefaultAPIURL = "https://eaglevirtual.com"

// APIClient satisfies the same PayeeScreen seam as Oracle (Provider + Sanctioned)
// over HTTP instead of querying the retired Chainalysis on-chain contract.
type APIClient struct {
	BaseURL string
	APIKey  string // optional server-side Bearer key; works keyless when empty
	HTTP    *http.Client
}

// NewAPIClient returns an APIClient pointed at baseURL (DefaultAPIURL when empty)
// with the same 10-second timeout used by NewOracle.
func NewAPIClient(baseURL string) *APIClient {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = DefaultAPIURL
	}
	return &APIClient{BaseURL: base, HTTP: &http.Client{Timeout: 10 * time.Second}}
}

// Provider names the screen in refusals and logs.
func (c *APIClient) Provider() string { return "eagle-virtual" }

// Sanctioned reports whether address is currently listed on a checked government
// sanctions list. Any failure (bad address, network error, non-200 HTTP, incomplete
// read, or unknown status) returns an error so callers fail closed.
func (c *APIClient) Sanctioned(ctx context.Context, address string) (bool, error) {
	if !addressRE.MatchString(address) {
		return false, fmt.Errorf("sanctions: %q is not a 20-byte hex address", address)
	}
	rawBase := strings.TrimSpace(c.BaseURL)
	if rawBase == "" {
		rawBase = DefaultAPIURL
	}
	parsedBase, err := url.Parse(rawBase)
	if err != nil || parsedBase.Host == "" {
		return false, errors.New("sanctions: the API base URL is not a valid URL")
	}
	if parsedBase.User != nil {
		return false, errors.New("sanctions: the API base URL must not contain credentials")
	}
	scheme := strings.ToLower(parsedBase.Scheme)
	host := strings.ToLower(parsedBase.Hostname())
	isLoopback := host == "127.0.0.1" || host == "localhost" || host == "::1"
	if scheme != "https" && !(scheme == "http" && isLoopback) {
		return false, errors.New("sanctions: the API base URL must use https")
	}
	endpointURL := url.URL{
		Scheme:   scheme,
		Host:     parsedBase.Host,
		Path:     strings.TrimRight(parsedBase.Path, "/") + "/v1/check/" + url.PathEscape(strings.ToLower(address)),
		RawQuery: "only=sanctions",
	}
	endpoint := endpointURL.String()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return false, errors.New("sanctions: the API base URL is not a valid URL")
	}
	req.Header.Set("Accept", "application/json")
	if key := strings.TrimSpace(c.APIKey); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	client := c.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		// Mirror Oracle.Sanctioned: strip *url.Error so custom URLs or keys never reach refusal reasons.
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return false, fmt.Errorf("sanctions: API unreachable: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	if err != nil {
		return false, fmt.Errorf("sanctions: reading API answer: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("sanctions: API answered HTTP %d", resp.StatusCode)
	}
	var out struct {
		Sanctions *struct {
			Status   string `json:"status"`
			Complete bool   `json:"complete"`
		} `json:"sanctions"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return false, fmt.Errorf("sanctions: API answer is not valid JSON: %w", err)
	}
	if out.Sanctions == nil {
		return false, errors.New("sanctions: API response missing sanctions object")
	}
	if !out.Sanctions.Complete {
		return false, errors.New("sanctions: API lists read was incomplete")
	}
	switch out.Sanctions.Status {
	case "SANCTIONED":
		return true, nil
	case "NONE", "UNSANCTIONED":
		return false, nil
	default:
		return false, fmt.Errorf("sanctions: API returned unexpected status %q", out.Sanctions.Status)
	}
}
