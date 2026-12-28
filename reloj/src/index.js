// Reloj de avisos de MyLife. La app deja aquí su lista y cada aviso sale al móvil a su minuto (Web Push).
// No guarda más que la próxima lista de avisos, y solo responde a quien tenga la clave del primer uso.
import { DurableObject } from "cloudflare:workers";
const ORIGEN = "https://patrick10sa.github.io";
const cab = { "access-control-allow-origin": ORIGEN, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST", "access-control-max-age": "86400" };
const txt = (s) => new TextEncoder().encode(s);
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const une = (...l) => { const o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return o; };

// RFC 8291 + RFC 8188 (aes128gcm)
async function cifrar(texto, sub) {
  const suya = deB64u(sub.keys.p256dh), par = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const mia = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey)), sal = crypto.getRandomValues(new Uint8Array(16));
  const pub = await crypto.subtle.importKey("raw", suya, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const ikm = await hkdf(deB64u(sub.keys.auth), new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub }, par.privateKey, 256)), une(txt("WebPush: info\0"), suya, mia), 32);
  const k = await crypto.subtle.importKey("raw", await hkdf(sal, ikm, txt("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv: await hkdf(sal, ikm, txt("Content-Encoding: nonce\0"), 12) }, k, une(txt(texto), new Uint8Array([2])));
  return une(sal, new Uint8Array([0, 0, 16, 0, mia.length]), mia, new Uint8Array(c));
}
async function firma(endpoint, claves) {
  const t = b64u(txt(JSON.stringify({ typ: "JWT", alg: "ES256" }))) + "." + b64u(txt(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: ORIGEN + "/mylife/" })));
  const { kty, crv, x, y, d } = claves.jwk;
  const k = await crypto.subtle.importKey("jwk", { kty, crv, x, y, d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${t}.${b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, txt(t)))}, k=${claves.pub}`;
}

export class Reloj extends DurableObject {
  // cuerpo: { avisos?, claves?, movil?: { id, sub|null }, prueba?: id }
  async guardar(huella, c) {
    const s = this.ctx.storage, dueno = await s.get("dueno");
    if (dueno && dueno !== huella) return 403;
    if (!dueno) await s.put("dueno", huella);
    if (c.claves) await s.put("claves", c.claves);
    if (c.movil) { const m = (await s.get("moviles")) || {}; if (c.movil.sub) m[c.movil.id] = c.movil.sub; else delete m[c.movil.id]; await s.put("moviles", m); }
    if (Array.isArray(c.avisos)) await s.put("avisos", c.avisos);
    if (c.prueba) await s.put("prueba", { id: "prueba|" + Date.now(), solo: c.prueba, t: Date.now() + 5000, cad: Date.now() + 600000, ti: "Avisos activados", tx: "Así te llegarán los de MyLife.", ir: "home" });
    await this.programar();
    return 200;
  }
  async pendientes() {
    const s = this.ctx.storage, hechos = (await s.get("hechos")) || {}, p = await s.get("prueba"), ahora = Date.now();
    return { hechos, l: ((await s.get("avisos")) || []).concat(p ? [p] : []).filter((a) => !hechos[a.id] && a.cad > ahora) };
  }
  async programar(min = 0) {
    const { l } = await this.pendientes();
    if (l.length) await this.ctx.storage.setAlarm(Math.max(Date.now() + min, Math.min(...l.map((a) => a.t)))); else await this.ctx.storage.deleteAlarm();
  }
  async alarm() {
    const s = this.ctx.storage, { hechos, l } = await this.pendientes(), claves = await s.get("claves"), moviles = (await s.get("moviles")) || {};
    for (const a of l.filter((x) => x.t <= Date.now() + 1000)) {
      let bien = 0, van = 0;
      for (const id of Object.keys(moviles)) {
        if (a.solo && a.solo !== id) continue;
        van++;
        const r = await this.mandar(a, moviles[id], claves).catch(() => 0);
        if (r === 404 || r === 410) { delete moviles[id]; await s.put("moviles", moviles); van--; } else if (r >= 200 && r < 300) bien++; else console.log("rechazado", r);
      }
      if (bien || !van) hechos[a.id] = Date.now();
    }
    for (const k in hechos) if (hechos[k] < Date.now() - 3 * 864e5) delete hechos[k];
    await s.put("hechos", hechos);
    await this.programar(60000); // lo que no haya salido se reintenta al minuto, hasta que caduque
  }
  async mandar(a, sub, claves) {
    const cuerpo = JSON.stringify({ web_push: 8030, notification: { title: a.ti, body: a.tx, tag: a.id, navigate: ORIGEN + "/mylife/#ir=" + a.ir }, ir: a.ir });
    const r = await fetch(sub.endpoint, { method: "POST", body: await cifrar(cuerpo, sub), headers: { TTL: String(Math.max(60, Math.round((a.cad - Date.now()) / 1000))), Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: await firma(sub.endpoint, claves) } });
    return r.status;
  }
}
export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cab });
    if (req.method !== "POST") return new Response("Reloj de avisos de MyLife: en marcha. Copia esta dirección y pégala en MyLife, en la campana.", { headers: { "content-type": "text/plain; charset=utf-8" } });
    const clave = (req.headers.get("authorization") || "").replace("Bearer ", "");
    if (clave.length < 30) return new Response("{}", { status: 401, headers: cab });
    let c; try { c = await req.json(); } catch { return new Response("{}", { status: 400, headers: cab }); }
    const huella = b64u(await crypto.subtle.digest("SHA-256", txt(clave)));
    const status = await env.RELOJ.get(env.RELOJ.idFromName("unico")).guardar(huella, c);
    return new Response("{}", { status, headers: { ...cab, "content-type": "application/json" } });
  }
};
