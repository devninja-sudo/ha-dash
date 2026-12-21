#!/bin/sh
set -eu

case "${1:-}" in
  *Username*) printf '%s\n' "x-access-token" ;;
  *Password*) cat /etc/ha-dash/github-token ;;
  *) exit 1 ;;
esac
