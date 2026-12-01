'use strict';

// Identifiers are unique so DriveMedia can be installed beside RideTube
// and jap-wireproxy. Ports are loopback-only and are not the Store proxy,
// RideTube's control socket, or wireproxy's SOCKS port.

module.exports = {
  APP_ID: 'dm_drivemedia',
  TOOL_ID: 'dm-drivemedia',
  VERSION: '0.1.0',
  // Chosen away from RideTube's observed internet uid 12709 and jap-wireproxy's 3921.
  // The car install refuses this uid if it is already in the passwd database.
  INTERNET_UID: 39941,
  INTERNET_USER: 'dm-drivemedia',
  SOCKS_HOST: '127.0.0.1',
  SOCKS_PORT: 18765,
  EGRESS_HOST: '127.0.0.1',
  EGRESS_PORT: 18766,
  UI_HOST: '127.0.0.1',
  UI_PORT: 18770,
  CONTROL_SOCKET: '/run/dm-drivemedia/ctl.sock',
  STATE_DIR: '/var/opt/dm-drivemedia',
  CONTENT_HOST: 'www.youtube.com',
  REACH_HOST: 'cp.cloudflare.com',
  PROBE_TIMEOUT_MS: 8000,
  MAX_ATTEMPTS: 8,
  MAX_LOG_BYTES: 1024 * 1024,
  LOG_FILES: 3,
  CACHE_LIMIT_BYTES: 512 * 1024 * 1024,
  MIN_FREE_DISK: 512 * 1024 * 1024,
  MIN_FREE_RAM: 200 * 1024 * 1024,
  XRAY_VERSION: 'v26.11.9',
};
