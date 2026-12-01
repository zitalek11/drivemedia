'use strict';

// Video is allowed when the car is confirmed parked.
// The experimental flag is off unless the user turns it on.
// It allows a picture while driving, and also while the state is unknown,
// because this build has no park sensor. It does not read CAN.

function normalizeState(input) {
  const value = typeof input === 'string' ? input : (input && input.state);
  if (value === 'parked' || value === 'driving' || value === 'unknown') return value;
  return 'unknown';
}

function gatePlayback(input, options) {
  const state = normalizeState(input);
  const allowMoving = !!(options && options.allowVideoWhileDriving);
  if (state === 'parked') {
    return { state, video: true, audio: true, code: null, experimental: false };
  }
  if (allowMoving) {
    return { state, video: true, audio: true, code: null, experimental: true };
  }
  if (state === 'driving') {
    return { state, video: false, audio: true, code: 'DRIVING', experimental: false };
  }
  return { state, video: false, audio: false, code: 'VEHICLE_UNKNOWN', experimental: false };
}

module.exports = { gatePlayback, normalizeState };
