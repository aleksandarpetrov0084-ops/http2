import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import process from 'process';

const SECRET = 'topsecret'; // use env variable in production



process.on('message', (msg) => {
    const { reqID, action } = msg;

    if (action === 'generateToken') {
        const payload = { id: crypto.randomUUID() };
        const token = jwt.sign(payload, SECRET, { expiresIn: '30m' });

        process.send({ reqID, result: { token, payload, message: 'Token generated' } });
    }
});
