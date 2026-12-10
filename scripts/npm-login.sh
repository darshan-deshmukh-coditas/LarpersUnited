#!/usr/bin/env bash
# Log in to the Sunset UI private registry with the read-only CI account (spec §7d, §8).
#
#   scripts/npm-login.sh && npm ci
#
# - Credentials: NPM_THERIXAI_USERNAME and NPM_THERIXAI_PASSWORD from the environment,
#   or else from the factory's .env (only these two names are read from it).
# - Registry: https://npm.therixai.com. NPM_THERIXAI_REGISTRY overrides it (tests use a
#   local fake registry).
# - The token goes ONLY to the user-level npm config (~/.npmrc, or $npm_config_userconfig).
#   The project's .npmrc is never written: it keeps just the scope line
#   `@coditas-ai:registry=https://npm.therixai.com/` and no token (UI-19).
# - The password is sent to curl on stdin, never on a command line.
# - A wrong password exits 1 with "registry 401". An unreachable registry exits 2.
#
# If the TARGET repo has its own scripts/npm-login.sh, the factory runs that one instead
# of this copy (spec §8).
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
env_file="${script_dir}/../.env"

read_env_var() { # read_env_var NAME -> value of NAME in .env (no sourcing)
  [[ -f "$env_file" ]] || return 0
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$env_file" | tail -n 1 | tr -d '\r' |
    sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

NPM_THERIXAI_USERNAME="${NPM_THERIXAI_USERNAME:-$(read_env_var NPM_THERIXAI_USERNAME)}"
NPM_THERIXAI_PASSWORD="${NPM_THERIXAI_PASSWORD:-$(read_env_var NPM_THERIXAI_PASSWORD)}"
registry="${NPM_THERIXAI_REGISTRY:-https://npm.therixai.com}"
registry="${registry%/}"

if [[ -z "$NPM_THERIXAI_USERNAME" || -z "$NPM_THERIXAI_PASSWORD" ]]; then
  echo "npm-login: NPM_THERIXAI_USERNAME and NPM_THERIXAI_PASSWORD must be set (env or .env)" >&2
  exit 1
fi

export NPM_THERIXAI_USERNAME NPM_THERIXAI_PASSWORD
body="$(node -e 'process.stdout.write(JSON.stringify({ name: process.env.NPM_THERIXAI_USERNAME, password: process.env.NPM_THERIXAI_PASSWORD }))')"
user_path="$(node -e 'process.stdout.write(encodeURIComponent(process.env.NPM_THERIXAI_USERNAME))')"

response_file="$(mktemp)"
trap 'rm -f "$response_file"' EXIT

set +e
status="$(printf '%s' "$body" | curl -sS -o "$response_file" -w '%{http_code}' \
  -X PUT -H 'Content-Type: application/json' -H 'Accept: application/json' \
  --data-binary @- "${registry}/-/user/org.couchdb.user:${user_path}")"
curl_exit=$?
set -e

if [[ $curl_exit -ne 0 ]]; then
  echo "npm-login: registry unreachable: ${registry} (curl exit ${curl_exit})" >&2
  exit 2
fi

case "$status" in
  2??) ;;
  401)
    echo "npm-login: registry 401: wrong NPM_THERIXAI_USERNAME or NPM_THERIXAI_PASSWORD for ${registry}" >&2
    exit 1
    ;;
  *)
    echo "npm-login: registry error HTTP ${status} from ${registry}" >&2
    exit 1
    ;;
esac

token="$(node -e '
  const fs = require("node:fs");
  const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (typeof body.token !== "string" || body.token === "") process.exit(3);
  process.stdout.write(body.token);
' "$response_file")" || {
  echo "npm-login: registry ${registry} returned no token" >&2
  exit 1
}

auth_key="//${registry#*://}/:_authToken"
npm config set "$auth_key" "$token" --location=user
echo "npm-login: logged in to ${registry} as ${NPM_THERIXAI_USERNAME} (token in user npm config)"
