'use strict';
/*
 * Talking to a district's StudentVUE server. Shared by the local program (server.js)
 * and the hosted Worker (hosted/src), so it only uses things both have: fetch,
 * URL, TextEncoder and btoa. No Node-only modules.
 *
 * It speaks the interface the "StudentVUE (New)" app uses and falls back to the
 * older one for districts that have not upgraded. Both are unofficial (not
 * published by Edupoint), so a district can change or block them at any time.
 * This code does not try to get around such blocks.
 */

// New interface (JSON). Header values are the ones the public docs list.
const JSON_PATH = '/api/v1/mobile/PXPWebServices';
const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'User-Agent': 'ksoap',
  AppNameOSAndVersion: 'StudentVUE|Android|1.9.16',
};
// Old interface (SOAP), still used by districts that have not upgraded.
const SOAP_PATH = '/Service/PXPCommunication.asmx';
const SOAP_ACTION = 'http://edupoint.com/webservices/ProcessWebServiceRequest';

const UPSTREAM_TIMEOUT_MS = 20000;
const MAX_UPSTREAM_BYTES = 15 * 1024 * 1024;
// District servers hiccup: a dropped connection, or a "busy, try again" answer. Those are tried again
// after a short, slightly random pause. A slow server is not (waiting twice as long helps nobody),
// and neither is anything the district actually answered, such as a wrong password.
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const RETRY_WAITS_MS = [200, 700];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const BUSY = 'The district server is having trouble right now. Gradeline will keep trying.';

class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function xmlEscape(s) {
  return String(s).replace(/[<>&'"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

// Decodes exactly one level of XML entities (single pass, so "&amp;lt;" -> "&lt;").
function xmlUnescape(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, e) => {
    switch (e) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(code); } catch { return m; }
      }
    }
  });
}

const firstLine = (msg, fallback) => String(msg || '').split(/\r?\n/)[0].slice(0, 300) || fallback;

function base64(text) {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function isIPAddress(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
}

// Turns whatever the user pasted (host, login-page URL, ...) into the district's base address.
function districtBase(input, allowInsecure) {
  let raw = String(input || '').trim();
  if (!raw) throw new AppError(400, 'Enter your district\'s StudentVUE address.');
  if (raw.length > 300) throw new AppError(400, 'That district address is too long.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = 'https://' + raw;
  let u;
  try { u = new URL(raw); } catch { throw new AppError(400, 'That district address is not a valid URL.'); }
  if (u.username || u.password) throw new AppError(400, 'The district address must not contain a username or password.');
  if (!allowInsecure) {
    // Someone who types http:// still gets a secure connection: we upgrade rather than send anything in the clear.
    if (u.protocol === 'http:' && !u.port) u = new URL(u.href.replace(/^http:/i, 'https:'));
    if (u.protocol !== 'https:') throw new AppError(400, 'The district address must start with https://');
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (isIPAddress(host) || !host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|test)$/.test(host)) {
      throw new AppError(400, 'The district address must be a public StudentVUE website.');
    }
  } else if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new AppError(400, 'Unsupported address.');
  }
  const segs = u.pathname.split('/').filter(Boolean);
  const cut = segs.findIndex((s) => /^(service|api)$/i.test(s));
  if (cut !== -1) segs.length = cut;
  while (segs.length && /\.(aspx|asmx|html?)$/i.test(segs[segs.length - 1])) segs.pop();
  return u.origin + (segs.length ? '/' + segs.join('/') : '');
}
const serviceUrlFor = (input, allowInsecure) => districtBase(input, allowInsecure) + SOAP_PATH;

function cleanCredential(value, name, max) {
  if (typeof value !== 'string' || !value) throw new AppError(400, `Enter your ${name}.`);
  // Control characters are not valid in XML and never appear in real credentials.
  if (value.length > max || /[\u0000-\u001f]/.test(value)) throw new AppError(400, `That ${name} is not valid.`);
  return value;
}

// One POST to the district. Never follows redirects, so a password or token
// cannot be forwarded to a different address.
async function upstreamPost(url, headers, body, retries = RETRY_WAITS_MS.length) {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= retries;
    const wait = () => pause((RETRY_WAITS_MS[attempt] || 700) * (0.75 + Math.random() * 0.5));
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (res.status >= 300 && res.status < 400) {
        throw new AppError(502, 'The district server tried to redirect somewhere else. Use the exact address of your StudentVUE login page.');
      }
      if (RETRY_STATUS.has(res.status) && !last) {
        try { if (res.body) await res.body.cancel(); } catch { /* nothing to drain */ }
        await wait();
        continue;
      }
      if (Number(res.headers.get('content-length') || 0) > MAX_UPSTREAM_BYTES) throw new AppError(502, 'The district server sent too much data.');
      const text = await res.text();
      if (text.length > MAX_UPSTREAM_BYTES) throw new AppError(502, 'The district server sent too much data.');
      return { status: res.status, text };
    } catch (err) {
      if (err instanceof AppError) throw err;
      const code = (err && err.cause && err.cause.code) || '';
      if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new AppError(504, 'The district server took too long to answer.');
      }
      if (code === 'ENOTFOUND') {
        throw new AppError(502, 'Could not find the district server. Check the address and your internet connection.');
      }
      if (/CERT|SSL|TLS/i.test(code)) {
        throw new AppError(502, 'The district server\'s security certificate could not be verified, so nothing was sent.');
      }
      if (!last) { await wait(); continue; }
      if (code === 'EAI_AGAIN') throw new AppError(502, 'Could not find the district server. Check the address and your internet connection.');
      throw new AppError(502, 'Could not reach the district server.');
    }
  }
}

function parseJsonObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// ---------- new interface ----------
const jsonBody = (request) => JSON.stringify({ arguments: { request: JSON.stringify(request) } });

// Returns { access, refresh }, or null when this district does not have the new interface.
async function jsonLogin(base, userID, password) {
  const res = await upstreamPost(`${base}${JSON_PATH}/AttemptLogin`, {
    ...JSON_HEADERS,
    Authorization: 'Basic ' + base64(`${userID}:${password}`),
  }, jsonBody({ userID: null, password: null, userType: 'Student' }), 1);
  const json = parseJsonObject(res.text);
  if (!json) {
    // A page that is not JSON means this district does not have the new interface. A server that is
    // merely busy says so with a 5xx, and that must not be mistaken for it.
    if (res.status >= 500 || res.status === 429) throw new AppError(502, BUSY);
    return null;
  }
  if (typeof json.access_token === 'string' && json.access_token) {
    return { access: json.access_token, refresh: typeof json.refresh_token === 'string' ? json.refresh_token : null };
  }
  if (json.error) throw new AppError(401, firstLine(json.error.message, 'The district did not accept that username and password.'));
  throw new AppError(502, 'The district did not finish the sign-in. If your school signs in through Google, Microsoft or ClassLink, this app cannot sign in for you.');
}

// Swaps a refresh token for a fresh pair. Returns null if the district would not.
async function jsonRefresh(base, refresh) {
  try {
    const res = await upstreamPost(`${base}${JSON_PATH}/RefreshToken`, { ...JSON_HEADERS, Authorization: `Bearer ${refresh}` }, '{}');
    const json = parseJsonObject(res.text);
    if (json && typeof json.access_token === 'string' && json.access_token) {
      return { access: json.access_token, refresh: typeof json.refresh_token === 'string' ? json.refresh_token : refresh };
    }
  } catch { /* fall through to signing in again */ }
  return null;
}

// ---------- old interface ----------
function buildEnvelope({ userID, password, handle, method, params }) {
  let paramStr = '<Parms>';
  for (const [k, v] of Object.entries(params || {})) paramStr += `<${k}>${xmlEscape(v)}</${k}>`;
  paramStr += '</Parms>';
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
    'xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
    '<ProcessWebServiceRequest xmlns="http://edupoint.com/webservices/">' +
    `<userID>${xmlEscape(userID)}</userID>` +
    `<password>${xmlEscape(password)}</password>` +
    '<skipLoginLog>1</skipLoginLog><parent>0</parent>' +
    `<webServiceHandleName>${xmlEscape(handle)}</webServiceHandleName>` +
    `<methodName>${xmlEscape(method)}</methodName>` +
    `<paramStr>${xmlEscape(paramStr)}</paramStr>` +
    '</ProcessWebServiceRequest></soap:Body></soap:Envelope>'
  );
}

async function soapCall(url, call) {
  const res = await upstreamPost(url, {
    'Content-Type': 'text/xml; charset=utf-8',
    SOAPAction: SOAP_ACTION,
    'User-Agent': 'ksoap',
  }, buildEnvelope(call));
  const m = /<ProcessWebServiceRequestResult>([\s\S]*?)<\/ProcessWebServiceRequestResult>/.exec(res.text);
  if (!m) {
    throw new AppError(502, `That address did not answer like a StudentVUE server (HTTP ${res.status}). Check the district address.`);
  }
  const inner = xmlUnescape(m[1]);
  const e = /<RT_ERROR\b[^>]*\bERROR_MESSAGE="([^"]*)"/.exec(inner);
  if (e) {
    const msg = firstLine(xmlUnescape(e[1]), 'The district server reported an error.');
    throw new AppError(/invalid|incorrect|password|user id|credential|locked/i.test(msg) ? 401 : 502, msg);
  }
  return inner;
}

// ---------- finding a district ----------
// The district finder built into the StudentVUE app: districts near a ZIP code, with their
// web addresses. It uses the app's shared, public lookup account, which answers only this
// question; no student login is involved.
const DISTRICT_LOOKUP_URL = 'https://support.edupoint.com/Service/HDInfoCommunication.asmx';

async function findDistricts(zip, lookupUrl = DISTRICT_LOOKUP_URL) {
  if (!/^\d{5}$/.test(String(zip))) throw new AppError(400, 'Enter a 5-digit ZIP code.');
  let inner;
  try {
    inner = await soapCall(lookupUrl, {
      userID: 'EdupointDistrictInfo', password: 'Edup01nt', handle: 'HDInfoServices', method: 'GetMatchingDistrictList',
      params: { Key: '5E4B7859-B805-474B-A833-FDB15D205D40', MatchToDistrictZipCode: String(zip) },
    });
  } catch {
    throw new AppError(502, 'District search is not available right now. Type your district\'s StudentVUE address instead.');
  }
  const out = [];
  const seen = new Set();
  const re = /<DistrictInfo\b([^>]*?)\/?>/g;
  let m;
  while ((m = re.exec(inner)) && out.length < 40) {
    const attrs = m[1];
    const attr = (name) => {
      const a = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
      return a ? xmlUnescape(a[1]).replace(/\s+/g, ' ').trim() : '';
    };
    let url;
    try { url = districtBase(attr('PvueURL'), false); } catch { continue; } // only real https addresses
    const name = attr('Name').slice(0, 120);
    if (!name || seen.has(url)) continue;
    seen.add(url);
    out.push({ name, place: attr('Address').slice(0, 80), url });
  }
  return out;
}

const SESSION_ENDED = 'Your StudentVUE session ended. Sign in again to keep checking.';

// Tokens say when they run out. Swapping one a little early saves a wasted "expired" round trip.
function expiresSoon(token, withinMs = 45000) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return false;
    const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof claims.exp === 'number' && claims.exp * 1000 - Date.now() < withinMs;
  } catch { return false; }
}

// Gets a usable token: the saved one, a refreshed one, or a new sign-in when the password is kept.
// Two requests for the same session share one sign-in rather than each starting their own.
const signingIn = new WeakMap();
function ensureAccess(sess) {
  if (sess.access && !expiresSoon(sess.access)) return Promise.resolve(sess.access);
  let p = signingIn.get(sess);
  if (!p) {
    p = getAccess(sess).finally(() => signingIn.delete(sess));
    signingIn.set(sess, p);
  }
  return p;
}
async function getAccess(sess) {
  sess.access = null;
  if (sess.refresh) {
    const pair = await jsonRefresh(sess.base, sess.refresh);
    if (pair) { sess.access = pair.access; sess.refresh = pair.refresh; return sess.access; }
    sess.refresh = null;
  }
  if (!sess.password) throw new AppError(401, SESSION_ENDED);
  const pair = await jsonLogin(sess.base, sess.userID, sess.password);
  if (pair === null) return null;
  sess.access = pair.access;
  sess.refresh = pair.refresh;
  return sess.access;
}

// Fetches one reporting period for a signed-in session. Reuses the session's
// token, refreshing or signing in again only when the district says it has expired.
async function fetchPayload(sess, period, reprobed = false) {
  if (sess.mode !== 'soap') {
    for (let attempt = 0; attempt < 2; attempt++) {
      const access = await ensureAccess(sess);
      if (access === null) {
        // Only a district never seen speaking the new interface is moved to the old one.
        if (sess.mode === 'json') throw new AppError(502, BUSY);
        sess.mode = 'soap';
        break;
      }
      sess.mode = 'json';
      const res = await upstreamPost(`${sess.base}${JSON_PATH}/Gradebook`, { ...JSON_HEADERS, Authorization: `Bearer ${access}` },
        jsonBody({ reportPeriod: period === null ? '' : String(period), concurrentSchOrgYearGU: '', childIntID: 0, languageCode: 'en' }));
      if (res.status === 401) { sess.access = null; continue; }
      const json = parseJsonObject(res.text);
      if (!json) throw new AppError(502, res.status >= 500 || res.status === 429 ? BUSY : `The district server sent an answer this app could not read (HTTP ${res.status}).`);
      if (json.error) {
        if (String(json.error.code) === '2100') throw new AppError(502, 'Your school has not turned on the gradebook in StudentVUE.');
        throw new AppError(502, firstLine(json.error.message, 'The district server reported an error.'));
      }
      if (!json.data || typeof json.data !== 'object') throw new AppError(502, 'The district server sent no grade data.');
      return { format: 'json', data: json.data };
    }
    if (sess.mode !== 'soap') throw new AppError(401, 'The district server would not keep you signed in.');
  }
  if (!sess.password) throw new AppError(401, SESSION_ENDED);
  let xml;
  try {
    xml = await soapCall(sess.base + SOAP_PATH, {
      userID: sess.userID, password: sess.password, handle: 'PXPWebServices', method: 'Gradebook',
      params: period === null ? {} : { ReportPeriod: period },
    });
  } catch (err) {
    // A district that has since moved to the new interface says the old one is retired: look again, once.
    if (!reprobed && err instanceof AppError && err.status !== 401 && /deprecated|StudentVUE \(New\)/i.test(err.message)) {
      sess.mode = null;
      return fetchPayload(sess, period, true);
    }
    throw err;
  }
  return { format: 'xml', xml };
}

// The server's "has this changed?" fingerprint ignores per-visit read markers.
const stableJson = (payload) => JSON.stringify(payload, (k, v) => (k === 'assignmentsSinceLastAccess' ? undefined : v));

module.exports = {
  JSON_PATH, SOAP_PATH, AppError, xmlEscape, xmlUnescape, firstLine, districtBase, serviceUrlFor, cleanCredential,
  upstreamPost, jsonLogin, jsonRefresh, expiresSoon, buildEnvelope, soapCall, fetchPayload, stableJson, findDistricts, DISTRICT_LOOKUP_URL,
};
