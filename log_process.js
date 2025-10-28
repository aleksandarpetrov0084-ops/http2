import process from 'process';



process.on('message', ({ reqID, action, message, path }) => {
    if (action === 'log') {
        process.send({ log: `[LOG PROCESS] Path: ${path} | ${message} | reqID: ${reqID}` });
    }
});
