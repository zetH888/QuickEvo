import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';

const root = resolve('dist/pages');
const base = '/QuickEvo/';
const types = {
    '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript',
    '.json': 'application/json', '.mjs': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml'
};

createServer(async (request, response) => {
    try {
        const { pathname } = new URL(request.url, 'http://127.0.0.1');
        if (!pathname.startsWith(base)) throw new Error('Outside the Pages base path');
        const subpath = decodeURIComponent(pathname.slice(base.length));
        const file = resolve(root, subpath.endsWith('/') || !subpath ? subpath + 'index.html' : subpath);
        const fromRoot = relative(root, file);
        if (isAbsolute(fromRoot) || fromRoot.split(/[\\/]/)[0] === '..' || !(await stat(file)).isFile()) {
            throw new Error('Unknown file');
        }
        response.setHeader('content-type', types[extname(file)] || 'application/octet-stream');
        if (request.method === 'HEAD') response.end();
        else createReadStream(file).pipe(response);
    } catch {
        response.writeHead(404).end();
    }
}).listen(8769, '127.0.0.1');
