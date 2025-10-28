import process from 'process';



process.on('message', ({ reqID, action, token }) => {
    if (action === 'useToken') {
        console.log(`[DB PROCESS] Token used: ${token} | reqID: ${reqID}`);
    }
});
