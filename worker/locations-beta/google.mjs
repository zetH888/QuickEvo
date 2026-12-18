const clientId = '254832331994-8hj0p8ffq977k9nh25bo2p893r0k8q0v.apps.googleusercontent.com';
const bytes = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(bytes(s)));
const encode = s => new TextEncoder().encode(s);
let cached;

async function keys() {
    if (cached?.until > Date.now()) return cached.keys;
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', {signal:AbortSignal.timeout(6000)});
    if (!r.ok) throw Error('keys');
    const age = Number(r.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 0);
    cached = {keys:(await r.json()).keys,until:Date.now()+Math.min(age,3600)*1000};
    return cached.keys;
}

export async function identity(token, getKeys=keys) {
    if (!token || token.length>8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
    const [head,body,sig] = token.split('.');
    let header, claims, signature;
    try { header=json(head); claims=json(body); signature=bytes(sig); } catch { return null; }
    if (header?.alg !== 'RS256' || !header.kid || claims?.aud !== clientId ||
        !['https://accounts.google.com','accounts.google.com'].includes(claims.iss) ||
        (claims.azp && claims.azp !== clientId) || !Number.isInteger(claims.exp) ||
        claims.exp <= Date.now()/1000 || !Number.isInteger(claims.iat) || claims.iat > Date.now()/1000+60 ||
        claims.email_verified !== true || typeof claims.email !== 'string' ||
        typeof claims.sub !== 'string' || !claims.sub) return null;
    const jwk = (await getKeys()).find(k=>k.kid===header.kid && k.kty==='RSA' && k.use==='sig');
    if (!jwk) return null;
    const algorithm = 'RSASSA-PKCS1-v1_5';
    const key = await crypto.subtle.importKey('jwk',jwk,{name:algorithm,hash:'SHA-256'},false,['verify']);
    if (!await crypto.subtle.verify(algorithm,key,signature,encode(head+'.'+body))) return null;
    return {email:claims.email.toLowerCase(),sub:claims.sub};
}

export async function roleFor(db,user) {
    const hash = await crypto.subtle.digest('SHA-256',encode(user.email));
    const email = Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
    const row = await db.prepare('SELECT role,google_sub FROM catalog_roles WHERE email_hash=?').bind(email).first();
    if (!row) return null;
    if (row.google_sub !== null) return row.google_sub === user.sub ? row.role : null;
    if (!user.email.endsWith('@gmail.com')) return null;
    return (await db.prepare('UPDATE catalog_roles SET google_sub=? WHERE email_hash=? AND (google_sub IS NULL OR google_sub=?) RETURNING role')
        .bind(user.sub,email,user.sub).first())?.role ?? null;
}
