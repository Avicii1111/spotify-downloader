'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');

const runFile = promisify(execFile);
const SPOTIFY_CLI = path.join(require('./spotify-installation.js'), 'spotify_cli.exe');

function trackIdFromUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new Error('A Spotify track URL is required.');
    }
    const match = url.pathname.match(/^\/(?:intl-[A-Za-z-]+\/)?track\/([A-Za-z0-9]{22})\/?$/);
    if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com' || !match) {
        throw new Error('Only https://open.spotify.com/track/ URLs are supported.');
    }
    return match[1];
}

async function lookup(uri, fields) {
    let stdout;
    try {
        ({ stdout } = await runFile(SPOTIFY_CLI, ['lookup', uri, '--fields', fields, '--format', 'json'], {
            windowsHide: true,
            encoding: 'utf8',
            timeout: 20000,
            maxBuffer: 2 * 1024 * 1024
        }));
    } catch {
        throw new Error('Spotify desktop metadata lookup failed. Open Spotify and sign in, then retry.');
    }
    let response;
    try {
        response = JSON.parse(stdout.replace(/^\uFEFF/, ''));
    } catch {
        throw new Error('Spotify desktop metadata lookup returned invalid JSON.');
    }
    const entity = response.entities?.find(item => item.uri === uri);
    if (!entity) throw new Error('Spotify desktop metadata lookup did not return the requested item.');
    return entity;
}

function field(entity, name) {
    return entity?.metadata?.find(item => item.field === name)?.value;
}

function artists(entity) {
    return (entity?.contributors || []).filter(item => /^spotify:artist:[A-Za-z0-9]{22}$/.test(item.uri || '') && item.name);
}

function releaseDate(value) {
    const match = String(value || '').match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/);
    if (!match || (match[2] && (+match[2] < 1 || +match[2] > 12)) || (match[3] && (+match[3] < 1 || +match[3] > 31))) return '';
    return match[1] + (match[2] ? '-' + match[2].padStart(2, '0') : '') + (match[3] ? '-' + match[3].padStart(2, '0') : '');
}

async function prepareTrack(url) {
    const id = trackIdFromUrl(url);
    const track = await lookup('spotify:track:' + id, 'duration,release_date');
    const trackArtists = artists(track);
    const durationMs = Number(field(track, 'duration'));
    const albumUri = track.parent?.uri;
    const albumMatch = /^spotify:album:([A-Za-z0-9]{22})$/.exec(albumUri || '');
    if (!track.name || !trackArtists.length || !Number.isFinite(durationMs) || durationMs <= 0 || !albumMatch || !track.parent?.name) {
        throw new Error('Spotify desktop returned incomplete track metadata; the download was not started.');
    }

    // Album lookup supplies the actual album artist and can fill a missing release date.
    let album;
    try {
        album = await lookup(albumUri, 'release_date');
    } catch {
        // These fields are optional; keep unknown information empty instead of guessing.
    }
    const albumArtists = artists(album);
    const date = releaseDate(field(track, 'release_date')) || releaseDate(field(album, 'release_date'));
    const song = {
        name: track.name,
        artists: trackArtists.map(item => item.name),
        artist: trackArtists[0].name,
        genres: [],
        disc_number: 0,
        disc_count: 0,
        album_name: album?.name || track.parent.name,
        album_artist: albumArtists.map(item => item.name).join(', '),
        duration: Math.floor(durationMs / 1000),
        year: date ? Number(date.slice(0, 4)) : 0,
        date,
        track_number: 0,
        tracks_count: 0,
        song_id: id,
        explicit: false,
        publisher: '',
        url: 'https://open.spotify.com/track/' + id,
        isrc: '',
        cover_url: track.image_url || album?.image_url || null,
        copyright_text: null,
        album_id: albumMatch[1],
        artist_id: trackArtists[0].uri.split(':')[2]
    };
    const queryPath = path.join(os.tmpdir(), 'spotify-track-' + randomUUID() + '.spotdl');
    await fs.writeFile(queryPath, JSON.stringify([song], null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return {
        queryPath,
        async cleanup() {
            try {
                await fs.unlink(queryPath);
            } catch (error) {
                if (error.code !== 'ENOENT') throw error;
            }
        }
    };
}

module.exports = { prepareTrack };
