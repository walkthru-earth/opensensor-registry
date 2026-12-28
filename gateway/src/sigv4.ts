// AWS Signature Version 4 for a PUT to S3 with signed headers and no query. A board signs its request to this Worker with it,
// and this Worker signs its own request to source.coop. Both sides of the signature are made here.
const encoder = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer> | ArrayBuffer;

export const toHex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (data: Bytes) => toHex(await crypto.subtle.digest('SHA-256', data));

const keyOf = (key: Bytes) => crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
export const hmac = async (key: Bytes, text: string) => crypto.subtle.sign('HMAC', await keyOf(key), encoder.encode(text));

export type Signed = {
  // The path as it is on the wire. It is never decoded or tidied here, since the signature covers exactly this text.
  path: string;
  // In the order of the names, in lower case.
  headers: [name: string, value: string][];
  payload: string;
  // YYYYMMDDTHHMMSSZ
  date: string;
  region: string;
};

export const scopeOf = ({ date, region }: Signed) => `${date.slice(0, 8)}/${region}/s3/aws4_request`;
export const namesOf = ({ headers }: Signed) => headers.map(([name]) => name).join(';');

const textToSign = async (request: Signed) => {
  const canonical = ['PUT', request.path, '', ...request.headers.map(([name, value]) => `${name}:${value}`), '', namesOf(request), request.payload].join('\n');
  return `AWS4-HMAC-SHA256\n${request.date}\n${scopeOf(request)}\n${await sha256(encoder.encode(canonical))}`;
};

const signingKey = async (secret: string, { date, region }: Signed) => {
  let key: Bytes = encoder.encode(`AWS4${secret}`);
  for (const part of [date.slice(0, 8), region, 's3', 'aws4_request']) key = await hmac(key, part);
  return key;
};

export const authorizationOf = async (request: Signed, id: string, secret: string) => {
  const signature = toHex(await hmac(await signingKey(secret, request), await textToSign(request)));
  return `AWS4-HMAC-SHA256 Credential=${id}/${scopeOf(request)}, SignedHeaders=${namesOf(request)}, Signature=${signature}`;
};

// signature has 64 hexadecimal digits. The compare takes the same time for each wrong one.
export const isSignedWith = async (request: Signed, secret: string, signature: string) =>
  crypto.subtle.verify('HMAC', await keyOf(await signingKey(secret, request)), Uint8Array.from(signature.match(/../g) ?? [], (b) => parseInt(b, 16)),
    encoder.encode(await textToSign(request)));
