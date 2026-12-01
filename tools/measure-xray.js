'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildXrayConfig, sampleMaterial } = require('../src/network/xray-config');
const { XRAY_VERSION } = require('../src/constants');

const ROOT = path.join(__dirname, '..');
const LINUX = path.join(ROOT, 'vendor', 'xray', 'linux-x64', 'xray');
const LOCAL = path.join(ROOT, 'vendor', 'xray', process.platform + '-' + process.arch, 'xray');

function run(bin, args) {
  const result = spawnSync(bin, args, { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  };
}

function fileInfo(bin) {
  return run('file', [bin]).stdout;
}

function matched(bin, pattern) {
  const piped = spawnSync('strings', [bin], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const text = piped.stdout || '';
  return [...text.matchAll(new RegExp(pattern, 'g'))].map((m) => m[0]);
}

function glibc(bin) {
  return [...new Set(matched(bin, 'GLIBC_[0-9.]+'))];
}

function goSettings(bin) {
  const rows = matched(bin, 'go1\\.[0-9.]+|GOAMD64=v[1-4]|CgoEnabled=[01]');
  return {
    go: rows.find((row) => row.startsWith('go1.')) || null,
    goamd64: rows.find((row) => row.startsWith('GOAMD64=')) || null,
    cgo: rows.find((row) => row.startsWith('CgoEnabled=')) || null,
  };
}

function cases() {
  const secret = sampleMaterial();
  const base = { kind: 'xray', protocol: 'vless', host: 'example.com', port: 443, security: 'tls', sni: 'example.com' };
  return [
    { name: 'vless-tcp-tls', profile: { ...base, network: 'tcp' }, secret },
    { name: 'vless-tcp-reality', profile: { ...base, network: 'tcp', security: 'reality', sni: 'www.microsoft.com' }, secret },
    { name: 'vless-grpc-tls', profile: { ...base, network: 'grpc', serviceName: 'grpc' }, secret },
    { name: 'vless-httpupgrade-tls', profile: { ...base, network: 'httpupgrade', path: '/up' }, secret },
    { name: 'vless-xhttp-tls', profile: { ...base, network: 'xhttp', path: '/xh' }, secret },
    { name: 'hysteria2', profile: { kind: 'xray', protocol: 'hysteria2', host: 'example.com', port: 443, sni: 'example.com' }, secret },
    { name: 'wireguard', profile: { kind: 'wireguard', protocol: 'wireguard', host: '203.0.113.10', port: 51820, address: '10.0.0.2/32', allowedIps: '0.0.0.0/0' }, secret },
  ];
}

function testConfigs(bin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-xray-'));
  const rows = [];
  for (const item of cases()) {
    const config = buildXrayConfig(item.profile, item.secret);
    const file = path.join(dir, item.name + '.json');
    fs.writeFileSync(file, JSON.stringify(config));
    const listen = config.inbounds[0].listen;
    const result = run(bin, ['run', '-test', '-c', file]);
    rows.push({
      name: item.name,
      listen,
      ok: result.status === 0,
      status: result.status,
      output: (result.stderr || result.stdout).split('\n').slice(0, 8).join('\n'),
    });
  }
  return rows;
}

function main() {
  const linuxFile = fileInfo(LINUX);
  const measured = {
    measuredAt: new Date().toISOString(),
    xrayVersion: XRAY_VERSION,
    carExecuted: false,
    linuxBinaryExecuted: false,
    configTestedOn: process.platform + '-' + process.arch,
    linux: {
      file: linuxFile,
      staticallyLinked: /statically linked/.test(linuxFile),
      glibc: glibc(LINUX),
      ...goSettings(LINUX),
    },
    localBinary: LOCAL,
    localVersion: run(LOCAL, ['version']).stdout,
    configs: testConfigs(LOCAL),
  };
  const out = path.join(ROOT, 'docs');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'COMPATIBILITY.measured.json'), JSON.stringify(measured, null, 2) + '\n');
  process.stdout.write(JSON.stringify(measured, null, 2) + '\n');
}

main();
