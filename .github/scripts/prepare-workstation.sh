#!/usr/bin/env bash
# These installations use independent directories. The Compose build ignores
# host node_modules, and Playwright needs no running server until the tests start.
set -euo pipefail

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT

prepare_browser() {
  cd frontend || return 1
  npm ci && npx playwright install --with-deps chromium
}

start_stack() {
  docker compose up -d --build --wait --wait-timeout 180 frontend
}

install_sdk() {
  python -m pip install -e ./python-sdk
}

run_step() {
  local step=$1 started=$SECONDS status=0
  "$step" >"$logs/$step.log" 2>&1 || status=$?
  echo "$((SECONDS - started))" >"$logs/$step.seconds"
  return "$status"
}

steps=(start_stack prepare_browser install_sdk)
pids=()
for step in "${steps[@]}"; do
  run_step "$step" &
  pids+=("$!")
done

# Wait for every task before cleanup, even if an installation fails.
result=0
for i in "${!steps[@]}"; do
  step=${steps[$i]}
  status=0
  wait "${pids[$i]}" || status=$?
  duration=$(cat "$logs/$step.seconds")
  echo "::group::$step (${duration}s)"
  cat "$logs/$step.log"
  echo "::endgroup::"
  if (( status != 0 )); then
    echo "::error::$step failed with exit code $status"
    result=1
  fi
  echo "- $step completed in ${duration}s (exit $status)" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
done
exit "$result"
