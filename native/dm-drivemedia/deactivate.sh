#!/bin/sh
# Removes only DriveMedia's user and state. Refuses to run on a machine
# that does not have the MGU deploy tool, unless a DESTDIR test root is set.
set -eu
NAME=dm-drivemedia
if [ -n "${DRIVEMEDIA_DESTDIR:-}" ]; then
  rm -rf "$DRIVEMEDIA_DESTDIR/var/opt/dm-drivemedia" \
    "$DRIVEMEDIA_DESTDIR/etc/systemd/system/dm-drivemedia.service" \
    "$DRIVEMEDIA_DESTDIR/etc/systemd/system/multi-user.target.wants/dm-drivemedia.service"
  exit 0
fi
if [ ! -d /var/opt/mgu-deploy ]; then
  echo "deactivate: mgu-deploy is not on this machine; nothing was changed" >&2
  exit 2
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "deactivate: root is required on the head unit" >&2
  exit 1
fi
if id "$NAME" >/dev/null 2>&1; then
  if ! pgrep -u "$NAME" >/dev/null 2>&1; then
    userdel "$NAME" || true
  fi
fi
rm -rf /var/opt/dm-drivemedia /run/dm-drivemedia
rm -f /etc/systemd/system/dm-drivemedia.service \
  /etc/systemd/system/multi-user.target.wants/dm-drivemedia.service
exit 0
