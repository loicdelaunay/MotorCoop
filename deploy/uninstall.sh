#!/usr/bin/env bash
# Retire MotorCoop : la ligne nginx, le service et /opt/motorcoop. Les classements restent.
#   bash /opt/motorcoop/current/deploy/uninstall.sh           garde /var/lib/motorcoop et /etc/motorcoop.env
#   bash /opt/motorcoop/current/deploy/uninstall.sh --purge   efface tout
exec bash "$(dirname -- "${BASH_SOURCE[0]}")/setup.sh" --uninstall "$@"
