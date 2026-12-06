// Added by realtimex-sdk scripts/marketplace-plugin-cli-contract.mjs (rtgit #3564).

package cli

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"realtimex-pp-cli/internal/client"
)

// install-marketplace-plugin runs prepare-marketplace-plugin-install,
// submit-marketplace-plugin-operation and, with --wait,
// get-marketplace-operation. The app does the install with the signed-in
// desktop account; this command never downloads or installs anything itself
// and never sees the account token.
//
// Exit codes: 0 installed, already current, or accepted without --wait;
// 2 usage; 3 not owned or unknown; 4 terminal or account authorization;
// 5 refused, or failed before any change; 6 changed but needs attention;
// 7 rate limited; 8 outcome unknown; 9 stopped waiting while it may still run.
const (
	marketplaceExitUnknown      = 8
	marketplaceExitStillRunning = 9
)

var marketplaceRequestIDPattern = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$")

var marketplaceTerminalStates = map[string]bool{
	"succeeded":            true,
	"failed_before_change": true,
	"attention":            true,
	"outcome_unknown":      true,
}

type marketplaceAPI interface {
	Get(ctx context.Context, path string, params map[string]string) (json.RawMessage, error)
	PostWithParams(ctx context.Context, path string, params map[string]string, body any) (json.RawMessage, int, error)
}

type marketplaceInstallOptions struct {
	Selector    string
	Update      bool
	Wait        bool
	RequestID   string
	WaitTimeout time.Duration
	PollInitial time.Duration
	PollMax     time.Duration
}

type marketplacePreflight struct {
	PluginID    string `json:"pluginId"`
	Slug        string `json:"slug"`
	Intent      string `json:"intent"`
	State       string `json:"state"`
	Reason      string `json:"reason"`
	Eligible    bool   `json:"eligible"`
	NoOp        bool   `json:"noOp"`
	PreflightID string `json:"preflightId"`
	Installed   *struct {
		Version string `json:"version"`
	} `json:"installed"`
	Target *struct {
		Version string `json:"version"`
	} `json:"target"`
}

type marketplaceOperation struct {
	State    string `json:"state"`
	Reason   string `json:"reason"`
	Terminal bool   `json:"terminal"`
	Local    *struct {
		Version  string `json:"version"`
		Redeploy *struct {
			Status string `json:"status"`
		} `json:"redeploy"`
	} `json:"local"`
}

// marketplaceInstallResult is the command's output: the final answer, never
// the account token or a download grant (the app does not return them).
type marketplaceInstallResult struct {
	PluginID      string          `json:"pluginId,omitempty"`
	Slug          string          `json:"slug,omitempty"`
	Intent        string          `json:"intent,omitempty"`
	RequestID     string          `json:"requestId,omitempty"`
	State         string          `json:"state"`
	Reason        string          `json:"reason,omitempty"`
	Code          string          `json:"code,omitempty"`
	Submitted     bool            `json:"submitted"`
	Waited        bool            `json:"waited"`
	FromVersion   string          `json:"fromVersion,omitempty"`
	TargetVersion string          `json:"targetVersion,omitempty"`
	StatusCommand string          `json:"statusCommand,omitempty"`
	Message       string          `json:"message"`
	Preflight     json.RawMessage `json:"preflight,omitempty"`
	Operation     json.RawMessage `json:"operation,omitempty"`
}

type marketplaceRefusal struct {
	Status    int
	Code      string
	Message   string
	Retryable bool
}

func parseMarketplaceRefusal(err error) (marketplaceRefusal, bool) {
	var apiError *client.APIError
	if !errors.As(err, &apiError) {
		return marketplaceRefusal{}, false
	}
	refusal := marketplaceRefusal{Status: apiError.StatusCode}
	var body struct {
		Code      string `json:"code"`
		Error     string `json:"error"`
		Retryable bool   `json:"retryable"`
	}
	if json.Unmarshal([]byte(apiError.Body), &body) == nil {
		refusal.Code = body.Code
		refusal.Message = body.Error
		refusal.Retryable = body.Retryable
	}
	return refusal, true
}

// marketplaceRefusalError maps a definite refusal to the CLI's exit codes.
func marketplaceRefusalError(step string, refusal marketplaceRefusal) error {
	message := refusal.Message
	if message == "" {
		message = fmt.Sprintf("HTTP %d", refusal.Status)
	}
	if refusal.Code != "" {
		message = refusal.Code + ": " + message
	}
	err := fmt.Errorf("%s: %s", step, message)
	switch {
	case refusal.Status == 400:
		return usageErr(err)
	case refusal.Status == 401 || refusal.Status == 403:
		return authErr(err)
	case refusal.Status == 404:
		return notFoundErr(err)
	case refusal.Status == 429:
		return rateLimitErr(err)
	}
	return apiErr(err)
}

func newMarketplaceRequestID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}

func marketplaceStatusCommand(pluginID, requestID string) string {
	return fmt.Sprintf("realtimex-pp-cli get-marketplace-operation %s %s", pluginID, requestID)
}

func marketplaceResumeCommand(pluginID, requestID string) string {
	return fmt.Sprintf("realtimex-pp-cli install-marketplace-plugin %s --request-id %s --wait", pluginID, requestID)
}

// readMarketplaceOperation reports found=false when the app has no record of
// the request in this account session.
func readMarketplaceOperation(ctx context.Context, api marketplaceAPI, pluginID, requestID string) (marketplaceOperation, json.RawMessage, bool, error) {
	path := replacePathParam(replacePathParam("/get-marketplace-operation/{pluginId}/{requestId}", "pluginId", pluginID), "requestId", requestID)
	raw, err := api.Get(ctx, path, map[string]string{})
	if err != nil {
		return marketplaceOperation{}, nil, false, err
	}
	var operation marketplaceOperation
	if err := json.Unmarshal(raw, &operation); err != nil || operation.State == "" {
		return marketplaceOperation{}, nil, false, apiErr(fmt.Errorf("get-marketplace-operation returned an unexpected answer"))
	}
	if operation.State == "outcome_unknown" && operation.Reason == "operation_record_missing" {
		return operation, raw, false, nil
	}
	return operation, raw, true, nil
}

func runMarketplaceInstall(ctx context.Context, api marketplaceAPI, progress io.Writer, opts marketplaceInstallOptions) (marketplaceInstallResult, error) {
	result := marketplaceInstallResult{Intent: "install"}
	if opts.Update {
		result.Intent = "update"
	}
	// --request-id only follows an earlier request. It never prepares or
	// submits, so it can't repeat an install whose record is gone.
	if opts.RequestID != "" {
		return followMarketplaceRequest(ctx, api, progress, opts, result)
	}

	body := map[string]any{}
	if opts.Update {
		body["update"] = true
	}
	preparePath := replacePathParam("/prepare-marketplace-plugin-install/{pluginId}", "pluginId", opts.Selector)
	raw, _, err := api.PostWithParams(ctx, preparePath, map[string]string{}, body)
	if err != nil {
		return refused(result, "prepare-marketplace-plugin-install", err)
	}
	var preflight marketplacePreflight
	if err := json.Unmarshal(raw, &preflight); err != nil || preflight.PluginID == "" {
		result.State = "refused"
		result.Message = "prepare-marketplace-plugin-install returned an unexpected answer; nothing was submitted."
		return result, apiErr(errors.New(result.Message))
	}
	result.PluginID = preflight.PluginID
	result.Slug = preflight.Slug
	result.Preflight = raw
	if preflight.Intent != "" {
		result.Intent = preflight.Intent
	}
	if preflight.Installed != nil {
		result.FromVersion = preflight.Installed.Version
	}
	if preflight.Target != nil {
		result.TargetVersion = preflight.Target.Version
	}

	if preflight.NoOp || preflight.State == "current" {
		result.State = "current"
		result.Reason = preflight.Reason
		result.Message = fmt.Sprintf("%s is already at the latest release (%s); nothing was submitted.", preflight.PluginID, result.FromVersion)
		return result, nil
	}
	if !preflight.Eligible || preflight.PreflightID == "" {
		result.State = preflight.State
		result.Reason = preflight.Reason
		action := "installed"
		if result.Intent == "update" {
			action = "updated"
		}
		result.Message = fmt.Sprintf("%s cannot be %s now: %s (%s); nothing was submitted.", preflight.PluginID, action, preflight.State, preflight.Reason)
		return result, apiErr(errors.New(result.Message))
	}

	requestID, err := newMarketplaceRequestID()
	if err != nil {
		result.State = "refused"
		result.Message = "Could not generate a request ID; nothing was submitted."
		return result, apiErr(fmt.Errorf("%s: %w", result.Message, err))
	}
	result.RequestID = requestID
	result.StatusCommand = marketplaceStatusCommand(preflight.PluginID, requestID)
	fmt.Fprintf(progress, "Submitting %s of %s (%s -> %s) with request ID %s.\nIf this stops before it finishes, check it before trying again: %s\n",
		result.Intent, preflight.PluginID, displayVersion(result.FromVersion), displayVersion(result.TargetVersion), requestID, result.StatusCommand)

	submitPath := replacePathParam("/submit-marketplace-plugin-operation/{pluginId}", "pluginId", preflight.PluginID)
	raw, _, err = api.PostWithParams(ctx, submitPath, map[string]string{}, map[string]any{
		"requestId":   requestID,
		"preflightId": preflight.PreflightID,
	})
	if err != nil {
		refusal, typed := parseMarketplaceRefusal(err)
		if typed && refusal.Status >= 400 && refusal.Status < 500 && refusal.Code != "REQUEST_IN_PROGRESS" {
			return refused(result, "submit-marketplace-plugin-operation", err)
		}
		// The answer was lost: the app may or may not have started it.
		result.State = "outcome_unknown"
		result.Reason = "submit_answer_lost"
		result.Message = fmt.Sprintf("The app's answer to the submission was lost, so it may have started. Do not start it again with a new request ID. Follow it with: %s (this never submits anything), or check it with: %s. If the app has no record of it, check what is installed with: realtimex-pp-cli get-marketplace-plugin %s",
			marketplaceResumeCommand(preflight.PluginID, requestID), result.StatusCommand, preflight.PluginID)
		return result, &cliError{code: marketplaceExitUnknown, err: errors.New(result.Message)}
	}
	result.Submitted = true
	var accepted marketplaceOperation
	if err := json.Unmarshal(raw, &accepted); err != nil {
		accepted.State = "running"
	}
	return followMarketplaceOperation(ctx, api, progress, opts, result, accepted, raw)
}

// followMarketplaceRequest follows the request named by --request-id. The app
// keeps operation records in memory: a restart, or the record's expiry after
// it ends, removes them. A missing record therefore does not show that the
// request never ran, and the command reports an unknown outcome instead of
// preparing or submitting anything.
func followMarketplaceRequest(ctx context.Context, api marketplaceAPI, progress io.Writer, opts marketplaceInstallOptions, result marketplaceInstallResult) (marketplaceInstallResult, error) {
	pluginID := opts.Selector
	if resumed, out, err := resumeMarketplaceRequest(ctx, api, progress, opts, result, pluginID); resumed {
		return out, err
	}
	// Records are kept under the canonical plugin ID. Resolve a slug with a
	// read, never with a preflight.
	resolveNote := ""
	canonical, err := resolveMarketplacePluginID(ctx, api, opts.Selector)
	switch {
	case err != nil:
		if refusal, typed := parseMarketplaceRefusal(err); typed && (refusal.Status == 400 || refusal.Status == 404) {
			out, refusalErr := refused(result, "get-marketplace-plugin", err)
			return out, refusalErr
		}
		resolveNote = fmt.Sprintf(" (could not resolve %s to its plugin ID: %v)", opts.Selector, err)
	case canonical != pluginID:
		pluginID = canonical
		if resumed, out, err := resumeMarketplaceRequest(ctx, api, progress, opts, result, pluginID); resumed {
			return out, err
		}
	}
	result.PluginID = pluginID
	result.RequestID = opts.RequestID
	result.StatusCommand = marketplaceStatusCommand(pluginID, opts.RequestID)
	result.State = "outcome_unknown"
	result.Reason = "operation_record_missing"
	result.Message = fmt.Sprintf("The app has no record of request %s for %s%s. A restart of the app, or the record's expiry after it ended, removes it, so this does not show whether it ran. Nothing was submitted. Check what is installed with: realtimex-pp-cli get-marketplace-plugin %s. Start a new install, without --request-id, only once you know it did not run.",
		opts.RequestID, pluginID, resolveNote, pluginID)
	return result, &cliError{code: marketplaceExitUnknown, err: errors.New(result.Message)}
}

// resolveMarketplacePluginID returns the canonical plugin ID for an ID or
// slug from get-marketplace-plugin, a read that changes nothing.
func resolveMarketplacePluginID(ctx context.Context, api marketplaceAPI, selector string) (string, error) {
	raw, err := api.Get(ctx, replacePathParam("/get-marketplace-plugin/{pluginId}", "pluginId", selector), map[string]string{})
	if err != nil {
		return "", err
	}
	var answer struct {
		Plugin struct {
			PluginID string `json:"pluginId"`
		} `json:"plugin"`
	}
	if err := json.Unmarshal(raw, &answer); err != nil || answer.Plugin.PluginID == "" {
		return "", fmt.Errorf("get-marketplace-plugin returned an unexpected answer")
	}
	return answer.Plugin.PluginID, nil
}

// resumeMarketplaceRequest follows the caller's request when the app has it
// (resumed=true). A failed read leaves the request's state unknown: it may be
// running, so it is never reported as refused and never submitted.
func resumeMarketplaceRequest(ctx context.Context, api marketplaceAPI, progress io.Writer, opts marketplaceInstallOptions, result marketplaceInstallResult, pluginID string) (bool, marketplaceInstallResult, error) {
	operation, raw, found, err := readMarketplaceOperation(ctx, api, pluginID, opts.RequestID)
	if err == nil && !found {
		return false, result, nil
	}
	if result.PluginID == "" {
		result.PluginID = pluginID
	}
	result.RequestID = opts.RequestID
	result.StatusCommand = marketplaceStatusCommand(result.PluginID, opts.RequestID)
	if err != nil {
		refusal, typed := parseMarketplaceRefusal(err)
		if typed && refusal.Status == 400 {
			out, refusalErr := refused(result, "get-marketplace-operation", err)
			return true, out, refusalErr
		}
		if typed {
			result.Code = refusal.Code
		}
		result.State = "outcome_unknown"
		result.Reason = "status_read_failed"
		result.Message = fmt.Sprintf("Could not read request %s (%v), so it may be running. Nothing was submitted. Check it with: %s", opts.RequestID, err, result.StatusCommand)
		return true, result, &cliError{code: marketplaceExitUnknown, err: errors.New(result.Message)}
	}
	result.Submitted = true
	fmt.Fprintf(progress, "Request %s for %s already exists (%s); following it instead of submitting again.\n", opts.RequestID, result.PluginID, operation.State)
	out, followErr := followMarketplaceOperation(ctx, api, progress, opts, result, operation, raw)
	return true, out, followErr
}

func displayVersion(version string) string {
	if version == "" {
		return "none"
	}
	return version
}

func refused(result marketplaceInstallResult, step string, err error) (marketplaceInstallResult, error) {
	refusal, typed := parseMarketplaceRefusal(err)
	if result.State == "" {
		result.State = "refused"
	}
	if !typed {
		result.Message = fmt.Sprintf("%s did not answer: %v", step, err)
		return result, apiErr(errors.New(result.Message))
	}
	result.Code = refusal.Code
	refusalErr := marketplaceRefusalError(step, refusal)
	result.Message = refusalErr.Error()
	return result, refusalErr
}

// followMarketplaceOperation reports a terminal operation, or with --wait
// polls a running one with growing delays until it ends or the wait ends.
func followMarketplaceOperation(ctx context.Context, api marketplaceAPI, progress io.Writer, opts marketplaceInstallOptions, result marketplaceInstallResult, operation marketplaceOperation, raw json.RawMessage) (marketplaceInstallResult, error) {
	if operation.State == "" {
		operation.State = "running"
	}
	if raw != nil {
		result.Operation = raw
	}
	if marketplaceTerminalStates[operation.State] || operation.Terminal {
		return finishMarketplaceOperation(result, operation)
	}
	result.State = operation.State
	if !opts.Wait {
		result.Message = fmt.Sprintf("Accepted, not yet installed. Follow it with: %s", result.StatusCommand)
		return result, nil
	}

	result.Waited = true
	deadline := time.Now().Add(opts.WaitTimeout)
	delay := opts.PollInitial
	warned := false
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return stoppedWaiting(result, fmt.Sprintf("Stopped waiting after %s", opts.WaitTimeout))
		}
		if delay > remaining {
			delay = remaining
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return stoppedWaiting(result, "Stopped waiting (interrupted)")
		case <-timer.C:
		}
		next, nextRaw, found, err := readMarketplaceOperation(ctx, api, result.PluginID, result.RequestID)
		if err != nil {
			if ctx.Err() != nil {
				return stoppedWaiting(result, "Stopped waiting (interrupted)")
			}
			if refusal, typed := parseMarketplaceRefusal(err); typed && refusal.Status >= 400 && refusal.Status < 500 && refusal.Status != 408 && refusal.Status != 429 {
				refusalErr := marketplaceRefusalError("get-marketplace-operation", refusal)
				result.Code = refusal.Code
				result.Message = fmt.Sprintf("%s. Stopped waiting; the operation may still be running in the app. Check it with: %s", refusalErr.Error(), result.StatusCommand)
				return result, refusalErr
			}
			if !warned {
				fmt.Fprintf(progress, "Could not read the operation (%v); still waiting.\n", err)
				warned = true
			}
		} else {
			result.Operation = nextRaw
			if !found || marketplaceTerminalStates[next.State] || next.Terminal {
				return finishMarketplaceOperation(result, next)
			}
			if next.State != result.State {
				fmt.Fprintf(progress, "%s: %s\n", result.RequestID, next.State)
				result.State = next.State
			}
		}
		delay = delay * 3 / 2
		if delay > opts.PollMax {
			delay = opts.PollMax
		}
	}
}

func stoppedWaiting(result marketplaceInstallResult, why string) (marketplaceInstallResult, error) {
	result.Message = fmt.Sprintf("%s; the operation continues in the app. Check it with: %s", why, result.StatusCommand)
	return result, &cliError{code: marketplaceExitStillRunning, err: errors.New(result.Message)}
}

func finishMarketplaceOperation(result marketplaceInstallResult, operation marketplaceOperation) (marketplaceInstallResult, error) {
	result.State = operation.State
	result.Reason = operation.Reason
	switch operation.State {
	case "succeeded":
		version := result.TargetVersion
		redeploy := ""
		if operation.Local != nil {
			if operation.Local.Version != "" {
				version = operation.Local.Version
			}
			if operation.Local.Redeploy != nil && operation.Local.Redeploy.Status != "" {
				redeploy = fmt.Sprintf(" Workspace redeploy: %s.", operation.Local.Redeploy.Status)
			}
		}
		was := ""
		if result.Preflight != nil {
			was = fmt.Sprintf(" (was %s)", displayVersion(result.FromVersion))
		}
		result.Message = fmt.Sprintf("%s %s is installed%s.%s", result.PluginID, displayVersion(version), was, redeploy)
		return result, nil
	case "failed_before_change":
		result.Message = fmt.Sprintf("Nothing changed: %s. Check it with: %s", operation.Reason, result.StatusCommand)
		return result, apiErr(errors.New(result.Message))
	case "attention":
		result.Message = fmt.Sprintf("The plugin changed but needs attention: %s. Inspect it with: realtimex-pp-cli get-marketplace-plugin %s. retry-marketplace-components or rollback-marketplace-plugin can repair it.", operation.Reason, result.PluginID)
		return result, partialFailureErr(errors.New(result.Message))
	}
	result.State = "outcome_unknown"
	result.Message = fmt.Sprintf("The outcome is unknown (%s). Check what is installed with: realtimex-pp-cli get-marketplace-plugin %s. Do not submit it again with a new request ID before you know.", operation.Reason, result.PluginID)
	return result, &cliError{code: marketplaceExitUnknown, err: errors.New(result.Message)}
}

func newInstallMarketplacePluginCmd(flags *rootFlags) *cobra.Command {
	var update bool
	var wait bool
	var requestID string
	var waitTimeout time.Duration

	cmd := &cobra.Command{
		Use:   "install-marketplace-plugin <pluginId|slug>",
		Short: "Install or update a Marketplace plugin the signed-in account owns",
		Long: "Install or update a Marketplace plugin the signed-in desktop account owns, from a managed RealTimeX terminal session. " +
			"It prepares the install, submits it with a request ID, and with --wait follows it to the end. " +
			"It prints the request ID before submitting; if it stops, follow that request with --request-id, which never submits, " +
			"or check it with get-marketplace-operation before trying again. Purchases stay in the app.\n\n" +
			"Exit codes: 0 installed, already current, or accepted without --wait; 3 not owned or unknown; " +
			"4 terminal or account authorization; 5 refused or failed before any change; 6 changed but needs attention; " +
			"8 outcome unknown; 9 stopped waiting while it may still run.",
		Example: "  realtimex-pp-cli install-marketplace-plugin com.realtimex.signals --update --wait\n" +
			"  realtimex-pp-cli install-marketplace-plugin <pluginId> --request-id <requestId> --wait",
		Annotations: map[string]string{"pp:composed": "prepare-marketplace-plugin-install,submit-marketplace-plugin-operation,get-marketplace-operation"},
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) != 1 || strings.TrimSpace(args[0]) == "" {
				return usageErr(fmt.Errorf("install-marketplace-plugin takes one Marketplace plugin ID or slug"))
			}
			if requestID != "" && !marketplaceRequestIDPattern.MatchString(requestID) {
				return usageErr(fmt.Errorf("--request-id must be 8 to 128 letters, digits, '.', '_', ':' or '-', starting with a letter or digit"))
			}
			if waitTimeout <= 0 {
				return usageErr(fmt.Errorf("--wait-timeout must be positive"))
			}
			opts := marketplaceInstallOptions{
				Selector:    strings.TrimSpace(args[0]),
				Update:      update,
				Wait:        wait,
				RequestID:   requestID,
				WaitTimeout: waitTimeout,
				PollInitial: time.Second,
				PollMax:     10 * time.Second,
			}
			if flags.dryRun && requestID != "" {
				return printJSONFiltered(cmd.OutOrStdout(), map[string]any{
					"dryRun":  true,
					"message": "Would follow request " + requestID + " and submit nothing. Nothing was sent.",
					"steps":   []string{"get-marketplace-operation", "get-marketplace-plugin"},
				}, flags)
			}
			if flags.dryRun {
				return printJSONFiltered(cmd.OutOrStdout(), map[string]any{
					"dryRun":  true,
					"message": "Would prepare, submit and (with --wait) follow the install. Nothing was sent; run prepare-marketplace-plugin-install to see the preflight.",
					"steps":   []string{"prepare-marketplace-plugin-install", "submit-marketplace-plugin-operation", "get-marketplace-operation"},
				}, flags)
			}
			c, err := flags.newClient()
			if err != nil {
				return err
			}
			// Every read goes to the app: an install's state must never come
			// from the response cache.
			c.NoCache = true
			parent := cmd.Context()
			if parent == nil {
				parent = context.Background()
			}
			ctx, stop := signal.NotifyContext(parent, os.Interrupt)
			defer stop()

			result, runErr := runMarketplaceInstall(ctx, c, cmd.ErrOrStderr(), opts)
			if flags.asJSON || !isTerminal(cmd.OutOrStdout()) {
				if printErr := printJSONFiltered(cmd.OutOrStdout(), result, flags); printErr != nil && runErr == nil {
					return printErr
				}
			} else if runErr == nil {
				fmt.Fprintln(cmd.OutOrStdout(), result.Message)
			}
			return runErr
		},
	}
	cmd.Flags().BoolVar(&update, "update", false, "Update an existing Marketplace installation. Without it, install the plugin for the first time. It never replaces a local copy.")
	cmd.Flags().BoolVar(&wait, "wait", false, "Follow the install until it succeeds or fails. Without it, the command ends once the app accepts the install.")
	cmd.Flags().StringVar(&requestID, "request-id", "", "Follow an earlier request by its ID instead of starting a new install. It never prepares or submits: if the app has no record of the request, the command exits 8.")
	cmd.Flags().DurationVar(&waitTimeout, "wait-timeout", 20*time.Minute, "With --wait, stop waiting after this long. The install continues in the app.")
	return cmd
}
