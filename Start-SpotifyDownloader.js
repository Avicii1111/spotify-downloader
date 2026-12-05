'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile, execFileSync } = require('node:child_process');

const root = __dirname;
const logs = path.join(root, 'Logs');
fs.mkdirSync(logs, { recursive: true });
const environment = {
    ...process.env,
    PATH: [path.join(root, 'Spicetify'), path.join(root, 'spotdl-venv', 'Scripts'), process.env.PATH].join(path.delimiter),
};
try {
    const internetSettings = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const enabled = execFileSync('reg.exe', ['query', internetSettings, '/v', 'ProxyEnable'], {encoding:'utf8',windowsHide:true});
    if (/REG_DWORD\s+0x1\b/i.test(enabled)) {
        const setting = execFileSync('reg.exe', ['query', internetSettings, '/v', 'ProxyServer'], {encoding:'utf8',windowsHide:true});
        let proxy = setting.match(/ProxyServer\s+REG_SZ\s+(.+)/i)?.[1]?.trim();
        if (proxy?.includes('=')) {
            const entries = Object.fromEntries(proxy.split(';').map(entry => entry.split('=')));
            proxy = entries.https || entries.http;
        }
        if (proxy) {
            if (!proxy.includes('://')) proxy = 'http://' + proxy;
            new URL(proxy);
            environment.HTTP_PROXY ||= proxy;
            environment.HTTPS_PROXY ||= proxy;
            environment.NO_PROXY = [environment.NO_PROXY, 'localhost', '127.0.0.1', '::1'].filter(Boolean).join(',');
        }
    }
} catch (error) {
    fs.appendFileSync(path.join(logs, 'launcher-error.log'), `${new Date().toISOString()} Could not read system proxy: ${error.message}\n`);
}
const serverScript = path.join(root, 'Extensions', 'download-server.js');
const healthURL = 'http://127.0.0.1:3001/health';

async function healthy() {
    try {
        const response = await fetch(healthURL, { signal: AbortSignal.timeout(1500) });
        return response.ok && (await response.json()).status === 'ok';
    } catch { return false; }
}

function launch(executable, args, detached, logName) {
    const stdout = fs.openSync(path.join(logs, logName + '.log'), 'a');
    const stderr = fs.openSync(path.join(logs, logName + '-error.log'), 'a');
    const child = spawn(executable, args, {
        cwd: root,
        env: environment,
        detached,
        windowsHide: true,
        stdio: ['ignore', stdout, stderr],
    });
    fs.closeSync(stdout);
    fs.closeSync(stderr);
    child.on('error', error => {
        fs.appendFileSync(path.join(logs, 'launcher-error.log'), `${new Date().toISOString()} ${error.stack}\n`);
        process.exitCode = 1;
    });
    if (detached) child.unref();
    return child;
}

function execute(executable, args, acceptedExitCodes = [0]) {
    return new Promise((resolve, reject) => {
        fs.appendFileSync(path.join(logs, 'launcher-events.log'), `${new Date().toISOString()} Starting ${path.basename(executable)}\n`);
        execFile(executable, args, { cwd: root, env: environment, windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => {
            fs.appendFileSync(path.join(logs, 'spotify-launch.log'), stdout || '');
            if (stderr) fs.appendFileSync(path.join(logs, 'spotify-launch-error.log'), stderr);
            if (error && !acceptedExitCodes.includes(error.code)) reject(error);
            else resolve(stdout || '');
        });
    });
}

async function main() {
    if (!(await healthy())) {
        fs.accessSync(serverScript, fs.constants.R_OK);
        const server = launch(process.execPath, [serverScript], true, 'download-server');
        let serverFailure;
        server.once('error', error => { serverFailure = error; });
        server.once('exit', (code, signal) => { serverFailure = new Error(`Download server exited (${code ?? signal}). See ${path.join(logs, 'download-server-error.log')}`); });
        fs.writeFileSync(path.join(root, 'download-server.pid'), String(server.pid));
        let ready = false;
        for (let attempt = 0; attempt < 20; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 250));
            if (serverFailure) throw serverFailure;
            if (await healthy()) { ready = true; break; }
        }
        if (!ready) throw new Error(`Download server did not start. Check ${logs}.`);
    }
    if (process.argv.includes('--server-only')) return;
    const spotifyDirectory = require('./spotify-installation.js');
    if (process.argv.includes('--refresh-assets')) {
        await execute('spicetify.exe', ['apply']);
    }
    const spotifyCLI = path.join(spotifyDirectory, 'spotify_cli.exe');
    fs.accessSync(spotifyCLI, fs.constants.R_OK);
    const clientArguments = ['open'];
    if (process.argv.includes('--diagnostics')) {
        clientArguments.push('--remote-debugging-port=9222', '--remote-debugging-address=127.0.0.1', '--enable-logging', '--log-file=' + path.join(logs, 'spotify-debug.log'));
    }
    await execute(spotifyCLI, clientArguments);
    fs.appendFileSync(path.join(logs, 'launcher-events.log'), `${new Date().toISOString()} Spotify launch request completed\n`);
}

main().catch(error => {
    fs.appendFileSync(path.join(logs, 'launcher-error.log'), `${new Date().toISOString()} ${error.stack}\n`);
    process.exitCode = 1;
});
