#!/usr/bin/env bash
# Development trusted setup of the circuits. For each circuits/src/<name>.circom,
# writes to circuits/artifacts/ the compiled circuit (<name>.wasm), the proving
# key (<name>.zkey) and the verification key (<name>.vkey.json).
#
# Phase 1 is the public Perpetual Powers of Tau of PSE (80 contributions).
# Phase 2 has a single random contribution: whoever runs this script could
# forge proofs, so the keys are for development only.
#
# With --check, writes nothing and fails unless circuits/artifacts/ matches the
# current circuits: same compiled circuit, proving key built from the circuit
# and the Powers of Tau, verification key of that proving key.
#
# Usage: scripts/setup_circuits.sh [--check] (from any directory)
# Needs circom 2.2.3, sha256sum and curl. Rerun it after any change to a circuit.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$ROOT/circuits/build"
ARTIFACTS="$ROOT/circuits/artifacts"
SNARKJS="$ROOT/node_modules/.bin/snarkjs"

# Powers of Tau for circuits of up to 2^15 constraints. Its SHA-256 was computed
# when it was pinned, after checking it with `snarkjs powersoftau verify`
PTAU_URL="https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_15.ptau"
PTAU_SHA256="4a8eb5a754ed4710d6ad603c2e1a89c72325a448e4474f8694d2c71c7c272f3d"
PTAU="$BUILD/ppot_0080_15.ptau"

check=false
case "${1:-}" in
  "") ;;
  --check) check=true ;;
  *)
    echo "usage: $0 [--check]" >&2
    exit 1
    ;;
esac

for tool in circom sha256sum curl; do
  if ! command -v "$tool" >/dev/null; then
    echo "error: $tool is not installed" >&2
    exit 1
  fi
done
if [ ! -x "$SNARKJS" ]; then
  echo "error: snarkjs is not installed: run npm install from the repository root" >&2
  exit 1
fi

mkdir -p "$BUILD" "$ARTIFACTS"

if [ ! -f "$PTAU" ]; then
  curl -sSfL -o "$PTAU.tmp" "$PTAU_URL"
  mv "$PTAU.tmp" "$PTAU"
fi
echo "$PTAU_SHA256  $PTAU" | sha256sum --check --quiet

# Runs a command quietly, printing its output only if it fails
quiet() {
  local output
  if ! output="$("$@" 2>&1)"; then
    echo "$output" >&2
    return 1
  fi
}

# Fails unless the artifacts of circuit `name` match the circuit just compiled
check_artifacts() {
  local name="$1"
  if ! cmp -s "$BUILD/${name}_js/$name.wasm" "$ARTIFACTS/$name.wasm"; then
    echo "error: $name.wasm is not the compiled circuit" >&2
    return 1
  fi
  if ! quiet "$SNARKJS" zkey verify "$BUILD/$name.r1cs" "$PTAU" "$ARTIFACTS/$name.zkey"; then
    echo "error: $name.zkey does not match the circuit" >&2
    return 1
  fi
  # `set -e` does not apply here (called in an `if`): every failure must return
  rm -f "$BUILD/$name.vkey.json"
  quiet "$SNARKJS" zkey export verificationkey "$ARTIFACTS/$name.zkey" "$BUILD/$name.vkey.json" ||
    return 1
  if ! cmp -s "$BUILD/$name.vkey.json" "$ARTIFACTS/$name.vkey.json"; then
    echo "error: $name.vkey.json is not the verification key of $name.zkey" >&2
    return 1
  fi
}

failed=0
for circuit in "$ROOT"/circuits/src/*.circom; do
  name="$(basename "$circuit" .circom)"
  echo "== $name"
  quiet circom "$circuit" --r1cs --wasm --prime bn128 -l "$ROOT/node_modules" -o "$BUILD"
  if [ "$check" = true ]; then
    if check_artifacts "$name"; then
      echo "artifacts up to date"
    else
      failed=1
    fi
    continue
  fi
  "$SNARKJS" groth16 setup "$BUILD/$name.r1cs" "$PTAU" "$BUILD/${name}_0000.zkey"
  "$SNARKJS" zkey contribute "$BUILD/${name}_0000.zkey" "$ARTIFACTS/$name.zkey" \
    --name="zeth development setup" -e="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')"
  "$SNARKJS" zkey verify "$BUILD/$name.r1cs" "$PTAU" "$ARTIFACTS/$name.zkey"
  "$SNARKJS" zkey export verificationkey "$ARTIFACTS/$name.zkey" "$ARTIFACTS/$name.vkey.json"
  cp "$BUILD/${name}_js/$name.wasm" "$ARTIFACTS/$name.wasm"
done

if [ "$failed" -ne 0 ]; then
  echo "error: run scripts/setup_circuits.sh to update circuits/artifacts/" >&2
fi
exit "$failed"
