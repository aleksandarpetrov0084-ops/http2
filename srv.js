import { fork } from 'child_process';
import http2 from 'node:http2';
import fs from 'fs/promises';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { spawn } from 'child_process';
import { createClient } from 'redis';
import { type } from 'os';

const main_process_name = 'Main process';
const crypto_process_name = 'Crypto process';
const crypto_process_file = 'crypto_process.js'
const db_process_name = 'DB process';
const db_process_file = 'db_process.js'
const log_process_name = 'Log process';
const log_process_file = 'log_process.js'
const redis_process_name = 'Redis server process';
const redis_process_file = 'C:\\Users\\User\\source\\repos\\http2\\redis\\redis-server.exe'
const redis_process_config_file = 'C:\\Users\\User\\source\\repos\\http2\\redis\\redis.windows-service.conf'
const redis_process_port = '6380'
const redis_process_ip = '127.0.0.1'
const redis_client_url = `redis://${redis_process_ip}:${redis_process_port}`
const SECRET = 'topsecret'; // same as crypto worker

const redis_server = spawn(redis_process_file, [redis_process_config_file, '--port', redis_process_port, '--bind', redis_process_ip]);

await Promise.race([
    new Promise((resolve, reject) => {
        redis_server.stdout.on('data', (data) => {
            if (data.toString().includes('Ready to accept connections')) resolve();
        });
        redis_server.stderr.on('data', (err) => console.error(err.toString()));
    }),
    new Promise(resolve => setTimeout(resolve, 500)) // 1s fallback
]);

// Redis client
const redis = createClient({ url: redis_client_url });
redis.on('error', (err) => console.error('Redis error:', err));
await redis.connect();

// Processes
const crypto_process = fork(crypto_process_file);
const db_process = fork(db_process_file);
const log_process = fork(log_process_file); 

console.log(main_process_name, process.pid)
console.log(redis_process_name, redis_server.pid);
console.log(crypto_process_name, crypto_process.pid);
console.log(db_process_name, db_process.pid);
console.log(log_process_name, log_process.pid);

// Forward log_process messages to main console
log_process.on('message', (msg) => {
    if (msg.log) console.log(msg.log); console.log(typeof msg);
});

// Map request IDs to streams
const pending = new Map();

// Helper: send message to a worker and wait for response
const sendToProcess = (process, message) =>
    new Promise(resolve => {
        const listener = (msg) => {
            if (msg.reqID === message.reqID) {
                process.off('message', listener);
                resolve(msg);
            }
        };
        process.on('message', listener);
        process.send(message);
    });

// Helper: safely respond once
const respondOnce = (reqID, stream, resObj) => {
    if (!pending.has(reqID)) return;
    stream.respond(resObj.headers || { ':status': 200, 'content-type': 'application/json' });
    stream.end(JSON.stringify(resObj.body || {}));
    pending.delete(reqID);
};

// Read TLS certs
const key = await fs.readFile('./key/key.pem');
const cert = await fs.readFile('./cert/cert.pem');
const server = http2.createSecureServer({ key, cert });

server.on('stream', async (stream, headers) => {
    const path = headers[':path'];
    if (path !== '/api/v1/web') {
        stream.respond({ ':status': 404, 'content-type': 'application/json' });
        stream.end(JSON.stringify({ error: 'Not found' }));
        return;
    }

    const reqID = crypto.randomUUID();
    pending.set(reqID, stream);

    // --- Get token from cookie or x-token header ---
    const cookieHeader = headers['cookie'] || '';
    const cookies = Object.fromEntries(
        cookieHeader.split(';').map(c => c.trim().split('=').map(decodeURIComponent))
    );
    const token = headers['x-token'] || cookies.token;

    let isValid = false;
    let payload;

    if (token) {
        try {
            payload = jwt.verify(token, SECRET);
            isValid = true;
        } catch {
            isValid = false;
        }
    }
    let session = token ? await redis.get(`session:${token}`) : null;

    if (!session) {
        log_process.send({ reqID, action: 'log', message: 'Token missing in Redis' });
        // generate new token
    } else {
        db_process.send({ reqID, action: 'useToken', token });
        log_process.send({ reqID, action: 'log', message: 'Token used' });
    }

    // Helper to log asynchronously
    const log = (message) => log_process.send({ reqID, action: 'log', message, path });

    if (!isValid) {
        // --- Generate new token ---
        const { result } = await sendToWorker(crypto_process, { reqID, action: 'generateToken' });

        // Store session metadata in Redis using payload.id
        await redis.set(`session:${result.payload.id}`, JSON.stringify({ createdAt: Date.now() }), { EX: 1800 });

        respondOnce(reqID, stream, {
            headers: {
                ':status': 200,
                'content-type': 'application/json',
                'set-cookie': `token=${result.token}; Max-Age=1800; HttpOnly; Secure; Path=/`
            },
            body: { message: result.message, token: result.token }
        });

        log('Created new token');
    } else {
        // --- Token exists, continue normal flow ---
        db_process.send({ reqID, action: 'useToken', token });
        log('Token used');

        respondOnce(reqID, stream, {
            headers: {
                ':status': 200,
                'content-type': 'application/json',
                'set-cookie': `token=${token}; Max-Age=1800; HttpOnly; Secure; Path=/`
            },
            body: { message: 'Token valid', token }
        });
    }
});

server.listen(443, () => console.log('HTTP/2 server running on 443'));
