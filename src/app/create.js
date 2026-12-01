'use strict';

const path = require('path');
const { SecretStore, ProfileStore, SettingsStore } = require('../network/store');
const { Logger } = require('../network/log');
const { Engine } = require('../network/engine');
const { Egress } = require('../network/egress');
const { XraySupervisor } = require('../network/supervisor');
const { Library } = require('../media/library');
const { Player } = require('../media/player');
const { resolveMedia } = require('../media/ytdlp');
const { YoutubeAuth, cacheDir } = require('../media/youtube-auth');
const { EGRESS_PORT, SOCKS_PORT } = require('../constants');

function createContext(options) {
  const root = options.root;
  const secrets = new SecretStore(path.join(root, 'secrets'));
  const profiles = new ProfileStore(path.join(root, 'profiles.json'), secrets);
  const settings = new SettingsStore(path.join(root, 'settings.json'));
  const log = new Logger(path.join(root, 'logs'), { secrets: () => secrets.values() });
  if (!profiles.list().some((item) => item.kind === 'direct')) {
    profiles.add({
      name: 'Direct',
      kind: 'direct',
      protocol: 'direct',
      role: 'none',
      enabled: true,
      protected: false,
      host: 'direct',
      port: 443,
    }, null);
  }
  const supervisor = options.supervisor || new XraySupervisor({
    binary: options.xrayBinary || '',
    dir: path.join(root, 'run'),
    port: options.socksPort || SOCKS_PORT,
  });
  const egress = options.egress === null ? null : (options.egress || new Egress({ port: options.egressPort || EGRESS_PORT }));
  const engine = new Engine({
    profiles,
    secrets,
    settings,
    log,
    supervisor,
    egress,
    probe: options.probe,
    now: options.now,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
  });
  const library = new Library(path.join(root, 'library'));
  library.ensureSample();
  const vehicleBox = { state: 'unknown', source: options.simulator ? 'simulator' : 'no_adapter' };
  const youtube = new YoutubeAuth({ dir: cacheDir(root) });
  const player = new Player({
    library,
    engine,
    vehicle: () => vehicleBox.state,
    allowVideoWhileDriving: () => settings.data.allowVideoWhileDriving === true,
    resolve: async (item, opts) => {
      const page = item.pageUrl || ('https://www.youtube.com/watch?v=' + encodeURIComponent(item.id));
      const media = await resolveMedia(page, opts);
      return media;
    },
  });
  return {
    root,
    simulator: options.simulator === true,
    secrets,
    profiles,
    settings,
    log,
    engine,
    library,
    player,
    supervisor,
    egress,
    vehicleBox,
    youtube,
    usbRoots: options.usbRoots || [],
  };
}

module.exports = { createContext };
