#!/bin/sh
# Container entry point. Uses ADMIN_TOKEN from the environment (set it as a
# secret on the host). If none is set, generates one and prints it once to the
# container log so the operator can read it there.
set -e
if [ -z "$ADMIN_TOKEN" ]; then
  ADMIN_TOKEN="$(openssl rand -base64 32)"
  export ADMIN_TOKEN
  echo "ADMIN_TOKEN was not set; generated one for this run: $ADMIN_TOKEN"
fi
exec npx tsx src/server.ts
