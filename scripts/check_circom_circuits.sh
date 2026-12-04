#!/usr/bin/env bash
# Static analysis of the circuits, failing on any finding:
# - circom --inspect: e.g. a signal in no constraint (CA01), such as a public
#   input that would not be bound to the proof;
# - circomspect: every rule, except CS0017 on the binding constraints
#   `signal s <== x * x;` of the inputs listed in the circuit's
#   `// @unused-public-inputs x y` tag (public inputs only bound to the proof).
#
# Usage: scripts/check_circom_circuits.sh (from any directory)
# Needs circom 2.2.3, circomspect (cargo install circomspect --version 0.9.0
# --locked) and jq.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CIRCUITS=("$ROOT"/circuits/src/*.circom)

for tool in circom circomspect jq; do
  if ! command -v "$tool" >/dev/null; then
    echo "error: $tool is not installed" >&2
    exit 1
  fi
done

# Prints an error, as a GitHub annotation when running in GitHub Actions
report_error() {
  local file="$1" line="$2" message="$3"
  if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
    echo "::error file=$file,line=$line::$message"
  else
    echo "error: $file:$line: $message" >&2
  fi
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0

# circom --inspect exits with 0 even when it warns: its output is checked
for circuit in "${CIRCUITS[@]}"; do
  relative="${circuit#"$ROOT"/}"
  if ! output="$(circom --inspect --r1cs -l "$ROOT/node_modules" \
    -l "$ROOT/node_modules/circomlib/circuits" -o "$tmp" "$circuit" 2>&1)"; then
    echo "$output" >&2
    report_error "$relative" 1 "circom failed to compile"
    failed=1
  elif [[ "$output" == *warning* ]]; then
    echo "$output" >&2
    report_error "$relative" 1 "circom --inspect warning"
    failed=1
  fi
done

# circomspect exits with 1 when it finds issues: they are checked below
sarif="$tmp/circomspect.sarif"
status=0
circomspect -L "$ROOT/node_modules" -L "$ROOT/node_modules/circomlib/circuits" -s "$sarif" "${CIRCUITS[@]}" || status=$?
if [ "$status" -gt 1 ] || [ ! -s "$sarif" ]; then
  echo "error: circomspect failed to run (exit code $status)" >&2
  exit 1
fi

# Returns whether line `line` of `file` is `signal s <== x * x;` with x listed
# in the file's @unused-public-inputs tag
is_binding_constraint() {
  local file="$1" line="$2" code unused
  code="$(sed -n "${line}p" "$file")"
  unused="$(sed -nE 's|^[[:space:]]*//[[:space:]]*@unused-public-inputs[[:space:]]+||p' "$file")"
  [[ "$code" =~ ^[[:space:]]*signal[[:space:]]+[A-Za-z0-9_]+[[:space:]]*\<==[[:space:]]*([A-Za-z0-9_]+)[[:space:]]*\*[[:space:]]*([A-Za-z0-9_]+)[[:space:]]*\;[[:space:]]*$ ]] &&
    [ "${BASH_REMATCH[1]}" = "${BASH_REMATCH[2]}" ] &&
    [[ " $unused " == *" ${BASH_REMATCH[1]} "* ]]
}

# Findings are extracted first: a jq failure in the loop's input would go
# unnoticed and skip them
findings="$tmp/findings.tsv"
if ! jq -r '.runs[0].results[]
  | [.ruleId,
     (.locations[0].physicalLocation.artifactLocation.uri | sub("^file://"; "")),
     .locations[0].physicalLocation.region.startLine]
  | @tsv' "$sarif" >"$findings"; then
  echo "error: cannot read the circomspect findings" >&2
  exit 1
fi

while IFS=$'\t' read -r rule file line; do
  relative="${file#"$ROOT"/}"
  if [ "$rule" = "CS0017" ] && is_binding_constraint "$file" "$line"; then
    echo "Allowed (binding constraint): $relative:$line"
  else
    report_error "$relative" "$line" "circomspect $rule"
    failed=1
  fi
done <"$findings"

if [ "$failed" -eq 0 ]; then
  echo "circom --inspect and circomspect: no unexpected finding"
fi
exit "$failed"
