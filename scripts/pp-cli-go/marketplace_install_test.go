// Added by realtimex-sdk scripts/marketplace-plugin-cli-contract.mjs (rtgit #3564).

package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"realtimex-pp-cli/internal/client"
)

var uuidPattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

func mustJSON(t *testing.T, value any) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func apiRefusal(status int, code string) error {
	return &client.APIError{
		Method:     "POST",
		Path:       "/x",
		StatusCode: status,
		Body:       `{"success":false,"code":"` + code + `","error":"refused ` + code + `"}`,
	}
}

func preflightFixture(overrides map[string]any) map[string]any {
	preflight := map[string]any{
		"success":     true,
		"pluginId":    "mp-signals",
		"slug":        "com.realtimex.signals",
		"intent":      "update",
		"state":       "eligible",
		"reason":      nil,
		"eligible":    true,
		"noOp":        false,
		"preflightId": "pre-1-abcdef",
		"installed":   map[string]any{"installed": true, "version": "0.2.19"},
		"target":      map[string]any{"version": "0.2.24", "releaseId": "rel-24"},
		"components":  map[string]any{"available": false, "reason": "not_reported_by_preflight"},
	}
	for key, value := range overrides {
		preflight[key] = value
	}
	return preflight
}

func operationFixture(state, reason string) map[string]any {
	terminal := marketplaceTerminalStates[state]
	return map[string]any{
		"success":  true,
		"pluginId": "mp-signals",
		"state":    state,
		"reason":   reason,
		"terminal": terminal,
		"local": map[string]any{
			"version":  "0.2.24",
			"redeploy": map[string]any{"status": "ready", "forInstalledVersion": true},
		},
	}
}

type fakeMarketplaceAPI struct {
	t       *testing.T
	prepare func(body map[string]any) (any, error)
	submit  func(body map[string]any) (any, error)
	status  func(n int, path string) (any, error)
	plugin  func(path string) (any, error)
	calls   []string
	submits []map[string]any
	reads   int
}

func (f *fakeMarketplaceAPI) Get(ctx context.Context, path string, params map[string]string) (json.RawMessage, error) {
	f.calls = append(f.calls, "GET "+path)
	if strings.HasPrefix(path, "/get-marketplace-plugin/") {
		if f.plugin == nil {
			f.t.Fatalf("unexpected plugin lookup %s", path)
		}
		value, err := f.plugin(path)
		if err != nil {
			return nil, err
		}
		return mustJSON(f.t, value), nil
	}
	f.reads++
	if f.status == nil {
		f.t.Fatalf("unexpected status read %s", path)
	}
	value, err := f.status(f.reads, path)
	if err != nil {
		return nil, err
	}
	return mustJSON(f.t, value), nil
}

func (f *fakeMarketplaceAPI) PostWithParams(ctx context.Context, path string, params map[string]string, body any) (json.RawMessage, int, error) {
	f.calls = append(f.calls, "POST "+path)
	fields, _ := body.(map[string]any)
	var value any
	var err error
	switch {
	case strings.HasPrefix(path, "/prepare-marketplace-plugin-install/"):
		value, err = f.prepare(fields)
	case strings.HasPrefix(path, "/submit-marketplace-plugin-operation/"):
		f.submits = append(f.submits, fields)
		if f.submit == nil {
			f.t.Fatalf("unexpected submit %s", path)
		}
		value, err = f.submit(fields)
	default:
		f.t.Fatalf("unexpected POST %s", path)
	}
	if err != nil {
		return nil, 0, err
	}
	return mustJSON(f.t, value), 200, nil
}

func fastOptions(overrides func(*marketplaceInstallOptions)) marketplaceInstallOptions {
	opts := marketplaceInstallOptions{
		Selector:    "com.realtimex.signals",
		Update:      true,
		Wait:        true,
		WaitTimeout: 2 * time.Second,
		PollInitial: time.Millisecond,
		PollMax:     5 * time.Millisecond,
	}
	if overrides != nil {
		overrides(&opts)
	}
	return opts
}

func eligibleThenRunning(t *testing.T) *fakeMarketplaceAPI {
	return &fakeMarketplaceAPI{
		t:       t,
		prepare: func(map[string]any) (any, error) { return preflightFixture(nil), nil },
		submit: func(map[string]any) (any, error) {
			return map[string]any{"success": true, "state": "running", "duplicate": false}, nil
		},
	}
}

func TestMarketplaceInstallUpdateWaitsForSuccess(t *testing.T) {
	api := eligibleThenRunning(t)
	api.status = func(n int, path string) (any, error) {
		if n == 1 {
			return operationFixture("running", ""), nil
		}
		return operationFixture("succeeded", ""), nil
	}
	var progress bytes.Buffer
	result, err := runMarketplaceInstall(context.Background(), api, &progress, fastOptions(nil))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.State != "succeeded" || !result.Submitted || !result.Waited {
		t.Fatalf("unexpected result: %+v", result)
	}
	if !uuidPattern.MatchString(result.RequestID) {
		t.Fatalf("request ID is not a UUID: %q", result.RequestID)
	}
	if len(api.submits) != 1 || api.submits[0]["requestId"] != result.RequestID || api.submits[0]["preflightId"] != "pre-1-abcdef" {
		t.Fatalf("unexpected submissions: %+v", api.submits)
	}
	want := []string{
		"POST /prepare-marketplace-plugin-install/com.realtimex.signals",
		"POST /submit-marketplace-plugin-operation/mp-signals",
		"GET /get-marketplace-operation/mp-signals/" + result.RequestID,
		"GET /get-marketplace-operation/mp-signals/" + result.RequestID,
	}
	if strings.Join(api.calls, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(api.calls, "\n"), strings.Join(want, "\n"))
	}
	if !strings.Contains(progress.String(), "get-marketplace-operation mp-signals "+result.RequestID) {
		t.Fatalf("recovery IDs were not printed: %q", progress.String())
	}
	if !strings.Contains(result.Message, "0.2.24 is installed (was 0.2.19)") || !strings.Contains(result.Message, "Workspace redeploy: ready.") {
		t.Fatalf("unexpected message: %q", result.Message)
	}
}

func TestMarketplaceInstallPrintsRecoveryBeforeSubmitting(t *testing.T) {
	var progress bytes.Buffer
	api := eligibleThenRunning(t)
	api.submit = func(body map[string]any) (any, error) {
		if !strings.Contains(progress.String(), body["requestId"].(string)) {
			t.Fatalf("request ID not printed before submit: %q", progress.String())
		}
		return map[string]any{"state": "running"}, nil
	}
	if _, err := runMarketplaceInstall(context.Background(), api, &progress, fastOptions(func(o *marketplaceInstallOptions) { o.Wait = false })); err != nil {
		t.Fatal(err)
	}
}

func TestMarketplaceInstallCurrentIsANoOp(t *testing.T) {
	api := &fakeMarketplaceAPI{t: t, prepare: func(map[string]any) (any, error) {
		return preflightFixture(map[string]any{"state": "current", "noOp": true, "eligible": false, "preflightId": nil}), nil
	}}
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
	if err != nil || result.State != "current" || result.Submitted {
		t.Fatalf("result %+v err %v", result, err)
	}
}

func TestMarketplaceInstallIneligibleExitsNonzero(t *testing.T) {
	api := &fakeMarketplaceAPI{t: t, prepare: func(map[string]any) (any, error) {
		return preflightFixture(map[string]any{"state": "not_installed", "reason": "not_installed", "eligible": false, "preflightId": nil}), nil
	}}
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
	if ExitCode(err) != 5 || result.State != "not_installed" || len(api.submits) != 0 {
		t.Fatalf("exit %d result %+v", ExitCode(err), result)
	}
	if !strings.Contains(result.Message, "cannot be updated now") {
		t.Fatalf("unexpected message %q", result.Message)
	}
}

func TestMarketplaceInstallPrepareRefusals(t *testing.T) {
	cases := []struct {
		err  error
		exit int
		code string
	}{
		{apiRefusal(404, "OWNED_PLUGIN_NOT_FOUND"), 3, "OWNED_PLUGIN_NOT_FOUND"},
		{apiRefusal(404, "MARKETPLACE_PLUGIN_NOT_FOUND"), 3, "MARKETPLACE_PLUGIN_NOT_FOUND"},
		{apiRefusal(401, "MARKETPLACE_ACCOUNT_AUTH_REQUIRED"), 4, "MARKETPLACE_ACCOUNT_AUTH_REQUIRED"},
		{apiRefusal(403, "MARKETPLACE_TERMINAL_SESSION_REQUIRED"), 4, "MARKETPLACE_TERMINAL_SESSION_REQUIRED"},
		{apiRefusal(409, "MARKETPLACE_ACCOUNT_CHANGED"), 5, "MARKETPLACE_ACCOUNT_CHANGED"},
		{apiRefusal(503, "MARKETPLACE_OFFLINE"), 5, "MARKETPLACE_OFFLINE"},
		{apiRefusal(400, "INVALID_MARKETPLACE_PLUGIN_SELECTOR"), 2, "INVALID_MARKETPLACE_PLUGIN_SELECTOR"},
		{apiRefusal(429, "RATE_LIMITED"), 7, "RATE_LIMITED"},
		{errors.New("connection refused"), 5, ""},
	}
	for _, tc := range cases {
		failure := tc.err
		api := &fakeMarketplaceAPI{t: t, prepare: func(map[string]any) (any, error) { return nil, failure }}
		result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
		if ExitCode(err) != tc.exit || result.Code != tc.code || result.State != "refused" || len(api.submits) != 0 {
			t.Fatalf("%v: exit %d result %+v", tc.err, ExitCode(err), result)
		}
	}
}

func TestMarketplaceInstallWithoutWaitIsAcceptedNotInstalled(t *testing.T) {
	api := eligibleThenRunning(t)
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.Wait = false }))
	if err != nil || result.State != "running" || result.Waited || api.reads != 0 {
		t.Fatalf("result %+v err %v", result, err)
	}
	if !strings.Contains(result.Message, "Accepted, not yet installed") || result.StatusCommand == "" {
		t.Fatalf("unexpected message %q", result.Message)
	}
}

func TestMarketplaceInstallTerminalOutcomes(t *testing.T) {
	cases := []struct {
		state, reason string
		exit          int
	}{
		{"failed_before_change", "PREFLIGHT_EXPIRED", 5},
		{"attention", "component_provisioning_failed", 6},
		{"outcome_unknown", "PLUGIN_INSTALL_FAILED", 8},
		{"outcome_unknown", "operation_record_missing", 8},
	}
	for _, tc := range cases {
		state, reason := tc.state, tc.reason
		api := eligibleThenRunning(t)
		api.status = func(int, string) (any, error) { return operationFixture(state, reason), nil }
		result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
		if ExitCode(err) != tc.exit || result.State != state || result.Reason != reason {
			t.Fatalf("%s: exit %d result %+v", state, ExitCode(err), result)
		}
	}
}

func TestMarketplaceInstallReportsAnImmediateOutcome(t *testing.T) {
	api := eligibleThenRunning(t)
	api.submit = func(map[string]any) (any, error) {
		return map[string]any{"state": "failed_before_change", "reason": "PRODUCT_MUTATION_BUSY"}, nil
	}
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.Wait = false }))
	if ExitCode(err) != 5 || result.Reason != "PRODUCT_MUTATION_BUSY" || api.reads != 0 {
		t.Fatalf("exit %d result %+v", ExitCode(err), result)
	}
}

func TestMarketplaceInstallLostSubmitAnswerNeverMakesANewRequestID(t *testing.T) {
	for _, lost := range []error{
		errors.New("context deadline exceeded"),
		apiRefusal(500, "MARKETPLACE_OPERATION_FAILED"),
		apiRefusal(409, "REQUEST_IN_PROGRESS"),
	} {
		failure := lost
		api := eligibleThenRunning(t)
		api.submit = func(map[string]any) (any, error) { return nil, failure }
		result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
		if ExitCode(err) != 8 || result.State != "outcome_unknown" || len(api.submits) != 1 || api.reads != 0 {
			t.Fatalf("%v: exit %d result %+v", lost, ExitCode(err), result)
		}
		if !strings.Contains(result.Message, "--request-id "+result.RequestID) || !strings.Contains(result.Message, "Do not start it again with a new request ID") || !strings.Contains(result.Message, "never submits") {
			t.Fatalf("recovery missing: %q", result.Message)
		}
	}
}

func TestMarketplaceInstallDefiniteSubmitRefusal(t *testing.T) {
	api := eligibleThenRunning(t)
	api.submit = func(map[string]any) (any, error) { return nil, apiRefusal(409, "REQUEST_ID_CONFLICT") }
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
	if ExitCode(err) != 5 || result.Code != "REQUEST_ID_CONFLICT" || result.Submitted {
		t.Fatalf("exit %d result %+v", ExitCode(err), result)
	}
}

func TestMarketplaceInstallStopsWaitingAtTimeout(t *testing.T) {
	api := eligibleThenRunning(t)
	api.status = func(int, string) (any, error) { return operationFixture("running", ""), nil }
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.WaitTimeout = 30 * time.Millisecond }))
	if ExitCode(err) != 9 || result.State != "running" || !strings.Contains(result.Message, result.StatusCommand) {
		t.Fatalf("exit %d result %+v", ExitCode(err), result)
	}
}

func TestMarketplaceInstallStopsWaitingOnInterrupt(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	api := eligibleThenRunning(t)
	api.status = func(n int, _ string) (any, error) {
		cancel()
		return operationFixture("running", ""), nil
	}
	result, err := runMarketplaceInstall(ctx, api, io.Discard, fastOptions(nil))
	if ExitCode(err) != 9 || !strings.Contains(result.Message, "interrupted") || api.reads != 1 {
		t.Fatalf("exit %d result %+v reads %d", ExitCode(err), result, api.reads)
	}
}

func TestMarketplaceInstallPollRefusalStopsWaiting(t *testing.T) {
	api := eligibleThenRunning(t)
	api.status = func(int, string) (any, error) { return nil, apiRefusal(401, "MARKETPLACE_ACCOUNT_AUTH_REQUIRED") }
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(nil))
	if ExitCode(err) != 4 || !strings.Contains(result.Message, "may still be running") {
		t.Fatalf("exit %d result %+v", ExitCode(err), result)
	}
}

func TestMarketplaceInstallKeepsWaitingThroughATransientReadFailure(t *testing.T) {
	api := eligibleThenRunning(t)
	api.status = func(n int, _ string) (any, error) {
		if n == 1 {
			return nil, apiRefusal(503, "")
		}
		return operationFixture("succeeded", ""), nil
	}
	var progress bytes.Buffer
	result, err := runMarketplaceInstall(context.Background(), api, &progress, fastOptions(nil))
	if err != nil || result.State != "succeeded" || !strings.Contains(progress.String(), "still waiting") {
		t.Fatalf("result %+v err %v progress %q", result, err, progress.String())
	}
}

// canonicalOnly answers status reads like the app: a request is recorded
// under the canonical plugin ID, so a read by slug finds nothing.
func canonicalOnly(t *testing.T, canonical func(n int) (any, error)) func(int, string) (any, error) {
	reads := 0
	return func(_ int, path string) (any, error) {
		if !strings.HasSuffix(path, "/mp-signals/req-12345678") {
			if !strings.HasSuffix(path, "/com.realtimex.signals/req-12345678") {
				t.Fatalf("unexpected status path %s", path)
			}
			return operationFixture("outcome_unknown", "operation_record_missing"), nil
		}
		reads++
		return canonical(reads)
	}
}

func recordMissing(int, string) (any, error) {
	return operationFixture("outcome_unknown", "operation_record_missing"), nil
}

// signalsLookup answers get-marketplace-plugin for Signals by slug or ID.
func signalsLookup(t *testing.T) func(string) (any, error) {
	return func(path string) (any, error) {
		if !strings.HasSuffix(path, "/com.realtimex.signals") && !strings.HasSuffix(path, "/mp-signals") {
			t.Fatalf("unexpected plugin lookup %s", path)
		}
		return map[string]any{"success": true, "plugin": map[string]any{"pluginId": "mp-signals", "slug": "com.realtimex.signals"}}, nil
	}
}

// followOnly is an API on which preparing or submitting fails the test.
func followOnly(t *testing.T) *fakeMarketplaceAPI {
	return &fakeMarketplaceAPI{t: t, prepare: noPrepare(t), plugin: signalsLookup(t)}
}

func noPrepare(t *testing.T) func(map[string]any) (any, error) {
	return func(map[string]any) (any, error) {
		t.Fatalf("following a request must never prepare an install")
		return nil, nil
	}
}

func onlyReads(t *testing.T, api *fakeMarketplaceAPI) {
	t.Helper()
	for _, call := range api.calls {
		if !strings.HasPrefix(call, "GET ") {
			t.Fatalf("following a request sent %s; calls %v", call, api.calls)
		}
	}
	if len(api.submits) != 0 {
		t.Fatalf("following a request submitted %+v", api.submits)
	}
}

func TestMarketplaceInstallResumesAnExistingRequest(t *testing.T) {
	api := followOnly(t)
	api.status = canonicalOnly(t, func(n int) (any, error) {
		if n == 1 {
			return operationFixture("running", ""), nil
		}
		return operationFixture("succeeded", ""), nil
	})
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.RequestID = "req-12345678" }))
	if err != nil || result.State != "succeeded" || result.RequestID != "req-12345678" || result.PluginID != "mp-signals" {
		t.Fatalf("result %+v err %v", result, err)
	}
	want := []string{
		"GET /get-marketplace-operation/com.realtimex.signals/req-12345678",
		"GET /get-marketplace-plugin/com.realtimex.signals",
		"GET /get-marketplace-operation/mp-signals/req-12345678",
		"GET /get-marketplace-operation/mp-signals/req-12345678",
	}
	if strings.Join(api.calls, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(api.calls, "\n"), strings.Join(want, "\n"))
	}
	onlyReads(t, api)
}

func TestMarketplaceInstallResumesByCanonicalIDWithoutAPreflight(t *testing.T) {
	// The printed resume command names the canonical ID. Following the request
	// must work even when a new preflight would be refused (Marketplace offline).
	api := followOnly(t)
	api.status = canonicalOnly(t, func(n int) (any, error) {
		if n == 1 {
			return operationFixture("running", ""), nil
		}
		return operationFixture("succeeded", ""), nil
	})
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) {
		o.Selector = "mp-signals"
		o.RequestID = "req-12345678"
	}))
	if err != nil || result.State != "succeeded" || !result.Submitted {
		t.Fatalf("result %+v err %v", result, err)
	}
	if strings.Contains(result.Message, "(was") {
		t.Fatalf("a resume without a preflight does not know the earlier version: %q", result.Message)
	}
	onlyReads(t, api)
}

func TestMarketplaceInstallResumeWithNoRecordNeverSubmits(t *testing.T) {
	for _, selector := range []string{"mp-signals", "com.realtimex.signals"} {
		api := followOnly(t)
		api.status = recordMissing
		result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) {
			o.Selector = selector
			o.RequestID = "req-12345678"
		}))
		if ExitCode(err) != marketplaceExitUnknown || result.State != "outcome_unknown" || result.Reason != "operation_record_missing" {
			t.Fatalf("%s: result %+v exit %d", selector, result, ExitCode(err))
		}
		if result.PluginID != "mp-signals" || result.RequestID != "req-12345678" || !strings.Contains(result.StatusCommand, "mp-signals req-12345678") {
			t.Fatalf("%s: recovery identifiers lost: %+v", selector, result)
		}
		if !strings.Contains(result.Message, "get-marketplace-plugin mp-signals") || !strings.Contains(result.Message, "Nothing was submitted") {
			t.Fatalf("%s: message %q", selector, result.Message)
		}
		onlyReads(t, api)
	}
}

func TestMarketplaceInstallLostAnswerThenMissingRecordNeverResubmits(t *testing.T) {
	// First run: the submission's answer is lost.
	first := eligibleThenRunning(t)
	first.submit = func(map[string]any) (any, error) { return nil, errors.New("connection reset by peer") }
	lost, err := runMarketplaceInstall(context.Background(), first, io.Discard, fastOptions(nil))
	if ExitCode(err) != marketplaceExitUnknown || lost.Reason != "submit_answer_lost" || len(first.submits) != 1 {
		t.Fatalf("first run: result %+v exit %d", lost, ExitCode(err))
	}
	resume := marketplaceResumeCommand("mp-signals", lost.RequestID)
	if !strings.Contains(lost.Message, resume) || strings.Contains(lost.Message, "--update") {
		t.Fatalf("first run should print %q: %q", resume, lost.Message)
	}

	// Recovery after a restart: the app no longer has the record. Following the
	// printed command reports an unknown outcome and sends nothing.
	second := followOnly(t)
	second.status = recordMissing
	result, err := runMarketplaceInstall(context.Background(), second, io.Discard, fastOptions(func(o *marketplaceInstallOptions) {
		o.Selector = "mp-signals"
		o.RequestID = lost.RequestID
	}))
	if ExitCode(err) != marketplaceExitUnknown || result.Reason != "operation_record_missing" || result.RequestID != lost.RequestID {
		t.Fatalf("recovery: result %+v exit %d", result, ExitCode(err))
	}
	onlyReads(t, second)
}

func TestMarketplaceInstallResumeWhenTheSlugCannotBeResolved(t *testing.T) {
	api := followOnly(t)
	api.status = recordMissing
	api.plugin = func(string) (any, error) { return nil, apiRefusal(503, "MARKETPLACE_OFFLINE") }
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.RequestID = "req-12345678" }))
	if ExitCode(err) != marketplaceExitUnknown || result.Reason != "operation_record_missing" || !strings.Contains(result.Message, "could not resolve") {
		t.Fatalf("result %+v exit %d", result, ExitCode(err))
	}
	onlyReads(t, api)

	unknown := followOnly(t)
	unknown.status = recordMissing
	unknown.plugin = func(string) (any, error) { return nil, apiRefusal(404, "MARKETPLACE_PLUGIN_NOT_FOUND") }
	result, err = runMarketplaceInstall(context.Background(), unknown, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.RequestID = "req-12345678" }))
	if ExitCode(err) != 3 || result.Code != "MARKETPLACE_PLUGIN_NOT_FOUND" {
		t.Fatalf("unknown plugin: result %+v exit %d", result, ExitCode(err))
	}
	onlyReads(t, unknown)
}

func TestMarketplaceInstallResumeReadFailureIsAnUnknownOutcome(t *testing.T) {
	for _, failure := range []error{
		errors.New("connection reset by peer"),
		apiRefusal(503, "MARKETPLACE_OFFLINE"),
		apiRefusal(401, "MARKETPLACE_ACCOUNT_AUTH_REQUIRED"),
	} {
		api := followOnly(t)
		api.status = func(int, string) (any, error) { return nil, failure }
		result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) {
			o.Selector = "mp-signals"
			o.RequestID = "req-12345678"
		}))
		if ExitCode(err) != marketplaceExitUnknown || result.State != "outcome_unknown" {
			t.Fatalf("%v: result %+v exit %d", failure, result, ExitCode(err))
		}
		if !strings.Contains(result.Message, "get-marketplace-operation mp-signals req-12345678") {
			t.Fatalf("%v: no status command in %q", failure, result.Message)
		}
		onlyReads(t, api)
	}
}

func TestMarketplaceInstallResumeWithAnInvalidSelectorIsAUsageError(t *testing.T) {
	api := followOnly(t)
	api.status = func(int, string) (any, error) { return nil, apiRefusal(400, "INVALID_MARKETPLACE_PLUGIN_SELECTOR") }
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) {
		o.Selector = "not a plugin"
		o.RequestID = "req-12345678"
	}))
	if ExitCode(err) != 2 || result.State != "refused" {
		t.Fatalf("result %+v exit %d", result, ExitCode(err))
	}
	onlyReads(t, api)
}

func TestMarketplaceInstallResumeAfterAnInstallThatFinished(t *testing.T) {
	api := followOnly(t)
	api.status = canonicalOnly(t, func(int) (any, error) { return operationFixture("succeeded", ""), nil })
	result, err := runMarketplaceInstall(context.Background(), api, io.Discard, fastOptions(func(o *marketplaceInstallOptions) { o.RequestID = "req-12345678" }))
	if err != nil || result.State != "succeeded" {
		t.Fatalf("result %+v err %v", result, err)
	}
	onlyReads(t, api)
}

// The tests below run the real command through the root command, the
// generated client and an HTTP server standing in for the app.

type fakeApp struct {
	mu       sync.Mutex
	requests []string
	bodies   []string
	handle   func(w http.ResponseWriter, r *http.Request, body string)
}

// fakeAppBasePath is where the app serves the CLI routes. runRoot points the
// CLI at it the way the app does: the base URL ends in /cli.
const fakeAppBasePath = "/cli"

func (app *fakeApp) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	route, underBase := strings.CutPrefix(r.URL.Path, fakeAppBasePath+"/")
	recorded := r.Method + " /" + route
	if !underBase {
		recorded = r.Method + " OUTSIDE " + fakeAppBasePath + ": " + r.URL.Path
	}
	app.mu.Lock()
	app.requests = append(app.requests, recorded)
	app.bodies = append(app.bodies, string(raw))
	app.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if !underBase {
		writeJSONResponse(w, 404, map[string]any{"success": false, "code": "NOT_FOUND", "error": "outside " + fakeAppBasePath})
		return
	}
	r.URL.Path = "/" + route
	app.handle(w, r, string(raw))
}

func writeJSONResponse(w http.ResponseWriter, status int, value any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func runRoot(t *testing.T, app *fakeApp, args ...string) (string, error) {
	t.Helper()
	server := httptest.NewServer(app)
	t.Cleanup(server.Close)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("REALTIMEX_CONFIG", filepath.Join(home, "missing-config.toml"))
	// The app's base URL ends in /cli. The generated BasePath default depends on
	// the spec's servers entry: the publish build's spec gives "/cli", a local
	// one may give none. Set it as the publish build does, so these tests send
	// the same URLs in either build and the client's duplicate-path handling
	// is exercised.
	t.Setenv("REALTIMEX_BASE_URL", server.URL+fakeAppBasePath)
	t.Setenv("REALTIMEX_BASE_PATH", fakeAppBasePath)
	var flags rootFlags
	root := newRootCmd(&flags)
	var out, errOut bytes.Buffer
	root.SetOut(&out)
	root.SetErr(&errOut)
	root.SetArgs(args)
	err := root.Execute()
	return out.String(), err
}

func TestInstallMarketplacePluginCommandWiring(t *testing.T) {
	statusReads := 0
	app := &fakeApp{}
	app.handle = func(w http.ResponseWriter, r *http.Request, body string) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/prepare-marketplace-plugin-install/"):
			writeJSONResponse(w, 200, preflightFixture(nil))
		case strings.HasPrefix(r.URL.Path, "/submit-marketplace-plugin-operation/"):
			writeJSONResponse(w, 202, map[string]any{"success": true, "state": "running"})
		case strings.HasPrefix(r.URL.Path, "/get-marketplace-operation/"):
			statusReads++
			if statusReads == 1 {
				writeJSONResponse(w, 200, operationFixture("running", ""))
				return
			}
			writeJSONResponse(w, 200, operationFixture("succeeded", ""))
		default:
			writeJSONResponse(w, 404, map[string]any{"success": false, "code": "NOT_FOUND", "error": "no route"})
		}
	}
	out, err := runRoot(t, app, "install-marketplace-plugin", "com.realtimex.signals", "--update", "--wait", "--json")
	if err != nil {
		t.Fatalf("unexpected error: %v\n%s", err, out)
	}
	var result marketplaceInstallResult
	if jsonErr := json.Unmarshal([]byte(out), &result); jsonErr != nil {
		t.Fatalf("output is not one JSON result: %v\n%s", jsonErr, out)
	}
	if result.State != "succeeded" || result.PluginID != "mp-signals" || !uuidPattern.MatchString(result.RequestID) {
		t.Fatalf("unexpected result %+v", result)
	}
	if app.requests[0] != "POST /prepare-marketplace-plugin-install/com.realtimex.signals" || !strings.Contains(app.bodies[0], `"update":true`) {
		t.Fatalf("unexpected prepare %q %q", app.requests[0], app.bodies[0])
	}
	if app.requests[1] != "POST /submit-marketplace-plugin-operation/mp-signals" || !strings.Contains(app.bodies[1], result.RequestID) {
		t.Fatalf("unexpected submit %q %q", app.requests[1], app.bodies[1])
	}
	// Each status read reached the app: none came from a cache.
	if statusReads != 2 || len(app.requests) != 4 {
		t.Fatalf("status reads %d requests %v", statusReads, app.requests)
	}
}

func TestInstallMarketplacePluginCommandRefusalAndUsage(t *testing.T) {
	app := &fakeApp{}
	app.handle = func(w http.ResponseWriter, r *http.Request, body string) {
		writeJSONResponse(w, 404, map[string]any{"success": false, "code": "OWNED_PLUGIN_NOT_FOUND", "error": "This account does not own the plugin.", "retryable": false})
	}
	out, err := runRoot(t, app, "install-marketplace-plugin", "com.realtimex.signals", "--json")
	if ExitCode(err) != 3 || !strings.Contains(out, "OWNED_PLUGIN_NOT_FOUND") || len(app.requests) != 1 {
		t.Fatalf("exit %d out %s requests %v", ExitCode(err), out, app.requests)
	}

	// Following a request through the root command and the generated client:
	// with no record in the app, it exits 8 and sends no POST.
	followed := &fakeApp{}
	followed.handle = func(w http.ResponseWriter, r *http.Request, body string) {
		switch {
		case r.Method != http.MethodGet:
			t.Fatalf("following a request sent %s %s", r.Method, r.URL.Path)
		case strings.HasPrefix(r.URL.Path, "/get-marketplace-operation/"):
			writeJSONResponse(w, 200, operationFixture("outcome_unknown", "operation_record_missing"))
		case strings.HasPrefix(r.URL.Path, "/get-marketplace-plugin/"):
			writeJSONResponse(w, 200, map[string]any{"success": true, "plugin": map[string]any{"pluginId": "mp-signals"}})
		default:
			writeJSONResponse(w, 404, map[string]any{"success": false, "code": "NOT_FOUND", "error": "no route"})
		}
	}
	out, err = runRoot(t, followed, "install-marketplace-plugin", "mp-signals", "--request-id", "req-12345678", "--update", "--wait", "--json")
	if ExitCode(err) != marketplaceExitUnknown || !strings.Contains(out, "operation_record_missing") {
		t.Fatalf("follow: exit %d out %s requests %v", ExitCode(err), out, followed.requests)
	}

	// A dry run of a follow names only the reads it would send, and sends none.
	idleFollow := &fakeApp{handle: func(w http.ResponseWriter, r *http.Request, body string) {
		t.Fatalf("dry run sent %s", r.URL.Path)
	}}
	out, err = runRoot(t, idleFollow, "install-marketplace-plugin", "mp-signals", "--request-id", "req-12345678", "--dry-run", "--json")
	if err != nil || !strings.Contains(out, `"get-marketplace-operation"`) || !strings.Contains(out, `"get-marketplace-plugin"`) ||
		strings.Contains(out, "submit-marketplace-plugin-operation") || strings.Contains(out, "prepare-marketplace-plugin-install") {
		t.Fatalf("follow dry run: err %v out %s", err, out)
	}

	for _, args := range [][]string{
		{"install-marketplace-plugin"},
		{"install-marketplace-plugin", "a", "b"},
		{"install-marketplace-plugin", "com.realtimex.signals", "--request-id", "short"},
		{"install-marketplace-plugin", "com.realtimex.signals", "--wait-timeout", "0s"},
	} {
		idle := &fakeApp{handle: func(w http.ResponseWriter, r *http.Request, body string) {
			t.Fatalf("usage error sent %s", r.URL.Path)
		}}
		if _, err := runRoot(t, idle, args...); ExitCode(err) != 2 {
			t.Fatalf("%v: exit %d (%v)", args, ExitCode(err), err)
		}
	}
}
