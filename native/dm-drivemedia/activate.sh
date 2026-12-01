#!/bin/sh
# Activates only on a head unit that already has MGU Store, or into a DESTDIR
# used by the local install test. It does not remount the system, change
# routes, or touch other applications.
set -eu
UIDN=39941
NAME=dm-drivemedia
if [ -n "${DRIVEMEDIA_DESTDIR:-}" ]; then
  mkdir -p "$DRIVEMEDIA_DESTDIR/var/opt/dm-drivemedia/state"
  printf '%s\n' "$UIDN" > "$DRIVEMEDIA_DESTDIR/var/opt/dm-drivemedia/state/internet-uids"
  chmod 644 "$DRIVEMEDIA_DESTDIR/var/opt/dm-drivemedia/state/internet-uids"
  exit 0
fi
if [ ! -d /var/opt/mgu-deploy ]; then
  echo "activate: mgu-deploy is not on this machine; nothing was changed" >&2
  exit 2
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "activate: root is required on the head unit" >&2
  exit 1
fi
if id "$NAME" >/dev/null 2>&1; then
  current=$(id -u "$NAME")
  if [ "$current" != "$UIDN" ]; then
    echo "activate: $NAME exists with uid $current" >&2
    exit 1
  fi
else
  if grep -q ":${UIDN}:" /etc/passwd; then
    echo "activate: uid $UIDN is already in use" >&2
    exit 1
  fi
  useradd -r -u "$UIDN" -s /usr/sbin/nologin -d /var/opt/dm-drivemedia "$NAME"
fi
mkdir -p /var/opt/dm-drivemedia/state
printf '%s\n' "$UIDN" > /var/opt/dm-drivemedia/state/internet-uids
chmod 644 /var/opt/dm-drivemedia/state/internet-uids
exit 0
